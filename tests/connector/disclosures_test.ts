// @vitest-environment happy-dom
import { expect, test, vi } from "vitest"
import { expandFigureDisclosures, expandHighWireTables } from "../../src/connector/disclosures.ts"
import { cloneAndPrepareDom } from "../../src/connector/dom.ts"

test("capture restores a caption collapsed by a toggle with no state indication", async () => {
  document.body.innerHTML = `
    <figure><figcaption>
      <p>The full text of an already open caption</p>
      <button type="button">See more</button>
    </figcaption></figure>
  `
  const button = document.querySelector("button")!
  const text = document.querySelector("p")!
  const fullText = text.textContent
  Object.defineProperty(button, "getClientRects", { value: () => [{}] })
  let clicks = 0
  button.addEventListener("click", () => {
    clicks++
    text.textContent = clicks % 2 === 0 ? fullText : "Preview"
  })

  await expandFigureDisclosures(document)
  expect(clicks).toBe(2)
  expect(text.textContent).toBe(fullText)

  await expandFigureDisclosures(document)
  expect(clicks).toBe(2)
})

test.each(["www.medrxiv.org", "www.biorxiv.org"])(
  "capture waits for all inline tables on %s and preserves their content in the clone",
  async (hostname) => {
    document.body.innerHTML = `
      <div class="article fulltext-view">
        <div class="table pos-float" id="T1">
          <a class="table-expand-inline highwireTablesMarkupProcessor-processed" data-table-url="/one">View inline</a>
          <a id="popup" href="/popup">View popup</a>
        </div>
        <div class="table pos-float" id="T2">
          <a class="table-expand-inline highwireTablesMarkupProcessor-processed" data-table-url="/two">
            View
            inline
          </a>
        </div>
      </div>
    `
    const fragments = [
      '<img class="fragment-table" src="data:image/gif;base64,placeholder" data-src="/table.gif">',
      "<table><tbody><tr><td>Second table data</td></tr></tbody></table>",
    ]
    const clicked: string[] = []
    document.querySelectorAll<HTMLAnchorElement>(".table-expand-inline").forEach((link, index) => {
      Object.defineProperty(link, "getClientRects", { value: () => [{}] })
      link.addEventListener("click", () => {
        clicked.push(link.dataset.tableUrl!)
        link.textContent = "Collapse inline"
        setTimeout(
          () => {
            link.insertAdjacentHTML(
              "afterend",
              `<div class="table-expansion">${fragments[index]}</div>`,
            )
          },
          30 + 60 * index,
        )
      })
    })
    document.getElementById("popup")!.addEventListener("click", () => clicked.push("popup"))

    await expandHighWireTables(document, "notmedrxiv.org")
    expect(clicked).toEqual([])
    const expansion = expandHighWireTables(document, hostname)
    expect(clicked).toEqual(["/one", "/two"])
    await expansion
    await expandHighWireTables(document, hostname)
    expect(clicked).toEqual(["/one", "/two"])

    const { root } = cloneAndPrepareDom(document, { hostname })
    expect(root.querySelector("#T1 img")?.getAttribute("src")).toBe("/table.gif")
    expect(root.querySelector("#T2 td")?.textContent).toBe("Second table data")
  },
)

test("capture keeps waiting for a pre-opened table after its wrapper is replaced", async () => {
  document.body.innerHTML = `
    <div class="article fulltext-view">
      <div class="table pos-float" id="T1">
        <a class="table-expand-inline highwireTablesMarkupProcessor-processed" data-table-url="/one">Collapse inline</a>
      </div>
    </div>
  `
  const original = document.getElementById("T1")!
  const link = original.querySelector("a")!
  Object.defineProperty(link, "getClientRects", { value: () => [{}] })
  const click = vi.fn()
  link.addEventListener("click", click)
  const expansion = expandHighWireTables(document, "www.medrxiv.org")
  const replacement = original.cloneNode(false) as HTMLElement
  original.replaceWith(replacement)
  setTimeout(() => {
    replacement.innerHTML =
      '<div class="table-expansion"><table><tbody><tr><td>Loaded</td></tr></tbody></table></div>'
  }, 90)

  await expansion
  expect(click).not.toHaveBeenCalled()
  expect(replacement.querySelector("td")?.textContent).toBe("Loaded")
})

test("capture skips hidden table controls and reports tables still pending at the shared deadline", async () => {
  document.body.innerHTML = `
    <div class="article fulltext-view">
      <div class="table pos-float" id="T1">
        <a class="table-expand-inline highwireTablesMarkupProcessor-processed" data-table-url="/hidden">View inline</a>
      </div>
      <div class="table pos-float" id="T2">
        <a class="table-expand-inline highwireTablesMarkupProcessor-processed" data-table-url="/stalled">View inline</a>
      </div>
    </div>
  `
  const hidden = document.querySelector("#T1 a")!
  const stalled = document.querySelector("#T2 a")!
  Object.defineProperty(hidden, "getClientRects", { value: () => [] })
  Object.defineProperty(stalled, "getClientRects", { value: () => [{}] })
  const click = vi.fn()
  hidden.addEventListener("click", click)

  vi.useFakeTimers()
  const debug = vi.spyOn(console, "debug").mockImplementation(() => {})
  try {
    const expansion = expandHighWireTables(document, "www.biorxiv.org")
    await vi.advanceTimersByTimeAsync(2999)
    expect(debug).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await expansion
    expect(click).not.toHaveBeenCalled()
    expect(debug).toHaveBeenCalledWith(
      "[htdr] Inline tables still pending after the capture deadline:",
      1,
    )
  } finally {
    debug.mockRestore()
    vi.useRealTimers()
  }
})

test("capture checks a replaced figure and clicks a disclosure re-rendered by its neighbor", async () => {
  document.body.innerHTML = `
    <figure id="first"><figcaption>Preview <button type="button">See more</button></figcaption></figure>
    <figure id="second"><figcaption>Preview <button type="button">See more</button></figcaption></figure>
  `
  const first = document.querySelector<HTMLButtonElement>("#first button")!
  const second = document.querySelector<HTMLButtonElement>("#second button")!
  const makeVisible = (button: HTMLButtonElement) =>
    Object.defineProperty(button, "getClientRects", { value: () => [{}] })
  makeVisible(first)
  makeVisible(second)
  first.addEventListener("click", () => {
    first.closest("figure")!.outerHTML =
      '<figure id="first"><figcaption>Loading…</figcaption></figure>'
    const replacement = second.cloneNode(true) as HTMLButtonElement
    makeVisible(replacement)
    second.replaceWith(replacement)
    replacement.addEventListener("click", () => {
      replacement.closest("figcaption")!.textContent = "The second caption is now expanded"
    })
    setTimeout(() => {
      document.querySelector("#first figcaption")!.textContent = "The first caption is now expanded"
    }, 250)
  })

  await expandFigureDisclosures(document)
  expect(document.querySelector("#first figcaption")?.textContent).toBe(
    "The first caption is now expanded",
  )
  expect(document.querySelector("#second figcaption")?.textContent).toBe(
    "The second caption is now expanded",
  )
})
