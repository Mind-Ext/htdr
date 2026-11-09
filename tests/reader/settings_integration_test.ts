// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, expect, test, vi } from "vitest"
import { AnnotatorPopup } from "../../src/reader/annotator.tsx"
import { SideStripMinimap } from "../../src/reader/sidebar.tsx"
import {
  activeSelection,
  annotations,
  applyReaderSettings,
  computeRecogitoHighlightStyle,
  highlightStyleConfig,
  isReadOnlyMode,
  minimapRightOffset,
  minimapTicks,
  readerSettings,
} from "../../src/reader/state.ts"
import { DEFAULT_SETTINGS } from "../../src/shared/settings.ts"
let root: HTMLDivElement | undefined
const props = () => ({
  onConfirmHighlight: vi.fn(),
  onSaveNote: vi.fn(),
  onDeleteAnnotation: vi.fn(),
})
afterEach(() => {
  if (root) {
    render(null, root)
    root.remove()
    root = undefined
  }
  readerSettings.value = null
  annotations.value = []
  activeSelection.value = null
  minimapTicks.value = []
  minimapRightOffset.value = 0
  highlightStyleConfig.value = { color: "yellow", mode: "fill-and-underline" }
})

test("custom styles repaint existing annotations using their persisted style key", () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.styles.green.color = "#123456"
  settings.styles.green.mode = "wavy"
  applyReaderSettings(settings)
  const style = computeRecogitoHighlightStyle({
    body: [{ purpose: "highlighting", value: "green" }],
  })
  expect(style).toMatchObject({ fillOpacity: 0, underlineStyle: "wavy", underlineColor: "#123456" })
})

test("new note editor selects annotation default separately from highlight default", async () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.defaultAnnotationStyle = "purple"
  applyReaderSettings(settings)
  isReadOnlyMode.value = false
  activeSelection.value = {
    annotationId: "new",
    mode: "editor",
    rect: { top: 50, left: 50, width: 200, height: 20, bottom: 70 },
  }
  root = document.createElement("div")
  document.body.append(root)
  const callbacks = props()
  render(h(AnnotatorPopup, callbacks), root)
  await vi.waitFor(() =>
    expect(
      root!.querySelector('[aria-label="Purple / Violet"]')?.getAttribute("aria-pressed"),
    ).toBe("true"),
  )
  // Keyboard save follows the same handler even when the note is empty.
  const textarea = root.querySelector("textarea")!
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }),
  )
  expect(callbacks.onSaveNote).toHaveBeenCalledWith("new", "", "purple")
})

test("configured shortcut applies style from the selection toolbar", async () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.styles.green.shortcut = "7"
  applyReaderSettings(settings)
  isReadOnlyMode.value = false
  activeSelection.value = {
    annotationId: "new",
    mode: "toolbar",
    rect: { top: 50, left: 50, width: 200, height: 20, bottom: 70 },
  }
  root = document.createElement("div")
  document.body.append(root)
  const callbacks = props()
  render(h(AnnotatorPopup, callbacks), root)
  await vi.waitFor(() => expect(root!.querySelector('[aria-label="Highlight"]')).not.toBeNull())
  // Preact installs effects after paint.
  await vi.waitFor(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "7", bubbles: true }))
    expect(callbacks.onConfirmHighlight).toHaveBeenCalledWith("new", "green")
  })
  expect(activeSelection.value).toBeNull()
})

test("configured shortcut updates existing annotation style in viewer mode", async () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.styles.blue.shortcut = "4"
  applyReaderSettings(settings)
  isReadOnlyMode.value = false
  annotations.value = [
    {
      "@context": "http://www.w3.org/ns/anno.jsonld",
      id: "anno-1",
      type: "Annotation",
      body: [
        { type: "TextualBody", purpose: "highlighting", value: "yellow" },
        { type: "TextualBody", purpose: "commenting", value: "Existing note" },
      ],
      target: { source: "https://example.com" },
    },
  ]
  activeSelection.value = {
    annotationId: "anno-1",
    mode: "viewer",
    rect: { top: 50, left: 50, width: 200, height: 20, bottom: 70 },
  }
  root = document.createElement("div")
  document.body.append(root)
  const callbacks = props()
  render(h(AnnotatorPopup, callbacks), root)
  await vi.waitFor(() => expect(root!.querySelector(".htdr-viewer-note")).not.toBeNull())
  await vi.waitFor(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true }))
    expect(callbacks.onSaveNote).toHaveBeenCalledWith("anno-1", "Existing note", "blue")
  })
  await vi.waitFor(() =>
    expect(root!.querySelector('[aria-label="Cyan / Sky"]')?.getAttribute("aria-pressed")).toBe(
      "true",
    ),
  )
})

