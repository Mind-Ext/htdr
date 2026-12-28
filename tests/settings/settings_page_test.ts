// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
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

const createSaveFetch = (settingsCallback?: (saved: SettingsSnapshot["settings"]) => void) =>
  vi.fn(async (url: string, options?: { body?: string; headers?: Record<string, string> }) => {
    if (url.includes("/api/prune")) {
      return new Response(JSON.stringify({ ok: true, stats: null }))
    }
    if (url === "/api/settings" && options?.body) {
      const parsed = JSON.parse(options.body) as SettingsSnapshot["settings"]
      settingsCallback?.(parsed)
      return new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved",
          settings: parsed,
        }),
      )
    }
    return new Response(JSON.stringify({ ok: true }))
  })

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/api/prune")) {
        return new Response(JSON.stringify({ ok: true, stats: null }))
      }
      return new Response(JSON.stringify({ ok: true }))
    }),
  )
})

afterEach(() => {
  render(null, root)
  root.remove()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute("data-theme")
})

test("theme changes auto-save without manual save controls", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  root.querySelector<HTMLButtonElement>('[aria-label="Dark theme"]')!.click()
  await vi.waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"))
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  expect(
    (
      JSON.parse(
        fetch.mock.calls.find(([url]) => url === "/api/settings")![1]!.body!,
      ) as SettingsSnapshot["settings"]
    ).theme,
  ).toBe("dark")
  expect(button("Save changes")).toBeUndefined()
  expect(button("Discard changes")).toBeUndefined()
})

test("the Reader style override mode auto-saves", async () => {
  let savedSettings: SettingsSnapshot["settings"] | undefined
  vi.stubGlobal(
    "fetch",
    createSaveFetch((settings) => {
      savedSettings = settings
    }),
  )
  await mount()
  const select = root.querySelector<HTMLSelectElement>("#appearance select")!
  const selectLabelId = select.getAttribute("aria-labelledby")!
  expect(root.querySelector(`#${selectLabelId}`)?.textContent?.trim()).toBe(
    "Apply style overrides automatically",
  )
  expect(select.value).toBe("automatic-fallback")
  expect(Array.from(select.options, (option) => option.textContent)).toEqual([
    "Never",
    "Site rules only",
    "Site rules with global fallback",
  ])
  select.value = "site-rules"
  select.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(savedSettings?.styleOverrideMode).toBe("site-rules"))
})

test("Auto-save sends a revision and separate annotation default, then clears the draft", async () => {
  let savedSettings: SettingsSnapshot["settings"] | undefined
  const fetch = createSaveFetch((s) => {
    savedSettings = s
  })
  vi.stubGlobal("fetch", fetch)
  await mount()
  const select = root.querySelector<HTMLSelectElement>(".defaults label:nth-child(2) select")!
  select.value = "green"
  select.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting to save"))
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  const saveCall = fetch.mock.calls.find(([url]) => url === "/api/settings")!
  const options = saveCall[1] as { body: string; headers: Record<string, string> }
  expect(options.headers).toMatchObject({ "If-Match": "original" })
  expect(savedSettings).toMatchObject({
    defaultHighlightStyle: "yellow",
    defaultAnnotationStyle: "green",
  })
  await vi.waitFor(() => expect(root.textContent).toContain("Changes saved."))
})

test("external edits preserve a dirty draft and disable saving until reload", async () => {
  await mount()
  const input = root.querySelector<HTMLInputElement>('[aria-label="Style 1 name"]')!
  input.value = "My draft"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting to save"))
  listener({ ...initial(), revision: "external" })
  await vi.waitFor(() => expect(root.textContent).toContain("Your draft is preserved"))
  expect(input.value).toBe("My draft")
  expect(root.textContent).toContain("Auto-save paused")
})

test("Media archival card updates maxVideoSizeMb and maxAudioSizeMb", async () => {
  let savedSettings: SettingsSnapshot["settings"] | undefined
  const fetch = createSaveFetch((s) => {
    savedSettings = s
  })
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

  await vi.waitFor(() => expect(root.textContent).toContain("Waiting to save"))
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  expect(savedSettings?.maxVideoSizeMb).toBe(25)
  expect(savedSettings?.maxAudioSizeMb).toBe(10)
})

