// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, expect, test, vi } from "vitest"
import { SettingsApp } from "../../src/settings/index.tsx"
import { DEFAULT_SETTINGS, type SettingsSnapshot } from "../../src/shared/settings.ts"

let listener: (snapshot: SettingsSnapshot) => void
vi.mock("../../src/shared/settings_client.ts", () => ({
  connectSettings: (callback: typeof listener) => {
    listener = callback
    return () => {}
  },
}))
const initial = (): SettingsSnapshot => ({
  settings: structuredClone(DEFAULT_SETTINGS),
  revision: "original",
  warning: null,
  path: "/library/settings.json",
})
let root: HTMLDivElement
async function mount() {
  const previous = listener
  root = document.createElement("div")
  document.body.append(root)
  render(h(SettingsApp, {}), root)
  await vi.waitFor(() => {
    expect(listener).toBeTypeOf("function")
    expect(listener).not.toBe(previous)
  })
  listener(initial())
  await vi.waitFor(() => expect(root.querySelector("#reader h2")?.textContent).toBe("Reader"))
}
const button = (text: string) =>
  Array.from(root.querySelectorAll("button")).find((b) => b.textContent?.trim() === text)!
afterEach(() => {
  render(null, root)
  root.remove()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute("data-theme")
})

test("theme previews remain local until Save; Discard restores the saved theme", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  await mount()
  root.querySelector<HTMLButtonElement>('[aria-label="Dark theme"]')!.click()
  await vi.waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"))
  expect(fetch).not.toHaveBeenCalled()
  expect(button("Save changes").disabled).toBe(false)
  button("Discard changes").click()
  await vi.waitFor(() => expect(document.documentElement.hasAttribute("data-theme")).toBe(false))
  expect(button("Save changes").disabled).toBe(true)
})

test("Save sends a revision and separate annotation default, then clears the draft", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: string; headers: Record<string, string> }) =>
      new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved",
          settings: JSON.parse(options.body) as SettingsSnapshot["settings"],
        }),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()
  const select = root.querySelector<HTMLSelectElement>(".defaults label:nth-child(2) select")!
  select.value = "green"
  select.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(false))
  button("Save changes").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  const options = fetch.mock.calls[0][1]
  expect(options.headers).toMatchObject({ "If-Match": "original" })
  expect(JSON.parse(options.body) as SettingsSnapshot["settings"]).toMatchObject({
    defaultHighlightStyle: "yellow",
    defaultAnnotationStyle: "green",
  })
  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(true))
})

test("external edits preserve a dirty draft and disable saving until reload", async () => {
  await mount()
  const input = root.querySelector<HTMLInputElement>('[aria-label="Style 1 label"]')!
  input.value = "My draft"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(false))
  listener({ ...initial(), revision: "external" })
  await vi.waitFor(() => expect(root.textContent).toContain("Your draft is preserved"))
  expect(input.value).toBe("My draft")
  expect(button("Save changes").disabled).toBe(true)
})

test("Media archival card updates maxVideoSizeMb and maxAudioSizeMb", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: string; headers: Record<string, string> }) =>
      new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved",
          settings: JSON.parse(options.body) as SettingsSnapshot["settings"],
        }),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()
  const videoInput = root.querySelector<HTMLInputElement>('[aria-label="Video limit (MB)"]')!
  const audioInput = root.querySelector<HTMLInputElement>('[aria-label="Audio limit (MB)"]')!
  expect(videoInput.value).toBe("0")
  expect(audioInput.value).toBe("0")

  videoInput.value = "25"
  videoInput.dispatchEvent(new Event("input", { bubbles: true }))
  audioInput.value = "10"
  audioInput.dispatchEvent(new Event("input", { bubbles: true }))

  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(false))
  button("Save changes").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  const saved = JSON.parse(fetch.mock.calls[0][1].body) as SettingsSnapshot["settings"]
  expect(saved.maxVideoSizeMb).toBe(25)
  expect(saved.maxAudioSizeMb).toBe(10)
})

test("settings layout includes Reader, Library, Ingestion sections and nav, without topbar header or file card", async () => {
  await mount()
  expect(root.querySelector("header")).toBeNull()
  expect(root.querySelector(".heading")).not.toBeNull()
  expect(root.querySelector("h1")?.textContent).toContain("Settings")
  expect(root.textContent).not.toContain("Edit in text editor")
  expect(root.querySelector("#file")).toBeNull()

  const navLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>("nav.sections a")).map((a) =>
    a.getAttribute("href"),
  )
  expect(navLinks).toEqual(["#reader", "#library", "#ingestion"])

  const sectionHeadings = Array.from(root.querySelectorAll(".settings-group .group-title")).map(
    (h) => h.textContent?.trim(),
  )
  expect(sectionHeadings).toEqual(["Reader", "Library", "Ingestion"])
  expect(root.querySelector("#styles h3")?.textContent).toBe("Highlight styles")
})

