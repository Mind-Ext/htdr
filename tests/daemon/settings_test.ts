import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import {
  DEFAULT_SETTINGS,
  isScriptWhitelisted,
  loadSettings,
  parseSettings,
  saveSettings,
} from "../../src/daemon/settings.ts"

test("settings - loadSettings returns default settings when file does not exist", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const settings = await loadSettings(tmpDir)
    expect(settings.theme).toStrictEqual("system")
    expect(settings.scriptWhitelist).toStrictEqual(DEFAULT_SETTINGS.scriptWhitelist)
    expect(settings.pruneSelectors).toStrictEqual(DEFAULT_SETTINGS.pruneSelectors)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("settings - saveSettings persists and loadSettings merges with defaults", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await saveSettings(tmpDir, {
      theme: "dark",
      scriptWhitelist: ["my-custom-script\\.js"],
      customOption: 42,
    })

    const loaded = await loadSettings(tmpDir)
    expect(loaded.theme).toStrictEqual("dark")
    expect(loaded.scriptWhitelist).toStrictEqual(["my-custom-script\\.js"])
    expect(loaded.customOption).toStrictEqual(42)
    // pruneSelectors falls back to default
    expect(loaded.pruneSelectors).toStrictEqual(DEFAULT_SETTINGS.pruneSelectors)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("settings - loadSettings handles corrupted JSON safely without crashing", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const settingsPath = join(tmpDir, "settings.json")
    await writeFile(settingsPath, "{ invalid json ...", "utf8")

    const loaded = await loadSettings(tmpDir)
    expect(loaded.scriptWhitelist).toStrictEqual(DEFAULT_SETTINGS.scriptWhitelist)
    // The corrupted file is preserved untouched
    const fileContent = await readFile(settingsPath, "utf8")
    expect(fileContent).toStrictEqual("{ invalid json ...")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("settings - isScriptWhitelisted correctly matches regex and default arxiv rules", () => {
  // Matches arXiv *.js scripts (including subdomains and parameters)
  expect(
    isScriptWhitelisted(
      "https://arxiv.org/static/browse/0.3.4/js/accordion.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
  ).toStrictEqual(true)
  expect(
    isScriptWhitelisted("https://static.arxiv.org/js/header.js", DEFAULT_SETTINGS.scriptWhitelist),
  ).toStrictEqual(true)
  expect(
    isScriptWhitelisted(
      "https://arxiv.org/browse/0.3.4/js/custom_widget.js?v=2",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
  ).toStrictEqual(true)

  // Disallows unknown third-party tracking scripts
  expect(
    isScriptWhitelisted(
      "https://www.google-analytics.com/analytics.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
  ).toStrictEqual(false)
  expect(
    isScriptWhitelisted(
      "https://connect.facebook.net/en_US/fbevents.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
  ).toStrictEqual(false)

  // Custom whitelist
  const customWhitelist = ["^https?:\\/\\/cdn\\.jsdelivr\\.net\\/npm\\/katex"]
  expect(
    isScriptWhitelisted(
      "https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.js",
      customWhitelist,
    ),
  ).toStrictEqual(true)
  expect(
    isScriptWhitelisted("https://cdn.jsdelivr.net/npm/other/other.js", customWhitelist),
  ).toStrictEqual(false)
})

test("settings - parseSettings validates maxVideoSizeMb and maxAudioSizeMb", async () => {
  const { parseSettings } = await import("../../src/shared/settings.ts")
  const valid = parseSettings({ maxVideoSizeMb: 50, maxAudioSizeMb: 20 })
  expect(valid.maxVideoSizeMb).toStrictEqual(50)
  expect(valid.maxAudioSizeMb).toStrictEqual(20)

  expect(() => parseSettings({ maxVideoSizeMb: -1 })).toThrow(/Video size limit/)
  expect(() => parseSettings({ maxAudioSizeMb: 2048 })).toThrow(/Audio size limit/)
})

test("settings - uses reader control defaults and preserves configured shortcuts", () => {
  expect(DEFAULT_SETTINGS.shortcuts).toMatchObject({
    toggleAnnotationSidebar: "a",
    toggleOutlineSidebar: "s",
    toggleStyleOverride: "d",
  })
  const custom = {
    ...DEFAULT_SETTINGS.shortcuts,
    toggleOutlineSidebar: "q",
    toggleStyleOverride: "f",
  }
  expect(parseSettings({ shortcuts: custom }).shortcuts).toEqual(custom)
})