test("settings layout includes Reader, Library, Ingestion sections, Library link, and no loading text", async () => {
  root = document.createElement("div")
  document.body.append(root)
  render(h(SettingsApp, {}), root)
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toContain("Settings"))
  expect(root.textContent).not.toContain("Loading")
  expect(root.querySelector('.heading-actions a[href="/"]')?.textContent?.trim()).toBe("Library")
  render(null, root)
  root.remove()

  await mount()
  expect(root.querySelector("header")).toBeNull()
  expect(root.querySelector(".savebar")).toBeNull()
  expect(root.querySelector(".heading")).not.toBeNull()
  expect(root.querySelector("h1")?.textContent).toContain("Settings")
  expect(root.querySelector('.heading-actions a[href="/"]')?.textContent?.trim()).toBe("Library")
  expect(root.textContent).not.toContain("Edit in text editor")
  expect(root.querySelector("#file")).toBeNull()

  const navLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>("nav.sections a")).map((a) =>
    a.getAttribute("href"),
  )
  expect(navLinks).toEqual(["#reader", "#library", "#connector", "#sites", "#ingestion"])

  const sectionHeadings = Array.from(root.querySelectorAll(".settings-group .group-title")).map(
    (h) => h.textContent?.trim(),
  )
  expect(sectionHeadings).toEqual(["Reader", "Library", "Connector", "Sites", "Ingestion"])
  expect(root.querySelector("#library-folder")?.closest(".card")).toBe(
    root.querySelector("#storage")?.closest(".card"),
  )
  expect(
    root.querySelector('#connector a[href="/static/htdr-connector.user.js"]')?.textContent?.trim(),
  ).toBe("Install Connector Userscript")
  expect(root.querySelector("#styles h3")?.textContent).toBe("Highlight styles")
  expect(Array.from(root.querySelectorAll("#ingestion .card"), (card) => card.id)).toEqual([
    "scripts",
    "media",
  ])
  expect(root.querySelectorAll<HTMLSelectElement>("#styles .defaults select")[1]?.value).toBe(
    "blue",
  )
})

