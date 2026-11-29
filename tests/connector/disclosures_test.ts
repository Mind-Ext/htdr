// @vitest-environment happy-dom
import { expect, test } from "vitest"
import { expandFigureDisclosures } from "../../src/connector/disclosures.ts"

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
