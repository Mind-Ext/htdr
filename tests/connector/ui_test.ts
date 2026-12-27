import { expect, test, vi } from "vitest"
import { Window } from "happy-dom"
import { isAcademicOrArticlePage, mountConnectorUi } from "../../src/connector/userscript/ui.ts"

test("connector ui - isAcademicOrArticlePage correctly detects scholarly pages and ignores generic sites", () => {
  const window = new Window()
  const doc = window.document

  // 1. Domain match (arxiv.org)
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "https://arxiv.org/html/2401.12345v1"),
  ).toStrictEqual(true)
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "https://openreview.net/forum?id=AbCdEf"),
  ).toStrictEqual(true)
  expect(
    isAcademicOrArticlePage(
      doc as unknown as Document,
      "https://www.nature.com/articles/s41586-023-06604-9",
    ),
  ).toStrictEqual(true)

  // 2. Highwire Press meta tags on arbitrary domain
  doc.head.innerHTML = '<meta name="citation_title" content="A Study of Attention">'
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "https://my-blog.com/post-1"),
  ).toStrictEqual(true)

  // 3. OpenGraph article type
  doc.head.innerHTML = '<meta property="og:type" content="article">'
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "https://tech-news.org/deep-dive"),
  ).toStrictEqual(true)

  // 4. Generic non-paper website
  doc.head.innerHTML = "<title>General Shop Home</title>"
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "https://shop.example.com/items"),
  ).toStrictEqual(false)

  // 5. Localhost pages or already-archived htdr reader pages are ignored
  doc.head.innerHTML = '<meta name="citation_title" content="OvisOCR2 Technical Report">'
  expect(
    isAcademicOrArticlePage(
      doc as unknown as Document,
      "http://127.0.0.1:23742/read/arxiv.org_html_2607.13639v1/",
    ),
  ).toStrictEqual(false)
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "http://localhost:3000/any-local-page"),
  ).toStrictEqual(false)

  doc.head.innerHTML =
    '<meta name="citation_title" content="OvisOCR2 Technical Report" data-htdr-injected="true">'
  expect(
    isAcademicOrArticlePage(doc as unknown as Document, "https://example.com/archived-copy"),
  ).toStrictEqual(false)
})

test("connector ui - mountConnectorUi mounts isolated Shadow DOM and responds to status updates", async () => {
  const window = new Window()
  const doc = window.document

  let saved = false
  const attachShadow = vi.spyOn(window.HTMLElement.prototype, "attachShadow")
  const ui = mountConnectorUi({
    doc: doc as unknown as Document,
    onSave: () => {
      saved = true
      return Promise.resolve()
    },
  })

  const host = doc.getElementById("htdr-connector-host")
  expect(host !== null).toStrictEqual(true)
  expect(host?.getAttribute("data-htdr-connector-ui")).toStrictEqual("true")

  const shadow = attachShadow.mock.results[0]?.value as ShadowRoot | undefined
  attachShadow.mockRestore()
  expect(host?.shadowRoot).toBeNull()
  expect(shadow).toBeDefined()

  const pill = shadow?.querySelector(".htdr-pill") as HTMLElement | null
  expect(pill !== null).toStrictEqual(true)
  expect(pill?.getAttribute("aria-live")).toStrictEqual("polite")
  expect(shadow?.querySelector(".htdr-icon svg") !== null).toStrictEqual(true)
  expect(shadow?.innerHTML).not.toContain("📥")
  expect(shadow?.innerHTML).toContain("--oc-gray-0")

  // Trigger click
  pill?.click()
  // Wait microtask
  await new Promise((r) => setTimeout(r, 10))
  expect(saved).toStrictEqual(true)

  // Test status update
  ui.updateStatus("Saving assets (2/5)...")
  const textSpan = shadow?.querySelector(".htdr-text")
  expect(textSpan?.textContent).toStrictEqual("Saving assets (2/5)...")

  // Remove UI
  ui.remove()
  expect(doc.getElementById("htdr-connector-host")).toStrictEqual(null)
})

test("connector ui - dragging either action moves the control without activating it", async () => {
  const window = new Window({ width: 544, height: 436 })
  const doc = window.document
  vi.spyOn(doc.documentElement, "clientWidth", "get").mockReturnValue(544)
  vi.spyOn(doc.documentElement, "clientHeight", "get").mockReturnValue(436)
  const attachShadow = vi.spyOn(window.HTMLElement.prototype, "attachShadow")
  const onSave = vi.fn(() => Promise.resolve())
  const canOpen = vi.fn(() => false)
  const onPositionChange = vi.fn()
  const ui = mountConnectorUi({
    doc: doc as unknown as Document,
    position: { x: 0.5, y: 0.5 },
    onPositionChange,
    onSave,
    canOpen,
  })
  const shadow = attachShadow.mock.results[0].value as ReturnType<
    typeof window.HTMLElement.prototype.attachShadow
  >
  attachShadow.mockRestore()
  const host = doc.getElementById("htdr-connector-host") as InstanceType<typeof window.HTMLElement>
  vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new window.DOMRect(200, 200, 144, 36))
  expect(host.style.getPropertyValue("--htdr-connector-x")).toBe("50%")

  const button = shadow.querySelector("button")!
  const link = shadow.querySelector("a")!
  const pointer = (control: typeof button | typeof link, type: string, x: number, y: number) => {
    control.dispatchEvent(
      new window.PointerEvent(type, { pointerId: 1, isPrimary: true, clientX: x, clientY: y }),
    )
  }
  const click = () => new window.MouseEvent("click", { detail: 1, cancelable: true })

  vi.spyOn(button, "setPointerCapture").mockImplementationOnce(() => {
    throw new window.DOMException("Pointer is inactive", "NotFoundError")
  })
  pointer(button, "pointerdown", 210, 210)
  pointer(button, "pointermove", 110, 310)
  expect(host.style.getPropertyValue("--htdr-connector-x")).toBe("50%")

  pointer(button, "pointerdown", 210, 210)
  pointer(button, "pointermove", 213, 210)
  pointer(button, "pointerup", 213, 210)
  button.dispatchEvent(click())
  expect(onSave).toHaveBeenCalledOnce()
  expect(onPositionChange).not.toHaveBeenCalled()
  await Promise.resolve()

  pointer(button, "pointerdown", 210, 210)
  pointer(button, "pointermove", 110, 310)
  expect(host.style.getPropertyValue("--htdr-connector-x")).toBe("25%")
  expect(onPositionChange).not.toHaveBeenCalled()
  pointer(button, "pointercancel", 110, 310)
  expect(host.style.getPropertyValue("--htdr-connector-x")).toBe("50%")

  ui.setReaderUrl("https://example.com/read/paper/")
  pointer(link, "pointerdown", 210, 210)
  pointer(link, "pointermove", 110, 310)
  pointer(link, "pointerup", -40, 460)
  expect(onPositionChange).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 1 })
  expect(link.dispatchEvent(click())).toBe(false)
  expect(canOpen).not.toHaveBeenCalled()
  link.click()
  expect(canOpen).toHaveBeenCalledOnce()
  link.dispatchEvent(click())
  expect(canOpen).toHaveBeenCalledTimes(2)
  ui.remove()
})