test("reordering highlight styles via switch-order handle persists the new key order in styles", async () => {
  let savedSettings: SettingsSnapshot["settings"] | undefined
  const fetch = createSaveFetch((s) => {
    savedSettings = s
  })
  vi.stubGlobal("fetch", fetch)
  await mount()

  // Initially: Style 1 is Yellow, Style 2 is Green
  expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 name"]')!.value).toBe("Yellow")
  expect(root.querySelector<HTMLInputElement>('[aria-label="Style 2 name"]')!.value).toBe("Green")

  // Click switch-order handle on Style 1 (moves it down to index 1)
  const handle1 = root.querySelector<HTMLButtonElement>('[aria-label="Reorder style 1"]')!
  handle1.click()

  // Now Style 1 is Green, Style 2 is Yellow
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 name"]')!.value).toBe(
      "Green",
    ),
  )
  expect(root.querySelector<HTMLInputElement>('[aria-label="Style 2 name"]')!.value).toBe("Yellow")
  expect(root.textContent).toContain("Waiting to save")

  // Test keyboard ArrowDown on Style 1 (Green -> moves down to index 1)
  const newHandle1 = root.querySelector<HTMLButtonElement>('[aria-label="Reorder style 1"]')!
  newHandle1.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))

  // Yellow is back on top
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 name"]')!.value).toBe(
      "Yellow",
    ),
  )

  // Move Style 2 (Green) up: click handle 2
  const handle2 = root.querySelector<HTMLButtonElement>('[aria-label="Reorder style 2"]')!
  handle2.click()
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLInputElement>('[aria-label="Style 1 name"]')!.value).toBe(
      "Green",
    ),
  )

  // Save changes and check payload styles key order
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  expect(Object.keys(savedSettings!.styles)[0]).toBe("green")
  expect(Object.keys(savedSettings!.styles)[1]).toBe("yellow")
  const reorderedTexts = [
    ...root.querySelectorAll<HTMLSpanElement>(".style .preview-light .preview-text"),
  ].map((el) => el.textContent)
  expect(reorderedTexts.slice(0, 2)).toEqual([
    "It was the best of times,",
    "it was the age of wisdom,",
  ])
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
  const lightOverlay = lightText.querySelector<HTMLSpanElement>(".preview-highlight-layer")!
  const darkOverlay = darkText.querySelector<HTMLSpanElement>(".preview-highlight-layer")!
  expect(lightText.textContent).toBe("It was the best of times,")
  expect(darkText.textContent).toBe("it was the worst of times,")
  expect(lightOverlay).not.toBeNull()
  expect(darkOverlay).not.toBeNull()

  // Inspect combined mode before verifying all preview modes.
  const initialMode = firstStyle.querySelector<HTMLSelectElement>('[aria-label="Style 1 mode"]')!
  expect(initialMode.value).toBe("fill")
  initialMode.value = "fill-and-underline"
  initialMode.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(lightOverlay.style.borderBottom).toContain("2px solid"))
  expect(lightOverlay.style.borderBottom).toContain("2px solid")
  expect(darkOverlay.style.borderBottom).toContain("2px solid")
  const initialLightUnderline = lightOverlay.style.borderBottom
  const initialDarkUnderline = darkOverlay.style.borderBottom

  // Switch to fill
  const modeSelect = firstStyle.querySelector<HTMLSelectElement>('[aria-label="Style 1 mode"]')!
  modeSelect.value = "fill"
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }))

  await vi.waitFor(() => {
    expect(lightOverlay.style.borderBottom).toBe("2px solid transparent")
    expect(darkOverlay.style.borderBottom).toBe("2px solid transparent")
  })

  // Switch to underline
  modeSelect.value = "underline"
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }))

  await vi.waitFor(() => {
    expect(lightOverlay.style.borderBottom).toBe(initialLightUnderline)
    expect(darkOverlay.style.borderBottom).toBe(initialDarkUnderline)
    expect(lightOverlay.style.backgroundColor).toBe("transparent")
    expect(darkOverlay.style.backgroundColor).toBe("transparent")
  })

  // Switch back to fill-and-underline
  modeSelect.value = "fill-and-underline"
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }))

  await vi.waitFor(() => {
    expect(lightOverlay.style.borderBottom).toBe(initialLightUnderline)
    expect(darkOverlay.style.borderBottom).toBe(initialDarkUnderline)
    expect(lightOverlay.style.backgroundColor).not.toBe("transparent")
    expect(darkOverlay.style.backgroundColor).not.toBe("transparent")
  })
})

test("Keyboard shortcuts card renders, accepts single keys without modifiers, and saves shortcuts", async () => {
  let savedSettings: SettingsSnapshot["settings"] | undefined
  const fetch = createSaveFetch((s) => {
    savedSettings = s
  })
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
  const layoutInput = root.querySelector<HTMLInputElement>(
    'input[aria-label="Toggle style override"]',
  )!
  expect(style1Input.value).toBe("1")
  expect(outlineInput.value).toBe("s")
  expect(annotationInput.value).toBe("a")
  expect(layoutInput.value).toBe("d")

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
  layoutInput.dispatchEvent(new KeyboardEvent("keydown", { key: "L", bubbles: true }))
  await vi.waitFor(() => expect(layoutInput.value).toBe("l"))

  // Save changes
  expect(root.textContent).toContain("Waiting to save")
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  await vi.waitFor(() => expect(savedSettings?.shortcuts.highlightStyle1).toBe("h"))
  expect(savedSettings?.shortcuts.toggleOutlineSidebar).toBe("p")
  expect(savedSettings?.shortcuts.toggleAnnotationSidebar).toBe("a")
  expect(savedSettings?.shortcuts.toggleStyleOverride).toBe("l")
})