test("minimap preference hides existing ticks", () => {
  minimapTicks.value = [{ id: "one", topPercent: 25, color: "yellow", quote: "test" }]
  applyReaderSettings({ ...structuredClone(DEFAULT_SETTINGS), minimapVisible: false })
  root = document.createElement("div")
  render(h(SideStripMinimap, { onJumpToAnnotation: vi.fn() }), root)
  expect(root.querySelector("#htdr-minimap")).toBeNull()
})

test("minimap applies right offset when overlay scrollbar offset is active", () => {
  minimapTicks.value = [{ id: "one", topPercent: 25, color: "yellow", quote: "test" }]
  minimapRightOffset.value = 10
  root = document.createElement("div")
  render(h(SideStripMinimap, { onJumpToAnnotation: vi.fn() }), root)
  const strip = root.querySelector<HTMLElement>("#htdr-minimap")
  expect(strip).not.toBeNull()
  expect(strip?.style.right).toStrictEqual("10px")
})

test("selection toolbar reflects set highlight and annotation colors and unselected swatches", async () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.defaultHighlightStyle = "blue"
  settings.defaultAnnotationStyle = "purple"
  applyReaderSettings(settings)
  isReadOnlyMode.value = false
  activeSelection.value = {
    annotationId: "candidate-1",
    mode: "toolbar",
    rect: { top: 50, left: 50, width: 200, height: 20, bottom: 70 },
  }
  const container = (root = document.createElement("div"))
  document.body.append(container)
  const callbacks = props()
  render(h(AnnotatorPopup, callbacks), container)

  await vi.waitFor(() => expect(container.querySelector("#htdr-btn-highlight")).not.toBeNull())

  // Highlighter icon follows defaultHighlightStyle (blue)
  const highlightSvg = container.querySelector("#htdr-btn-highlight svg")
  expect(highlightSvg?.getAttribute("stroke")).toBe(DEFAULT_SETTINGS.styles.blue.color)

  // Annotation icon follows defaultAnnotationStyle (purple)
  const annotateSvg = container.querySelector("#htdr-btn-annotate svg")
  expect(annotateSvg?.getAttribute("stroke")).toBe(DEFAULT_SETTINGS.styles.purple.color)

  // All 5 color swatches show up unselected
  const swatches = container.querySelectorAll(".htdr-swatch")
  expect(swatches.length).toBe(5)
  for (const swatch of swatches) {
    expect(swatch.classList.contains("active")).toBe(false)
    expect(swatch.getAttribute("aria-pressed")).toBe("false")
  }
})

test("note editor renders cancel and save buttons in card actions", async () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  applyReaderSettings(settings)
  isReadOnlyMode.value = false
  activeSelection.value = {
    annotationId: "candidate-2",
    mode: "editor",
    rect: { top: 50, left: 50, width: 200, height: 20, bottom: 70 },
  }
  const container = (root = document.createElement("div"))
  document.body.append(container)
  const callbacks = props()
  render(h(AnnotatorPopup, callbacks), container)

  await vi.waitFor(() => expect(container.querySelector("#htdr-btn-save")).not.toBeNull())
  const cancelBtn = container.querySelector("#htdr-btn-cancel")
  const saveBtn = container.querySelector("#htdr-btn-save")
  expect(cancelBtn).not.toBeNull()
  expect(saveBtn).not.toBeNull()
  expect(cancelBtn?.parentElement?.classList.contains("htdr-card-actions")).toBe(true)
  expect(saveBtn?.parentElement?.classList.contains("htdr-card-actions")).toBe(true)
})
