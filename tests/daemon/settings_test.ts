import { assertEquals } from "@std/assert"
import { join } from "@std/path"
import {
  DEFAULT_SETTINGS,
  isScriptWhitelisted,
  loadSettings,
  saveSettings,
} from "../../src/daemon/settings.ts"

Deno.test("settings - loadSettings returns default settings when file does not exist", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const settings = await loadSettings(tmpDir)
    assertEquals(settings.scriptWhitelist, DEFAULT_SETTINGS.scriptWhitelist)
    assertEquals(settings.pruneSelectors, DEFAULT_SETTINGS.pruneSelectors)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("settings - saveSettings persists and loadSettings merges with defaults", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    await saveSettings(tmpDir, {
      scriptWhitelist: ["my-custom-script\\.js"],
      customOption: 42,
    })

    const loaded = await loadSettings(tmpDir)
    assertEquals(loaded.scriptWhitelist, ["my-custom-script\\.js"])
    assertEquals(loaded.customOption, 42)
    // pruneSelectors falls back to default
    assertEquals(loaded.pruneSelectors, DEFAULT_SETTINGS.pruneSelectors)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("settings - loadSettings handles corrupted JSON safely without crashing", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const settingsPath = join(tmpDir, "settings.json")
    await Deno.writeTextFile(settingsPath, "{ invalid json ...")

    const loaded = await loadSettings(tmpDir)
    assertEquals(loaded.scriptWhitelist, DEFAULT_SETTINGS.scriptWhitelist)
    // The corrupted file is preserved untouched
    const fileContent = await Deno.readTextFile(settingsPath)
    assertEquals(fileContent, "{ invalid json ...")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("settings - isScriptWhitelisted correctly matches regex and default arxiv rules", () => {
  // Matches arXiv *.js scripts (including subdomains and parameters)
  assertEquals(
    isScriptWhitelisted(
      "https://arxiv.org/static/browse/0.3.4/js/accordion.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
    true,
  )
  assertEquals(
    isScriptWhitelisted(
      "https://static.arxiv.org/js/header.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
    true,
  )
  assertEquals(
    isScriptWhitelisted(
      "https://arxiv.org/browse/0.3.4/js/custom_widget.js?v=2",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
    true,
  )

  // Disallows unknown third-party tracking scripts
  assertEquals(
    isScriptWhitelisted(
      "https://www.google-analytics.com/analytics.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
    false,
  )
  assertEquals(
    isScriptWhitelisted(
      "https://connect.facebook.net/en_US/fbevents.js",
      DEFAULT_SETTINGS.scriptWhitelist,
    ),
    false,
  )

  // Custom whitelist
  const customWhitelist = ["^https?:\\/\\/cdn\\.jsdelivr\\.net\\/npm\\/katex"]
  assertEquals(
    isScriptWhitelisted(
      "https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.js",
      customWhitelist,
    ),
    true,
  )
  assertEquals(
    isScriptWhitelisted("https://cdn.jsdelivr.net/npm/other/other.js", customWhitelist),
    false,
  )
})