test("Library section renders Library folder card with Browse, Confirm, Open Folder, and Storage section with breakdown and BroomIcon", async () => {
  const stats = {
    archiveDir: "/library",
    documentsCount: 4,
    documentsSizeBytes: 4096,
    totalSharedAssetsCount: 5,
    totalSharedAssetsBytes: 2048,
    unreferencedCount: 2,
    unreferencedBytes: 1024,
    totalBytes: 8192,
    sharedAssetsBytes: 2048,
    privateAssetsBytes: 1024,
    privateAssetsCount: 3,
    htmlPapersBytes: 4096,
    metadataAnnotationsBytes: 1024,
    metadataAnnotationsCount: 7,
  }

  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes("/api/prune")) {
      return new Response(JSON.stringify({ ok: true, stats }))
    }
    if (url === "/api/init/pick-folder") {
      return new Response(JSON.stringify({ ok: true, path: "/chosen/library/path" }))
    }
    if (url === "/api/init") {
      const body = (options?.body ? JSON.parse(options.body as string) : {}) as {
        archiveDir?: string
      }
      return new Response(JSON.stringify({ ok: true, archiveDir: body.archiveDir }))
    }
    if (url === "/api/init/open-folder") {
      return new Response(JSON.stringify({ ok: true }))
    }
    if (url === "/api/settings") {
      return new Response(
        JSON.stringify({
          ...initial(),
          path: "/chosen/library/path/settings.json",
        }),
      )
    }
    return new Response(JSON.stringify({ ok: true }))
  })
  vi.stubGlobal("fetch", fetch)

  await mount()

  // 1. Library section headings and cards
  const libraryGroup = root.querySelector("#library")!
  expect(libraryGroup).not.toBeNull()
  expect(libraryGroup.querySelector(".group-title")?.textContent).toBe("Library")

  // Library folder card
  const folderCard = root.querySelector("#library-folder")!
  expect(folderCard).not.toBeNull()
  expect(folderCard.querySelector("h3")?.textContent).toBe("Library folder")

  const dirInput = folderCard.querySelector<HTMLInputElement>(
    'input[aria-label="Library folder path"]',
  )!
  expect(dirInput.value).toBe("/library")

  const buttonIn = (container: Element, text: string) =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === text)!

  // Browse button
  buttonIn(folderCard, "Browse…").click()
  await vi.waitFor(() => expect(dirInput.value).toBe("/chosen/library/path"))
  expect(fetch).toHaveBeenCalledWith("/api/init/pick-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initialDir: "/library" }),
  })

  // Confirm button -> reloads settings
  buttonIn(folderCard, "Confirm").click()
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archiveDir: "/chosen/library/path", theme: "system" }),
    }),
  )
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/settings"))

  // Open Folder button
  buttonIn(folderCard, "Open Folder").click()
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/init/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archiveDir: "/chosen/library/path" }),
    }),
  )

  // 2. Storage section breakdown
  const storageCard = root.querySelector("#storage")!
  expect(storageCard).not.toBeNull()
  expect(storageCard.querySelector("h3")?.textContent).toBe("Storage")

  await vi.waitFor(() => expect(storageCard.textContent).toContain("8.0 KB")) // Total
  expect(storageCard.textContent).toContain("Shared assets (5)")
  expect(storageCard.textContent).toContain("Private assets (3)")
  expect(storageCard.textContent).toContain("HTML papers (4)")
  expect(storageCard.textContent).toContain("Paper metadata & annotations (7)")
  expect(storageCard.textContent).toContain("Unreferenced assets eligible for pruning (2)")

  // BroomIcon in prune button
  const pruneButton = buttonIn(storageCard, "Prune unreferenced assets")
  expect(pruneButton).toBeDefined()
  const broomIcon = pruneButton.querySelector("svg")
  expect(broomIcon).not.toBeNull()
  expect(broomIcon?.innerHTML).toContain("M13.5 10.5 22 2")
})

