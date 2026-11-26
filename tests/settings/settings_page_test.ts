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
  expect(root.querySelector(".heading")).not.toBeNull()
  expect(root.querySelector("h1")?.textContent).toContain("Settings")
  expect(root.querySelector('.heading-actions a[href="/"]')?.textContent?.trim()).toBe("Library")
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
  expect(Array.from(root.querySelectorAll("#ingestion .card"), (card) => card.id)).toEqual([
    "pruning",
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

  // Inspect combined mode before verifying all preview modes.
  const initialMode = firstStyle.querySelector<HTMLSelectElement>('[aria-label="Style 1 mode"]')!
  expect(initialMode.value).toBe("fill")
  initialMode.value = "fill-and-underline"
  initialMode.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(lightText.style.borderBottom).toContain("2px solid"))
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
  expect(style1Input.value).toBe("1")
  expect(outlineInput.value).toBe("q")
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
  expect(root.textContent).toContain("Waiting to save")
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  await vi.waitFor(() => expect(savedSettings?.shortcuts.highlightStyle1).toBe("h"))
  expect(savedSettings?.shortcuts.toggleOutlineSidebar).toBe("p")
  expect(savedSettings?.shortcuts.toggleAnnotationSidebar).toBe("a")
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
    htmlPapersBytes: 4096,
    metadataAnnotationsBytes: 1024,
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
  expect(storageCard.textContent).toContain("Private assets")
  expect(storageCard.textContent).toContain("HTML Papers (4)")
  expect(storageCard.textContent).toContain("Metadata & Annotations")
  expect(storageCard.textContent).toContain("Unreferenced assets eligible for pruning (2)")

  // BroomIcon in prune button
  const pruneButton = buttonIn(storageCard, "Prune unreferenced assets")
  expect(pruneButton).toBeDefined()
  const broomIcon = pruneButton.querySelector("svg")
  expect(broomIcon).not.toBeNull()
  expect(broomIcon?.innerHTML).toContain("M13.5 10.5 22 2")
})