test("reordering highlight styles via switch-order handle persists the new key order in styles", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: string; headers: Record<string, string> }) =>
      new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved-reordered",
          settings: JSON.parse(options.body) as SettingsSnapshot["settings"],
        }),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()

  // Initially: Style 1 is Yellow, Style 2 is Green
  expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 label"]')!.value).toBe("Yellow")
  expect(root.querySelector<HTMLInputElement>('[aria-label="Style 2 label"]')!.value).toBe("Green")

  // Click switch-order handle on Style 1 (moves it down to index 1)
  const handle1 = root.querySelector<HTMLButtonElement>('[aria-label="Reorder style 1"]')!
  handle1.click()

  // Now Style 1 is Green, Style 2 is Yellow
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 label"]')!.value).toBe(
      "Green",
    ),
  )
  expect(root.querySelector<HTMLInputElement>('[aria-label="Style 2 label"]')!.value).toBe("Yellow")
  expect(button("Save changes").disabled).toBe(false)

  // Test keyboard ArrowDown on Style 1 (Green -> moves down to index 1)
  const newHandle1 = root.querySelector<HTMLButtonElement>('[aria-label="Reorder style 1"]')!
  newHandle1.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))

  // Yellow is back on top
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 label"]')!.value).toBe(
      "Yellow",
    ),
  )

  // Move Style 2 (Green) up: click handle 2
  const handle2 = root.querySelector<HTMLButtonElement>('[aria-label="Reorder style 2"]')!
  handle2.click()
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 label"]')!.value).toBe(
      "Green",
    ),
  )

  // Save changes and check payload styles key order
  button("Save changes").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  const saved = JSON.parse(fetch.mock.calls[0][1].body) as SettingsSnapshot["settings"]
  expect(Object.keys(saved.styles)[0]).toBe("green")
  expect(Object.keys(saved.styles)[1]).toBe("yellow")
})

test("light and dark mode highlight previews render and switching between modes preserves styled underline color", async () => {
  await mount()

  const firstStyle = root.querySelector(".style")!
  const lightPreview = firstStyle.querySelector<HTMLDivElement>(".preview-sample.preview-light")!
  const darkPreview = firstStyle.querySelector<HTMLDivElement>(".preview-sample.preview-dark")!
  expect(lightPreview).not.toBeNull()
  expect(darkPreview).not.toBeNull()

  const lightText = lightPreview.querySelector<HTMLSpanElement>(".preview-text")!
  const darkText = darkPreview.querySelector<HTMLSpanElement>(".preview-text")!
  expect(lightText.textContent).toBe("A passage worth remembering.")
  expect(darkText.textContent).toBe("A passage worth remembering.")

  // Initial mode is fill-and-underline: both have background and borderBottom
  expect(lightText.style.borderBottom).toContain("2px solid")
  expect(darkText.style.borderBottom).toContain("2px solid")
  const initialLightUnderline = lightText.style.borderBottom
  const initialDarkUnderline = darkText.style.borderBottom

  // Switch to fill
  const modeSelect = firstStyle.querySelector<HTMLSelectElement>('[aria-label="Style 1 mode"]')!
  modeSelect.value = "fill"
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }))

  await vi.waitFor(() => {
    expect(lightText.style.borderBottom).toContain("none")
    expect(darkText.style.borderBottom).toContain("none")
  })

  // Switch to underline
  modeSelect.value = "underline"
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }))

  await vi.waitFor(() => {
    expect(lightText.style.borderBottom).toBe(initialLightUnderline)
    expect(darkText.style.borderBottom).toBe(initialDarkUnderline)
    expect(lightText.style.backgroundColor).toBe("transparent")
    expect(darkText.style.backgroundColor).toBe("transparent")
  })

  // Switch back to fill-and-underline
  modeSelect.value = "fill-and-underline"
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }))

  await vi.waitFor(() => {
    expect(lightText.style.borderBottom).toBe(initialLightUnderline)
    expect(darkText.style.borderBottom).toBe(initialDarkUnderline)
    expect(lightText.style.backgroundColor).not.toBe("transparent")
    expect(darkText.style.backgroundColor).not.toBe("transparent")
  })
})

test("Keyboard shortcuts card renders, accepts single keys without modifiers, and saves shortcuts", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: string; headers: Record<string, string> }) =>
      new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved-shortcuts",
          settings: JSON.parse(options.body) as SettingsSnapshot["settings"],
        }),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()

  const shortcutsCard = root.querySelector("#shortcuts")!
  expect(shortcutsCard).not.toBeNull()
  expect(shortcutsCard.querySelector("h3")?.textContent).toBe("Keyboard shortcuts")

  // Check inputs exist with initial default shortcuts
  const style1Input = root.querySelector<HTMLInputElement>(
    'input[aria-label="Apply highlight style 1"]',
  )!
  const outlineInput = root.querySelector<HTMLInputElement>(
    'input[aria-label="Toggle outline sidebar"]',
  )!
  const annotationInput = root.querySelector<HTMLInputElement>(
    'input[aria-label="Toggle annotation sidebar"]',
  )!
  expect(style1Input.value).toBe("1")
  expect(outlineInput.value).toBe("o")
  expect(annotationInput.value).toBe("a")

  // Test onKeyDown: pressing backspace clears the shortcut
  style1Input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }))
  await vi.waitFor(() => expect(style1Input.value).toBe(""))

  // Test onKeyDown: typing a key sets the shortcut in lowercase
  style1Input.dispatchEvent(new KeyboardEvent("keydown", { key: "H", bubbles: true }))
  await vi.waitFor(() => expect(style1Input.value).toBe("h"))

  // Test onKeyDown: modifier keys are ignored
  style1Input.dispatchEvent(
    new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
  )
  expect(style1Input.value).toBe("h")

  // Test onInput: updates value from input event
  outlineInput.value = "p"
  outlineInput.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(outlineInput.value).toBe("p"))

  // Save changes
  expect(button("Save changes").disabled).toBe(false)
  button("Save changes").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  const saved = JSON.parse(fetch.mock.calls[0][1].body) as SettingsSnapshot["settings"]
  expect(saved.shortcuts.highlightStyle1).toBe("h")
  expect(saved.shortcuts.toggleOutlineSidebar).toBe("p")
  expect(saved.shortcuts.toggleAnnotationSidebar).toBe("a")
})