test("site rules show locked defaults and save custom controls independently", async () => {
  const writes: SettingsSnapshot["settings"][] = []
  vi.stubGlobal(
    "fetch",
    createSaveFetch((settings) => writes.push(settings)),
  )
  await mount()

  const siteCard = root.querySelector("#sites #pruning")!
  const rules = Array.from(siteCard.querySelectorAll<HTMLDetailsElement>("details.prune-rule"))
  const defaultCount = DEFAULT_SETTINGS.pruneRules.length
  const ruleTitle = (rule: Element) => rule.querySelector(".prune-title")?.textContent ?? ""
  const findRule = (name: string) => rules.find((rule) => ruleTitle(rule) === name)!
  expect(rules).toHaveLength(defaultCount)
  expect(rules.every((rule) => !rule.open)).toBe(true)
  expect(ruleTitle(rules[0])).toBe("Global")
  expect(rules.slice(1).map(ruleTitle)).toEqual(
    DEFAULT_SETTINGS.pruneRules
      .filter((rule) => rule.host !== "*")
      .map((rule) => rule.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
  )
  expect(siteCard.querySelector("summary input")).toBeNull()

  const global = findRule("Global")
  const name = global.querySelector<HTMLInputElement>('input[aria-label="Rule name 1"]')!
  const host = global.querySelector<HTMLInputElement>('input[aria-label="Rule host 1"]')!
  const selectors = global.querySelector<HTMLTextAreaElement>("textarea")!
  expect(name.value).toBe("Global")
  expect(host.value).toBe("*")
  expect(name.readOnly).toBe(true)
  expect(host.readOnly).toBe(true)
  expect(selectors.readOnly).toBe(true)
  expect(global.querySelectorAll('[role="switch"]')).toHaveLength(1)
  expect(global.querySelectorAll("button")).toHaveLength(0)
  expect(global.textContent).toContain("Default rules cannot be edited, but can be disabled.")

  const arxiv = findRule("arXiv")
  const arxivStyle = arxiv.querySelectorAll<HTMLInputElement>('[role="switch"]')[1]
  expect(arxivStyle.disabled).toBe(false)
  expect(arxivStyle.checked).toBe(true)
  const arxivCss = arxiv.querySelectorAll("textarea")[1]
  expect(arxivCss.value).toContain(".ltx_page_main")
  expect(arxivCss.readOnly).toBe(true)

  const rxiv = findRule("bioRxiv & medRxiv")
  expect(rxiv.querySelector("summary")?.textContent).toContain("biorxiv.org, medrxiv.org")
  expect(rxiv.querySelectorAll("textarea")[1].value).toContain(".jcore-2col-layout")

  const aps = findRule("APS Journals")
  const [apsPruning, apsStyle] = aps.querySelectorAll<HTMLInputElement>('[role="switch"]')
  expect(apsPruning.checked).toBe(true)
  expect(apsStyle.checked).toBe(true)
  const [apsSelectors, apsCss] = aps.querySelectorAll("textarea")
  expect(apsSelectors.value).toContain("#article-body > .title-wrapper > .right")
  expect(apsCss.value).toContain("#article-page-wrapper")

  const natureIndex = DEFAULT_SETTINGS.pruneRules.findIndex((rule) => rule.host === "nature.com")
  const nature = findRule("Nature")
  const [naturePruning, natureStyle] = nature.querySelectorAll<HTMLInputElement>('[role="switch"]')
  expect(naturePruning.checked).toBe(true)
  expect(natureStyle.checked).toBe(true)
  const natureCss = nature.querySelectorAll("textarea")[1]
  expect(natureCss.readOnly).toBe(true)
  expect(natureCss.value.split("\n").slice(0, 3)).toEqual([
    ".c-article-main { justify-content: center !important; }",
    "main.js-main-column {",
    "  max-width: var(--htdr-col-width, 820px) !important;",
  ])
  natureStyle.click()

  const globalToggle = global.querySelector<HTMLInputElement>('[role="switch"]')!
  globalToggle.click()
  await vi.waitFor(() => expect(globalToggle.checked).toBe(false))

  button("Add rule").click()
  await vi.waitFor(() =>
    expect(siteCard.querySelectorAll("details")).toHaveLength(defaultCount + 1),
  )
  const custom = siteCard.querySelectorAll("details")[defaultCount]
  expect(custom.open).toBe(true)
  const customPruning = custom.querySelector<HTMLInputElement>('[role="switch"]')!
  expect(customPruning.checked).toBe(true)
  expect(customPruning.disabled).toBe(false)
  const customName = custom.querySelector<HTMLInputElement>('input[aria-label^="Rule name"]')!
  const customHost = custom.querySelector<HTMLInputElement>('input[aria-label^="Rule host"]')!
  const customCss = custom.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label^="Style override CSS"]',
  )!
  expect(customName.readOnly).toBe(false)
  expect(customHost.readOnly).toBe(false)
  expect(customCss.readOnly).toBe(false)
  custom.open = false
  for (const [field, value] of [
    [customName, "arXiv"],
    [customHost, "myblog.example, alt.example"],
    [customCss, "main { max-width: 800px; }"],
  ] as const) {
    field.value = value
    field.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const [save, remove] = custom.querySelectorAll("button")
  expect(save.textContent?.trim()).toBe("Save rule")
  expect(remove.textContent?.trim()).toBe("Remove rule")
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(custom.open).toBe(false)
  expect(writes[1].pruneRules).toHaveLength(defaultCount)
  expect(writes[1].pruneRules[natureIndex]).toMatchObject({ enabled: true, styleEnabled: false })
  expect(writes[1].pruneSelectors["nature.com"]).toBeDefined()
  expect(writes[1].pruneSelectors["*"]).toBeUndefined()
  await vi.waitFor(() => expect(save.disabled).toBe(false))
  save.click()
  await vi.waitFor(() => expect(writes).toHaveLength(3))
  expect(writes[2].pruneRules.at(-1)).toMatchObject({
    name: "arXiv",
    host: "myblog.example, alt.example",
    selectors: [],
    styleEnabled: true,
    styleCss: "main { max-width: 800px; }",
  })
  expect(writes[2].pruneSelectors["myblog.example"]).toBeUndefined()
  await vi.waitFor(() => {
    const [pinned, ...names] = Array.from(siteCard.querySelectorAll("details"), ruleTitle)
    expect(pinned).toBe("Global")
    expect(names.filter((name) => name === "arXiv")).toHaveLength(2)
    expect(names).toEqual(
      names.toSorted((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    )
  })
  await vi.waitFor(() => expect(remove.disabled).toBe(false))
  remove.click()
  await vi.waitFor(() => expect(siteCard.querySelectorAll("details")).toHaveLength(defaultCount))
  expect(writes[3].pruneRules).toHaveLength(defaultCount)
})

test("site rules for the same saved hostname share a collapsible row", async () => {
  await mount()
  const next = initial()
  next.revision = "with-custom-rule"
  next.settings.pruneRules.push(
    { name: "Nature", host: "nature.com", selectors: [".custom"], enabled: true },
    { name: "Article cleanup", host: "nature.com", selectors: [".extra"], enabled: true },
  )
  listener(next)
  const findSite = () =>
    Array.from(root.querySelectorAll("#sites details")).find(
      (rule) => rule.querySelector(".prune-title")?.textContent === "Nature",
    )!
  await vi.waitFor(() => expect(findSite().querySelectorAll(".prune-body")).toHaveLength(3))
  const site = findSite()
  expect(root.querySelectorAll("#sites details")).toHaveLength(DEFAULT_SETTINGS.pruneRules.length)
  expect(site.querySelector("summary")?.textContent).toContain("Nature")
  expect(Array.from(site.querySelectorAll("h4"), (heading) => heading.textContent)).toEqual([
    "Article cleanup",
    "Nature",
    "Nature (custom)",
  ])
})

test("auto-save serializes requests, preserves newer edits, and recognizes its disk notification", async () => {
  let finish!: (response: Response) => void
  const requests: { settings: SettingsSnapshot["settings"]; revision: string }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options?: RequestInit) => {
      if (url !== "/api/settings") return new Response(JSON.stringify({ ok: true, stats: null }))
      const settings = JSON.parse(options!.body as string) as SettingsSnapshot["settings"]
      requests.push({
        settings,
        revision: (options!.headers as Record<string, string>)["If-Match"],
      })
      if (requests.length === 1)
        return new Promise<Response>((resolve) => {
          finish = resolve
        })
      return new Response(JSON.stringify({ ...initial(), revision: "second", settings }))
    }),
  )
  await mount()
  const input = root.querySelector<HTMLInputElement>('[aria-label="Style 1 name"]')!
  input.value = "First"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  expect(root.querySelector("fieldset")!.disabled).toBe(false)
  input.value = "Second"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(input.value).toBe("Second"))
  const saved = { ...initial(), revision: "first", settings: requests[0].settings }
  listener(saved)
  finish(new Response(JSON.stringify(saved)))
  await vi.waitFor(() => expect(requests).toHaveLength(2))
  expect(requests[1].revision).toBe("first")
  expect(requests[1].settings.styles.yellow.label).toBe("Second")
  expect(input.value).toBe("Second")
  expect(root.textContent).not.toContain("Your draft is preserved")
})