test("DOM pruning card renders default rules with summary toggle, allows disabling default rules, and adding/removing custom rules", async () => {
  let savedSettings: SettingsSnapshot["settings"] | undefined
  const fetch = createSaveFetch((s) => {
    savedSettings = s
  })
  vi.stubGlobal("fetch", fetch)
  await mount()

  const pruningCard = root.querySelector("#pruning")!
  expect(pruningCard).not.toBeNull()
  expect(pruningCard.querySelector("h3")?.textContent).toBe("DOM pruning")

  const defaultCount = DEFAULT_SETTINGS.pruneRules.length
  const addedIndex = defaultCount
  const addedLabelIndex = defaultCount + 1

  // Check default rules render inside <details class="prune-rule">
  const rules = Array.from(pruningCard.querySelectorAll("details.prune-rule"))
  expect(rules).toHaveLength(defaultCount)

  // Summary titles
  const summaries = rules.map((r) => r.querySelector(".prune-title")?.textContent)
  expect(summaries).toEqual(DEFAULT_SETTINGS.pruneRules.map((r) => r.name))

  // Enable toggles: both are checked by default
  const globalToggle = rules[0].querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const arxivToggle = rules[1].querySelector<HTMLInputElement>('input[type="checkbox"]')!
  expect(globalToggle.checked).toBe(true)
  expect(arxivToggle.checked).toBe(true)

  // Default rules cannot be edited: inputs and textareas have disabled attribute
  const name1 = rules[0].querySelector<HTMLInputElement>('input[aria-label="Pruning name 1"]')!
  const host1 = rules[0].querySelector<HTMLInputElement>('input[aria-label="Pruning host 1"]')!
  const selectors1 = rules[0].querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Pruning selectors 1"]',
  )!
  expect(name1.disabled).toBe(true)
  expect(host1.disabled).toBe(true)
  expect(selectors1.disabled).toBe(true)
  expect(rules[0].querySelector(".hint")?.textContent).toContain(
    "Default rules cannot be edited, but can be disabled.",
  )

  // Default rules do not have a Trash button
  expect(rules[0].querySelector('button[aria-label="Remove pruning rule 1"]')).toBeNull()

  // 1. Disable Global (default) rule
  globalToggle.click()
  await vi.waitFor(() => expect(globalToggle.checked).toBe(false))
  expect(root.textContent).toContain("Unapplied changes")

  // 2. Add custom rule
  const addBtn = button("Add rule")
  expect(addBtn).toBeDefined()
  addBtn.click()

  await vi.waitFor(() => {
    expect(pruningCard.querySelectorAll("details.prune-rule")).toHaveLength(defaultCount + 1)
  })

  const newRule = pruningCard.querySelectorAll("details.prune-rule")[addedIndex]
  const newName = newRule.querySelector<HTMLInputElement>(
    `input[aria-label="Pruning name ${addedLabelIndex}"]`,
  )!
  const newHost = newRule.querySelector<HTMLInputElement>(
    `input[aria-label="Pruning host ${addedLabelIndex}"]`,
  )!
  const newSelectors = newRule.querySelector<HTMLTextAreaElement>(
    `textarea[aria-label="Pruning selectors ${addedLabelIndex}"]`,
  )!
  const removeBtn = newRule.querySelector<HTMLButtonElement>(
    `button[aria-label="Remove pruning rule ${addedLabelIndex}"]`,
  )!

  expect(newName.value).toBe("Untitled rule")
  expect(newRule.querySelector("summary button")).toBeNull()
  expect(newRule.querySelector("summary")?.textContent).not.toContain("Enabled")
  expect(newName.disabled).toBe(false)
  expect(newHost.disabled).toBe(false)
  expect(newSelectors.disabled).toBe(false)
  expect(removeBtn).not.toBeNull()

  // Fill in custom rule
  newName.value = "Custom Blog"
  newName.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() =>
    expect(
      pruningCard.querySelector<HTMLInputElement>(
        `input[aria-label="Pruning name ${addedLabelIndex}"]`,
      )!.value,
    ).toBe("Custom Blog"),
  )

  const currentHost = pruningCard.querySelector<HTMLInputElement>(
    `input[aria-label="Pruning host ${addedLabelIndex}"]`,
  )!
  currentHost.value = "myblog.example"
  currentHost.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() =>
    expect(
      pruningCard.querySelector<HTMLInputElement>(
        `input[aria-label="Pruning host ${addedLabelIndex}"]`,
      )!.value,
    ).toBe("myblog.example"),
  )

  const currentSelectors = pruningCard.querySelector<HTMLTextAreaElement>(
    `textarea[aria-label="Pruning selectors ${addedLabelIndex}"]`,
  )!
  currentSelectors.value = ".cookie\n.ads"
  currentSelectors.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() =>
    expect(
      pruningCard.querySelector<HTMLTextAreaElement>(
        `textarea[aria-label="Pruning selectors ${addedLabelIndex}"]`,
      )!.value,
    ).toBe(".cookie\n.ads"),
  )

  // Apply the entire pruning card.
  button("Apply pruning rules").click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(true),
  )
  await vi.waitFor(() => expect(root.textContent).toContain("Changes saved."))

  expect(savedSettings?.pruneRules).toHaveLength(defaultCount + 1)
  expect(savedSettings?.pruneRules[0]).toMatchObject({
    name: "Global (default)",
    enabled: false,
    isDefault: true,
  })
  expect(savedSettings?.pruneRules[1]).toMatchObject({
    name: "arXiv (default)",
    enabled: true,
    isDefault: true,
  })
  expect(savedSettings?.pruneRules[addedIndex]).toMatchObject({
    name: "Custom Blog",
    host: "myblog.example",
    selectors: [".cookie", ".ads"],
    enabled: true,
  })
  // Global was disabled, so '*' is not in pruneSelectors
  expect(savedSettings?.pruneSelectors["*"]).toBeUndefined()
  expect(savedSettings?.pruneSelectors["arxiv.org"]).toBeDefined()
  expect(savedSettings?.pruneSelectors["myblog.example"]).toEqual([".cookie", ".ads"])

  // 3. Remove custom rule
  root
    .querySelector<HTMLButtonElement>(
      `#pruning button[aria-label="Remove pruning rule ${addedLabelIndex}"]`,
    )!
    .click()
  await vi.waitFor(() => {
    expect(root.querySelectorAll("#pruning details.prune-rule")).toHaveLength(defaultCount)
  })
  expect(root.textContent).toContain("Unapplied changes")
  button("Apply pruning rules").click()
  await vi.waitFor(() => expect(savedSettings?.pruneRules).toHaveLength(defaultCount))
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

