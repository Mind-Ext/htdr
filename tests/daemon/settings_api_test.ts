import { apiAccessPolicy } from "../../src/daemon/api_access.ts"
import { Hono } from "hono"
import { initializeLibrary } from "../../src/daemon/init.ts"
import { requireInitializedLibrary } from "../../src/daemon/library_guard.ts"
import { mkdir, stat, mkdtemp, readFile, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { createSettingsRouter } from "../../src/daemon/routes/settings.ts"
import {
  DEFAULT_SETTINGS,
  loadSettings,
  readSettingsSnapshot,
  saveSettings,
  watchSettings,
} from "../../src/daemon/settings.ts"
import { derivePruneSelectors, type SettingsSnapshot } from "../../src/shared/settings.ts"

async function setup(initialize = true) {
  const path = await mkdtemp(join(tmpdir(), "htdr-settings-test-"))
  if (initialize) await initializeLibrary(path, { seedSample: false, saveGlobalPointer: false })
  const openFile = vi.fn(async () => true)
  const app = new Hono()
  app.use("*", apiAccessPolicy())
  app.use(
    "*",
    requireInitializedLibrary(() => path),
  )
  app.route(
    "/",
    createSettingsRouter(() => path, openFile),
  )
  return { path, app, openFile }
}

test("settings API round trips custom styles and preserves unknown fields", async () => {
  const { app, path } = await setup()
  const initial = (await (await app.request("/")).json()) as SettingsSnapshot
  expect(initial.settings.shortcuts.highlightStyle1).toBe("1")
  expect(JSON.parse(await readFile(join(path, "settings.json"), "utf8"))).toEqual(initial.settings)
  const settings = structuredClone(initial.settings)
  settings.theme = "dark"
  settings.styles.green = {
    label: "Evidence",
    color: "#123456",
    opacity: 0.45,
    mode: "underline",
  }
  settings.shortcuts.highlightStyle2 = "6"
  settings.defaultAnnotationStyle = "green"
  settings.futureOption = { enabled: true }
  const saved = await app.request("/", {
    method: "PUT",
    headers: { "If-Match": initial.revision, "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  })
  expect(saved.status).toBe(200)
  expect(((await saved.json()) as SettingsSnapshot).settings).toEqual(settings)
  expect((await loadSettings(path)).futureOption).toEqual({ enabled: true })
})

test("settings rejects malformed schemas, colors, regexes, shortcuts and selectors without changing disk", async () => {
  const { app, path } = await setup()
  await app.request("/")
  const original = await readFile(join(path, "settings.json"), "utf8")
  const badSettings: unknown[] = [
    null,
    [],
    { theme: "sepia" },
    { scriptWhitelist: ["["] },
    { scriptWhitelist: [42] },
    { pruneSelectors: { "bad/host": [] } },
    { pruneSelectors: { "*": ["div["] } },
    { pruneRules: "not-an-array" },
    { pruneRules: [null] },
    { pruneRules: [{ name: "" }] },
    { pruneRules: [{ name: "Rule", host: "bad host", selectors: [".a"], enabled: true }] },
    { pruneRules: [{ name: "Rule", host: "example.org,", selectors: [".a"], enabled: true }] },
    { pruneRules: [{ name: "Rule", host: "*, example.org", selectors: [".a"], enabled: true }] },
    { pruneRules: [{ name: "Rule", host: "*", selectors: [], enabled: true }] },
    { pruneRules: [{ name: "Rule", host: "*", selectors: [""], enabled: true }] },
    { pruneRules: [{ name: "Rule", host: "*", selectors: [".a"], enabled: "not-a-boolean" }] },
    { pruneRules: [{ name: "Rule", host: "*", selectors: ["div["], enabled: false }] },
    { shortcuts: "not-an-object" },
  ]
  for (const patch of [{ color: "red" }, { mode: "dashed" }, { opacity: 2 }]) {
    const settings = structuredClone(DEFAULT_SETTINGS)
    Object.assign(settings.styles.yellow, patch)
    badSettings.push(settings)
  }
  for (const shortcutPatch of [
    { highlightStyle1: "Ctrl+1" },
    { highlightStyle1: "12" },
    { highlightStyle1: " " },
    { highlightStyle1: "2" },
    { unknownKey: "x" },
  ]) {
    const settings = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>
    settings.shortcuts = { ...DEFAULT_SETTINGS.shortcuts, ...shortcutPatch }
    badSettings.push(settings)
  }
  for (const settings of badSettings) {
    expect((await app.request("/", { method: "PUT", body: JSON.stringify(settings) })).status).toBe(
      400,
    )
    expect(await readFile(join(path, "settings.json"), "utf8")).toBe(original)
  }
})

test("shortcuts validation accepts single keys, strips legacy style shortcuts, and rejects duplicates and invalid values", async () => {
  const { app } = await setup()
  const initial = (await (await app.request("/")).json()) as SettingsSnapshot

  const validSettings = structuredClone(initial.settings)
  const legacyShortcuts = {
    highlightStyle1: "D",
    highlightStyle2: "",
    highlightStyle3: "",
    highlightStyle4: "",
    highlightStyle5: "",
    toggleOutlineSidebar: "Y",
    toggleAnnotationSidebar: "Z",
  }
  ;(validSettings.styles.yellow as unknown as Record<string, unknown>).shortcut = "1"

  const saved = await app.request("/", {
    method: "PUT",
    headers: { "If-Match": initial.revision, "Content-Type": "application/json" },
    body: JSON.stringify({ ...validSettings, shortcuts: legacyShortcuts }),
  })
  expect(saved.status).toBe(200)
  const savedData = (await saved.json()) as SettingsSnapshot
  expect(savedData.settings.shortcuts.highlightStyle1).toBe("d")
  expect(savedData.settings.shortcuts.toggleStyleOverride).toBe("")
  expect(savedData.settings.shortcuts.toggleOutlineSidebar).toBe("y")
  expect(savedData.settings.shortcuts.toggleAnnotationSidebar).toBe("z")
  expect(
    (savedData.settings.styles.yellow as unknown as Record<string, unknown>).shortcut,
  ).toBeUndefined()
})

test("settings serializes concurrent saves and rejects stale revisions", async () => {
  const { app, path } = await setup()
  const initial = (await (await app.request("/")).json()) as SettingsSnapshot
  const results = await Promise.all(
    ["dark", "light"].map(
      async (theme) =>
        await app.request("/", {
          method: "PUT",
          headers: { "If-Match": initial.revision },
          body: JSON.stringify({ ...initial.settings, theme }),
        }),
    ),
  )
  expect(results.map((r) => r.status).sort()).toEqual([200, 409])
  expect((await loadSettings(path)).theme).toBe("dark")
})

test("settings retains last valid external settings, preserves malformed files and recovers", async () => {
  const { path } = await setup()
  await saveSettings(path, { theme: "dark", defaultAnnotationStyle: "purple" })
  const file = join(path, "settings.json")
  await writeFile(file, '{"theme":"light"}')
  expect((await readSettingsSnapshot(path)).settings.theme).toBe("light")
  for (const invalid of [
    "{ broken",
    '{"theme":"sepia"}',
    '{"styles":null}',
    '{"pruneSelectors":{"*":["div["]}}',
  ]) {
    await writeFile(file, invalid)
    const snapshot = await readSettingsSnapshot(path)
    expect(snapshot.settings.theme).toBe("light")
    expect(snapshot.warning).toContain("last valid settings")
    expect(await readFile(file, "utf8")).toBe(invalid)
  }
  await writeFile(file, '{"theme":"dark"}')
  expect((await readSettingsSnapshot(path)).warning).toBeNull()
})

test("directory watch observes repeated atomic editor saves and stops cleanly", async () => {
  const { path } = await setup()
  await saveSettings(path, {})
  const change = vi.fn()
  const stop = watchSettings(path, change)
  try {
    for (let i = 1; i <= 2; i++) {
      await writeFile(
        join(path, "editor.tmp"),
        JSON.stringify({ theme: i === 1 ? "dark" : "light" }),
      )
      await rename(join(path, "editor.tmp"), join(path, "settings.json"))
      await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(i))
    }
  } finally {
    stop()
  }
})

test("settings SSE delivers initial and externally saved snapshots and cleans up on abort", async () => {
  const { app, path } = await setup()
  const abort = new AbortController()
  const response = await app.request("/events", { signal: abort.signal })
  expect(response.headers.get("Content-Type")).toContain("text/event-stream")
  const reader = response.body!.getReader()
  async function nextEvent() {
    let text = ""
    while (!text.includes("\n\n")) text += new TextDecoder().decode((await reader.read()).value)
    return text
  }
  try {
    expect(await nextEvent()).toContain('"theme":"system"')
    await writeFile(join(path, "editor.tmp"), '{"theme":"dark"}')
    await rename(join(path, "editor.tmp"), join(path, "settings.json"))
    expect(await nextEvent()).toContain('"theme":"dark"')
    await writeFile(join(path, "settings.json"), "{ broken")
    const invalidEvent = await nextEvent()
    expect(invalidEvent).toContain("last valid settings")
    expect(invalidEvent).toContain('"theme":"dark"')
  } finally {
    abort.abort()
    await reader.cancel()
  }
})

test("settings mutating routes reject foreign origins, and editor opens only the configured file", async () => {
  const { app, openFile, path } = await setup()
  expect(
    (await app.request("/open", { method: "POST", headers: { Origin: "https://foreign.example" } }))
      .status,
  ).toBe(403)
  expect(openFile).not.toHaveBeenCalled()
  expect(
    (await app.request("/open", { method: "POST", body: '{"path":"/etc/passwd"}' })).status,
  ).toBe(200)
  expect(openFile).toHaveBeenCalledWith(join(path, "settings.json"))
})

test("regex tester matches case insensitively and rejects invalid regex syntax", async () => {
  const { app } = await setup()
  const request = (patterns: string[]) =>
    app.request("/test-regex", {
      method: "POST",
      body: JSON.stringify({ patterns, url: "https://ARXIV.org/script.js" }),
    })
  expect(await (await request(["arxiv\\.org/"])).json()).toMatchObject({ allowed: true })
  expect((await request(["["])).status).toBe(400)
})

test("settings API rejects reads and streams without creating an uninitialized library", async () => {
  const { path, openFile } = await setup(false)
  const archiveDir = join(path, "not-created")
  const app = new Hono()
  app.use(
    "*",
    requireInitializedLibrary(() => archiveDir),
  )
  app.route(
    "/",
    createSettingsRouter(() => archiveDir, openFile),
  )
  for (const endpoint of ["/", "/events"]) {
    const response = await app.request(endpoint)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      code: "LIBRARY_NOT_INITIALIZED",
      setupUrl: "/init",
    })
  }
  expect(
    (await app.request("/", { method: "PUT", body: JSON.stringify(DEFAULT_SETTINGS) })).status,
  ).toBe(409)
  expect((await app.request("/open", { method: "POST" })).status).toBe(409)
  expect(openFile).not.toHaveBeenCalled()
  await expect(stat(archiveDir)).rejects.toMatchObject({ code: "ENOENT" })
})

test("settings watcher recovers when the library is created or replaced", async () => {
  const { path } = await setup(false)
  const archiveDir = join(path, "library")
  const change = vi.fn()
  const stop = watchSettings(archiveDir, change)
  try {
    await mkdir(archiveDir)
    await writeFile(join(archiveDir, "settings.json"), '{"theme":"light"}')
    await vi.waitFor(() => expect(change).toHaveBeenCalled(), { timeout: 3000 })
    const before = change.mock.calls.length
    await rename(archiveDir, join(path, "old-library"))
    await mkdir(archiveDir)
    await writeFile(join(archiveDir, "settings.json"), '{"theme":"dark"}')
    await vi.waitFor(() => expect(change.mock.calls.length).toBeGreaterThan(before), {
      timeout: 3000,
    })
    expect((await loadSettings(archiveDir)).theme).toBe("dark")
  } finally {
    stop()
  }
})

test("legacy default pruning upgrades without disk writes, while custom and versioned rules remain unchanged", async () => {
  const { path } = await setup(false)
  const legacy = {
    "*": [".cookie-banner", "#onetrust-banner-sdk", ".modal-backdrop", ".feedback-modal"],
    "arxiv.org": [".ds-funder-logo", "footer.arxiv-footer", ".modal-header", ".modal-footer"],
  }
  const file = join(path, "settings.json")
  const original = JSON.stringify({ theme: "dark", pruneSelectors: legacy })
  await writeFile(file, original)
  const snapshot = await readSettingsSnapshot(path)
  expect(snapshot.settings.pruneSelectors).toEqual(DEFAULT_SETTINGS.pruneSelectors)
  expect(snapshot.settings.settingsVersion).toBe(1)
  expect(await readFile(file, "utf8")).toBe(original)
  await saveSettings(path, { ...snapshot.settings, pruneSelectors: legacy }, snapshot.revision)
  expect((await loadSettings(path)).pruneSelectors).toEqual(legacy)
  await writeFile(file, JSON.stringify({ pruneSelectors: {} }))
  expect((await loadSettings(path)).pruneSelectors).toEqual({})
  await writeFile(file, JSON.stringify({ pruneSelectors: { "ArXiv.org": [".custom"] } }))
  expect((await loadSettings(path)).pruneSelectors).toEqual({ "arxiv.org": [".custom"] })
})

test("setup redirects uninitialized settings pages and preserves invalid editor contents on theme changes", async () => {
  const { createApp } = await import("../../src/daemon/server.ts")
  const { initializeLibrary, isLibraryInitialized } = await import("../../src/daemon/init.ts")
  const { path } = await setup(false)
  const app = createApp({ archiveDir: path })
  const response = await app.request("/settings")
  expect(response.status).toBe(302)
  expect(response.headers.get("Location")).toBe("/init")
  expect(await isLibraryInitialized(path)).toBe(false)
  await initializeLibrary(path, { seedSample: false, saveGlobalPointer: false })
  const settingsHtml = await (await app.request("/settings")).text()
  expect(settingsHtml).toContain('<style id="settings-styles">')
  expect(settingsHtml).toContain('<div class="heading">')
  expect(settingsHtml).toContain("Settings</h1>")
  expect(settingsHtml).not.toContain("Loading")
  const libraryHtml = await (await app.request("/")).text()
  expect(libraryHtml).toContain('<style id="library-styles">')
  expect(libraryHtml).toContain('<div class="heading">')
  expect(libraryHtml).toContain("Library</h1>")
  expect(libraryHtml).not.toContain("Loading")
  const broken = "{ unfinished editor draft"
  await writeFile(join(path, "settings.json"), broken)
  const themeResponse = await app.request("/api/init/theme", {
    method: "POST",
    body: JSON.stringify({ theme: "dark" }),
  })
  expect(themeResponse.status).toBe(409)
  expect(await readFile(join(path, "settings.json"), "utf8")).toBe(broken)
  await initializeLibrary(path, { theme: "light", seedSample: false, saveGlobalPointer: false })
  expect(await readFile(join(path, "settings.json"), "utf8")).toBe(broken)
})

test("settings API manages pruning rules, locks default rules, derives active selectors, and validates custom rules", async () => {
  const { app } = await setup()
  const initial = (await (await app.request("/")).json()) as SettingsSnapshot

  // 1. Initial snapshot has both default rules enabled
  expect(initial.settings.pruneRules).toHaveLength(DEFAULT_SETTINGS.pruneRules.length)
  expect(initial.settings.pruneRules[0]).toMatchObject({
    name: "Global",
    host: "*",
    enabled: true,
    isDefault: true,
  })
  expect(initial.settings.pruneRules[1]).toMatchObject({
    name: "arXiv",
    host: "arxiv.org",
    enabled: true,
    isDefault: true,
  })
  expect(initial.settings.pruneSelectors["*"]).toBeDefined()
  expect(initial.settings.pruneSelectors["arxiv.org"]).toBeDefined()
  expect(initial.settings.pruneSelectors["nature.com"]).toBeDefined()
  expect(initial.settings.pruneSelectors["sciencedirect.com"]).toBeDefined()
  expect(initial.settings.pruneSelectors["biorxiv.org"]).toBeDefined()
  expect(initial.settings.pruneSelectors["medrxiv.org"]).toEqual(
    initial.settings.pruneSelectors["biorxiv.org"],
  )
  expect(initial.settings.pruneSelectors["pnas.org"]).toBeDefined()
  expect(initial.settings.pruneSelectors["jneurosci.org"]).toBeDefined()
  expect(initial.settings.pruneSelectors["journals.plos.org"]).toBeDefined()
  expect(initial.settings.pruneSelectors["cell.com"]).toBeDefined()
  expect(initial.settings.pruneSelectors["onlinelibrary.wiley.com"]).toBeDefined()
  expect(initial.settings.pruneSelectors["science.org"]).toBeDefined()
  expect(initial.settings.pruneSelectors["link.springer.com"]).toBeDefined()

  // 2. Disabling Global removes '*' from pruneSelectors
  const disabledGlobal = structuredClone(initial.settings)
  disabledGlobal.pruneRules[0].enabled = false
  const savedDisabled = await app.request("/", {
    method: "PUT",
    headers: { "If-Match": initial.revision, "Content-Type": "application/json" },
    body: JSON.stringify(disabledGlobal),
  })
  expect(savedDisabled.status).toBe(200)
  const disabledData = (await savedDisabled.json()) as SettingsSnapshot
  expect(disabledData.settings.pruneRules[0].enabled).toBe(false)
  expect(disabledData.settings.pruneSelectors["*"]).toBeUndefined()
  expect(disabledData.settings.pruneSelectors["arxiv.org"]).toBeDefined()

  // 3. Default rules are locked: host, name, selectors, and isDefault cannot be changed
  const tamperDefaults = structuredClone(disabledData.settings)
  tamperDefaults.pruneRules[0] = {
    name: "Global",
    host: "tampered.com",
    selectors: [".tampered"],
    enabled: true,
    isDefault: true,
  }
  const savedTamper = await app.request("/", {
    method: "PUT",
    headers: { "If-Match": disabledData.revision, "Content-Type": "application/json" },
    body: JSON.stringify(tamperDefaults),
  })
  expect(savedTamper.status).toBe(200)
  const tamperData = (await savedTamper.json()) as SettingsSnapshot
  expect(tamperData.settings.pruneRules[0]).toMatchObject({
    name: "Global",
    host: "*",
    enabled: true,
    isDefault: true,
  })
  expect(tamperData.settings.pruneSelectors["*"]).toBeDefined()
  expect(tamperData.settings.pruneSelectors["tampered.com"]).toBeUndefined()

  // 4. Custom rules can be added, combined per host, toggled, and removed
  const withCustom = structuredClone(tamperData.settings)
  withCustom.pruneRules.push(
    {
      name: "Global",
      host: "*",
      selectors: [".my-global-ad"],
      enabled: true,
    },
    {
      name: "Example Blog",
      host: " Example.ORG, example.com ",
      selectors: [".sidebar", "#comments"],
      enabled: true,
    },
    {
      name: "Disabled Rule",
      host: "example.org",
      selectors: [".ignored"],
      enabled: false,
    },
  )
  const savedCustom = await app.request("/", {
    method: "PUT",
    headers: { "If-Match": tamperData.revision, "Content-Type": "application/json" },
    body: JSON.stringify(withCustom),
  })
  expect(savedCustom.status).toBe(200)
  const customData = (await savedCustom.json()) as SettingsSnapshot
  expect(customData.settings.pruneRules).toHaveLength(DEFAULT_SETTINGS.pruneRules.length + 3)
  const globalRules = customData.settings.pruneRules.filter((rule) => rule.name === "Global")
  expect(globalRules).toHaveLength(2)
  expect(globalRules[0].isDefault).toBe(true)
  expect(globalRules[1].isDefault).toBeUndefined()
  // '*' combines default selectors + custom selectors
  expect(customData.settings.pruneSelectors["*"]).toContain(".my-global-ad")
  // 'example.org' contains enabled selectors, excludes disabled rule selectors
  expect(customData.settings.pruneSelectors["example.org"]).toEqual([".sidebar", "#comments"])
  expect(customData.settings.pruneSelectors["example.com"]).toEqual([".sidebar", "#comments"])
  expect(customData.settings.pruneRules.at(-2)?.host).toBe("example.org, example.com")

  // 5. CSS selector syntax is validated on all rules, even disabled ones
  const invalidCssRule = structuredClone(customData.settings)
  invalidCssRule.pruneRules.push({
    name: "Broken Selector",
    host: "test.org",
    selectors: ["div["],
    enabled: false,
  })
  const savedInvalidCss = await app.request("/", {
    method: "PUT",
    headers: { "If-Match": customData.revision, "Content-Type": "application/json" },
    body: JSON.stringify(invalidCssRule),
  })
  expect(savedInvalidCss.status).toBe(400)
  const invalidBody = (await savedInvalidCss.json()) as { error?: string }
  expect(invalidBody.error).toContain("Invalid CSS selector")
})

test("settings API loads the new built-in publisher rules from an older settings file", async () => {
  const { app, path } = await setup()
  const settings = structuredClone(DEFAULT_SETTINGS)
  const oldHosts = new Set(["*", "arxiv.org", "jneurosci.org"])
  settings.pruneRules = settings.pruneRules.filter((rule) => oldHosts.has(rule.host))
  const jneuro = settings.pruneRules.find((rule) => rule.host === "jneurosci.org")!
  jneuro.selectors.push("ul.kwd-group")
  jneuro.styleEnabled = false
  settings.pruneSelectors = derivePruneSelectors(settings.pruneRules)
  await writeFile(join(path, "settings.json"), JSON.stringify(settings))

  const response = await app.request("/")
  expect(response.status).toBe(200)
  const { settings: upgraded } = (await response.json()) as SettingsSnapshot
  expect(upgraded.pruneSelectors["journals.aps.org"]).toContain(
    "#article-body > .title-wrapper > .right",
  )
  expect(upgraded.pruneSelectors["tandfonline.com"]).toContain(".widget.gql-content-navigation")
  expect(upgraded.pruneSelectors["jneurosci.org"]).not.toContain("ul.kwd-group")
  expect(upgraded.pruneRules.find((rule) => rule.host === "jneurosci.org")?.styleEnabled).toBe(
    false,
  )
})

test("settings API persists style-only site rules and validates override CSS", async () => {
  const { app } = await setup()
  const initial = (await (await app.request("/")).json()) as SettingsSnapshot
  expect(initial.settings.styleOverrideMode).toBe("site-rules")
  const next = structuredClone(initial.settings)
  next.styleOverrideMode = "automatic-fallback"
  next.pruneRules.find((rule) => rule.host === "nature.com")!.styleEnabled = false
  next.pruneRules.push({
    name: "Example layout",
    host: "example.org",
    selectors: [],
    enabled: true,
    styleCss: "main { margin: auto }",
  })
  const put = (settings: unknown, revision: string) =>
    app.request("/", {
      method: "PUT",
      headers: { "If-Match": revision, "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    })
  expect((await put(next, initial.revision)).status).toBe(200)
  const saved = (await (await app.request("/")).json()) as SettingsSnapshot
  expect(saved.settings.styleOverrideMode).toBe("automatic-fallback")
  expect(saved.settings.pruneRules.find((rule) => rule.host === "nature.com")).toMatchObject({
    enabled: true,
    styleEnabled: false,
  })
  expect(saved.settings.pruneRules.at(-1)).toMatchObject({
    styleCss: "main { margin: auto }",
    styleEnabled: true,
  })
  expect(saved.settings.pruneSelectors["example.org"]).toBeUndefined()

  const invalid = structuredClone(saved.settings)
  invalid.pruneRules.at(-1)!.styleCss = "main[ { margin: auto }"
  const response = await put(invalid, saved.revision)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({
    error: "Invalid style override CSS for example.org.",
  })
})