test("failed auto-save retains edits and allows retry without looping requests", async () => {
  const fetch = createSaveFetch()
  fetch.mockImplementationOnce(async () => new Response(JSON.stringify({ ok: true, stats: null })))
  fetch.mockImplementationOnce(
    async () => new Response(JSON.stringify({ error: "Disk unavailable" }), { status: 500 }),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()
  root.querySelector<HTMLButtonElement>('[aria-label="Dark theme"]')!.click()
  await vi.waitFor(() => expect(root.textContent).toContain("Disk unavailable"))
  expect(document.documentElement.dataset.theme).toBe("dark")
  const calls = fetch.mock.calls.length
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(fetch.mock.calls).toHaveLength(calls)
  button("Retry save").click()
  await vi.waitFor(() => expect(root.textContent).toContain("Changes saved."))
})

test("script regex validation runs on Save and retains invalid drafts", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  const input = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
  input.value = "["
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save").disabled).toBe(false))
  button("Save").click()
  await vi.waitFor(() => expect(root.querySelector("#scripts [role=alert]")).not.toBeNull())
  expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(false)
  expect(input.value).toBe("[")
  input.value = "example\\.org"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save").disabled).toBe(false))
  button("Save").click()
  await vi.waitFor(() => expect(button("Save").disabled).toBe(true))
  expect(fetch.mock.calls.filter(([url]) => url === "/api/settings")).toHaveLength(1)
})