test("script regex validation runs on Apply and retains invalid drafts", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  const input = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
  input.value = "["
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(false))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(root.querySelector("#scripts [role=alert]")).not.toBeNull())
  expect(fetch.mock.calls.some(([url]) => url === "/api/settings")).toBe(false)
  expect(input.value).toBe("[")
  input.value = "example\\.org"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(false))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(true))
  expect(fetch.mock.calls.filter(([url]) => url === "/api/settings")).toHaveLength(1)
})

test("Apply preserves textarea whitespace and avoids redundant normalized writes", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  const input = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
  input.value = "example\\.org\n"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(false))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(true))
  expect(input.value).toBe("example\\.org\n")
  input.value += "\n"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(root.textContent).toContain("Unapplied changes"))
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(false))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(true))
  expect(input.value).toBe("example\\.org\n\n")
  expect(fetch.mock.calls.filter(([url]) => url === "/api/settings")).toHaveLength(1)
})

test("script rules stay local after blur and require explicit Apply", async () => {
  const fetch = createSaveFetch()
  vi.stubGlobal("fetch", fetch)
  await mount()
  const input = root.querySelector<HTMLTextAreaElement>("#scripts textarea")!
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
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(false))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(true))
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
  expect(root.textContent).toContain("Complete the host and selectors before applying this rule.")
  expect(button("Retry save")).toBeUndefined()
})

test("Apply isolates rule cards from auto-save and validates CSS before writing", async () => {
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
  const name = root.querySelector<HTMLInputElement>(
    `[aria-label="Pruning name ${addedLabelIndex}"]`,
  )!
  const host = root.querySelector<HTMLInputElement>(
    `[aria-label="Pruning host ${addedLabelIndex}"]`,
  )!
  const css = root.querySelector<HTMLTextAreaElement>(
    `[aria-label="Pruning selectors ${addedLabelIndex}"]`,
  )!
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
  await vi.waitFor(() => expect(button("Apply pruning rules").disabled).toBe(false))
  button("Apply pruning rules").click()
  await vi.waitFor(() =>
    expect(root.querySelector("#pruning [role=alert]")?.textContent).toContain(
      "Invalid CSS selector",
    ),
  )
  expect(writes).toHaveLength(1)
  css.value = ".ads\n"
  css.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(css.value).toBe(".ads\n"))
  button("Apply pruning rules").click()
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1].pruneRules.at(-1)?.selectors).toEqual([".ads"])
  expect(writes[1].scriptWhitelist).toEqual(initial().settings.scriptWhitelist)
  expect(writes[1].theme).toBe("dark")
  await vi.waitFor(() => expect(button("Apply script rules").disabled).toBe(false))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(root.querySelector("#scripts [role=alert]")).not.toBeNull())
  expect(writes).toHaveLength(2)
  regex.value = "example\\.org"
  regex.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(regex.value).toBe("example\\.org"))
  button("Apply script rules").click()
  await vi.waitFor(() => expect(writes).toHaveLength(3))
  expect(writes[2].scriptWhitelist).toEqual(["example\\.org"])
  expect(writes[2].pruneRules).toEqual(writes[1].pruneRules)
  expect(css.value).toBe(".ads\n")
})
