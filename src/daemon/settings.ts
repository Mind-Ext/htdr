import { readFile } from "node:fs/promises"
import { isValidThemeMode, type ThemeMode } from "../ui/tokens.ts"
import { getSettingsJsonPath } from "./config.ts"
import { isNotFound } from "./fs_util.ts"
import { writeTextFileAtomic } from "./storage.ts"

export interface HtdrSettings {
  theme?: ThemeMode
  scriptWhitelist?: string[]
  pruneSelectors?: Record<string, string[]>
  [key: string]: unknown
}

export const DEFAULT_SETTINGS: HtdrSettings = {
  theme: "system",
  scriptWhitelist: ["^https?://([^/]+\\.)?arxiv\\.org/.*\\.js"],
  pruneSelectors: {
    "*": [".cookie-banner", "#onetrust-banner-sdk", ".modal-backdrop", ".feedback-modal"],
    "arxiv.org": [".ds-funder-logo", "footer.arxiv-footer", ".modal-header", ".modal-footer"],
  },
}

/**
 * Loads settings from ~/htdr-library/settings.json.
 * If file does not exist, returns safe defaults.
 * If file is corrupted, warns and falls back to safe defaults without overwriting disk.
 */
export async function loadSettings(archiveDir: string): Promise<HtdrSettings> {
  const filePath = getSettingsJsonPath(archiveDir)
  try {
    const text = await readFile(filePath, "utf8")
    const parsed = JSON.parse(text) as Record<string, unknown>
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS }
    }
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      theme: isValidThemeMode(parsed.theme) ? parsed.theme : DEFAULT_SETTINGS.theme,
      scriptWhitelist: Array.isArray(parsed.scriptWhitelist)
        ? (parsed.scriptWhitelist as string[])
        : DEFAULT_SETTINGS.scriptWhitelist,
      pruneSelectors:
        typeof parsed.pruneSelectors === "object" && parsed.pruneSelectors !== null
          ? (parsed.pruneSelectors as Record<string, string[]>)
          : DEFAULT_SETTINGS.pruneSelectors,
    }
  } catch (err) {
    if (isNotFound(err)) {
      return { ...DEFAULT_SETTINGS }
    }
    console.warn(`[htdr] Warning: Could not parse settings.json, using safe defaults:`, err)
    return { ...DEFAULT_SETTINGS }
  }
}

/**
 * Atomically saves settings to settings.json.
 */
export async function saveSettings(archiveDir: string, settings: HtdrSettings): Promise<void> {
  const filePath = getSettingsJsonPath(archiveDir)
  const jsonText = JSON.stringify(settings, null, 2) + "\n"
  await writeTextFileAtomic(filePath, jsonText)
}

/**
 * Checks if a script URL matches any pattern in the script whitelist.
 */
export function isScriptWhitelisted(srcUrl: string, whitelist?: string[]): boolean {
  if (!srcUrl || !whitelist || whitelist.length === 0) {
    return false
  }

  for (const pattern of whitelist) {
    try {
      const re = new RegExp(pattern, "i")
      if (re.test(srcUrl)) {
        return true
      }
    } catch {
      // If invalid regex pattern, treat as literal substring match
      if (srcUrl.toLowerCase().includes(pattern.toLowerCase())) {
        return true
      }
    }
  }

  return false
}