test("Save preserves textarea whitespace and avoids redundant normalized writes", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  const input = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
  input.value = "example\\.org\n"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save").disabled).toBe(false))
  button("Save").click()
  await vi.waitFor(() => expect(button("Save").disabled).toBe(true))
  expect(input.value).toBe("example\\.org\n")
  input.value += "\n"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() =>
    expect(root.querySelector("#scripts .rule-save [role=status]")?.textContent).toBe(
      "Unsaved changes",
    ),
  )
  await vi.waitFor(() => expect(button("Save").disabled).toBe(false))
  button("Save").click()
  await vi.waitFor(() => expect(button("Save").disabled).toBe(true))
  expect(input.value).toBe("example\\.org\n\n")
  expect(fetch.mock.calls.filter(([url]) => url === "/api/settings")).toHaveLength(1)
})

test("script rules stay local after blur and require explicit Save", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  const input = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
  const testUrl = root.querySelector<HTMLInputElement>('[aria-label="Script URL to test"]')!
  expect(button("Save").parentElement?.lastElementChild?.textContent).toBe(
    "One regular expression per line.",
  )
  expect(
    button("Save").compareDocumentPosition(testUrl) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  input.focus()
  input.value = "^h"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(false)
  input.value = "^https://example\\.org/"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  input.blur()
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(false)
  await vi.waitFor(() => expect(button("Save").disabled).toBe(false))
  button("Save").click()
  await vi.waitFor(() => expect(button("Save").disabled).toBe(true))
  expect(root.querySelector("#scripts .rule-save [role=status]")?.textContent).toBe("")
  const payload = JSON.parse(
    fetch.mock.calls.find(([url]) => url === "/api/settings")![1]!.body!,
  ) as SettingsSnapshot["settings"]
  expect(payload.scriptWhitelist).toEqual(["^https://example\\.org/"])
})

test("an incomplete new pruning rule stays local while other options auto-save", async () => {
  const defaultCount = DEFAULT_SETTINGS.pruneRules.length
  let savedSettings: SettingsSnapshot["settings"] | undefined
  vi.stubGlobal(
    "fetch",
    createSaveFetch((settings) => {
      savedSettings = settings
    }),
  )
  await mount()
  button("Add rule").click()
  await vi.waitFor(() =>
    expect(root.querySelectorAll("details.prune-rule")).toHaveLength(defaultCount + 1),
  )
  root.querySelector<HTMLButtonElement>('[aria-label="Dark theme"]')!.click()
  await vi.waitFor(() => expect(savedSettings?.theme).toBe("dark"))
  expect(savedSettings!.pruneRules).toHaveLength(defaultCount)
  expect(root.querySelectorAll("details.prune-rule")).toHaveLength(defaultCount + 1)
  expect(root.querySelector("#sites .rule-save [role=status]")?.textContent).toBe("Unsaved changes")
  await vi.waitFor(() =>
    expect(root.querySelector(".savebar")?.textContent).toContain("Changes saved."),
  )
  expect(button("Retry save")).toBeUndefined()
})

test("Saving isolates rule cards from auto-save and validates CSS before writing", async () => {
  const defaultCount = DEFAULT_SETTINGS.pruneRules.length
  const addedLabelIndex = defaultCount + 1
  const writes: SettingsSnapshot["settings"][] = []
  vi.stubGlobal(
    "fetch",
    createSaveFetch((settings) => writes.push(settings)),
  )
  await mount()
  button("Add rule").click()
  await vi.waitFor(() =>
    expect(root.querySelectorAll("details.prune-rule")).toHaveLength(defaultCount + 1),
  )
  const name = root.querySelector<HTMLInputElement>(`[aria-label="Rule name ${addedLabelIndex}"]`)!
  const host = root.querySelector<HTMLInputElement>(`[aria-label="Rule host ${addedLabelIndex}"]`)!
  const css = root.querySelector<HTMLTextAreaElement>(
    `[aria-label="Pruning selectors ${addedLabelIndex}"]`,
  )!
  const saveRule = css.closest("details")!.querySelector<HTMLButtonElement>("button")!
  const regex = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
  name.value = "Custom"
  name.dispatchEvent(new Event("input", { bubbles: true }))
  host.value = "example.org"
  host.dispatchEvent(new Event("input", { bubbles: true }))
  css.value = "["
  css.dispatchEvent(new Event("input", { bubbles: true }))
  regex.value = "["
  regex.dispatchEvent(new Event("input", { bubbles: true }))
  root.querySelector<HTMLButtonElement>('[aria-label="Dark theme"]')!.click()
  await vi.waitFor(() => expect(writes).toHaveLength(1))
  expect(writes[0].theme).toBe("dark")
  expect(writes[0].pruneRules).toEqual(initial().settings.pruneRules)
  expect(writes[0].scriptWhitelist).toEqual(initial().settings.scriptWhitelist)
  await vi.waitFor(() => expect(saveRule.disabled).toBe(false))
  saveRule.click()
  await vi.waitFor(() =>
    expect(root.querySelector("#pruning [role=alert]")?.textContent).toContain(
      "Invalid CSS selector",
    ),
  )
  expect(writes).toHaveLength(1)
  css.value = ".ads\n"
  css.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(css.value).toBe(".ads\n"))
  saveRule.click()
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1].pruneRules.at(-1)?.selectors).toEqual([".ads"])
  expect(writes[1].scriptWhitelist).toEqual(initial().settings.scriptWhitelist)
  expect(writes[1].theme).toBe("dark")
  await vi.waitFor(() => expect(button("Save").disabled).toBe(false))
  button("Save").click()
  await vi.waitFor(() => expect(root.querySelector("#scripts [role=alert]")).not.toBeNull())
  expect(writes).toHaveLength(2)
  regex.value = "example\\.org"
  regex.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(regex.value).toBe("example\\.org"))
  button("Save").click()
  await vi.waitFor(() => expect(writes).toHaveLength(3))
  expect(writes[2].scriptWhitelist).toEqual(["example\\.org"])
  expect(writes[2].pruneRules).toEqual(writes[1].pruneRules)
  expect(css.value).toBe(".ads\n")
})

test("clicking the minimap row text does not toggle the switch, only clicking the switch does", async () => {
  await mount()
  const label = root.querySelector<HTMLSpanElement>("#minimap-visible-label")!
  const toggle = root.querySelector<HTMLInputElement>(
    'input[role="switch"][aria-labelledby="minimap-visible-label"]',
  )!
  expect(label.textContent).toBe("Show annotation markers beside the scrollbar")
  expect(toggle.checked).toBe(true)

  label.click()
  label.parentElement!.click()
  expect(toggle.checked).toBe(true)

  toggle.click()
  expect(toggle.checked).toBe(false)
})
