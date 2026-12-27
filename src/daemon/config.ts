import { readFileSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Release version constant (single source of truth in src/shared/version.ts)
 */
export { DAEMON_VERSION, DAEMON_VERSION as VERSION } from "../shared/version.ts"

export { DEFAULT_PORT, PORT_SCAN_RANGE, DEFAULT_HOST, DEFAULT_DAEMON_URL } from "../shared/ports.ts"

/**
 * Standard archive layout constants
 */
export const SHARED_ASSETS_DIR_NAME = "shared_assets"
export const DOCUMENTS_DIR_NAME = "documents"
export const ASSETS_JSON_FILE = "assets.json"
export const SETTINGS_JSON_FILE = "settings.json"
export const AGENTS_MD_FILE = "AGENTS.md"
export const HTDR_DATA_JS_FILE = "htdr-data.js"
export const INDEX_HTML_FILE = "index.html"
export const HTDR_READER_BUNDLE_NAME = "htdr-reader.js"
export const HTDR_CONNECTOR_USERSCRIPT_NAME = "htdr-connector.user.js"
export const WELCOME_DOC_ID = "htdr_welcome"
export const USER_CONFIG_FILE = "config.json"

/**
 * Common MIME type extensions mapping
 */
export const MIME_EXTENSION_MAP: Record<string, string> = {
  "text/html": ".html",
  "text/css": ".css",
  "text/javascript": ".js",
  "application/javascript": ".js",
  "application/x-javascript": ".js",
  "application/json": ".json",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "font/ttf": ".ttf",
  "font/otf": ".otf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/ogg": ".ogv",
  "video/quicktime": ".mov",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/flac": ".flac",
  "audio/aac": ".aac",
}

/**
 * Expands a leading `~` or `~/...` in a user-provided path string to the user's home directory.
 */
export function expandTilde(inputPath: string): string {
  const trimmed = inputPath.trim()
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    const home = process.env.HOME ?? process.env.USERPROFILE
    if (home) {
      return trimmed === "~" ? home : join(home, trimmed.slice(2))
    }
  }
  return trimmed
}

/**
 * Resolves the user-level pointer config file (`~/.config/htdr/config.json`)
 * that stores the active `libraryDir` when customized via `/init`.
 */
export function getUserConfigPath(): string {
  const envConfigDir = process.env.HTDR_CONFIG_DIR
  if (envConfigDir && envConfigDir.trim().length > 0) {
    return join(expandTilde(envConfigDir), USER_CONFIG_FILE)
  }

  const xdgConfig = process.env.XDG_CONFIG_HOME
  if (xdgConfig && xdgConfig.trim().length > 0) {
    return join(expandTilde(xdgConfig), "htdr", USER_CONFIG_FILE)
  }

  const home = process.env.HOME ?? process.env.USERPROFILE
  if (home) {
    return join(home, ".config", "htdr", USER_CONFIG_FILE)
  }

  return join(".", ".htdr-config", USER_CONFIG_FILE)
}

/**
 * Resolves the default library directory.
 * Priority:
 * 1. HTDR_LIBRARY_DIR or HTDR_ARCHIVE_DIR env var
 * 2. Saved libraryDir in ~/.config/htdr/config.json (when HTDR_CONFIG_DIR is set or outside unit tests)
 * 3. ~/htdr-library -> ./htdr-library fallback
 */
export function getDefaultArchiveDir(): string {
  const envDir = process.env.HTDR_LIBRARY_DIR ?? process.env.HTDR_ARCHIVE_DIR
  if (envDir && envDir.trim().length > 0) {
    return expandTilde(envDir)
  }

  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test")
  const hasExplicitConfigDir = Boolean(
    process.env.HTDR_CONFIG_DIR && process.env.HTDR_CONFIG_DIR.trim().length > 0,
  )

  if (!isTestEnv || hasExplicitConfigDir) {
    try {
      const raw = readFileSync(getUserConfigPath(), "utf8")
      const parsed = JSON.parse(raw) as { libraryDir?: unknown }
      if (typeof parsed.libraryDir === "string" && parsed.libraryDir.trim().length > 0) {
        return expandTilde(parsed.libraryDir)
      }
    } catch {
      // ignore missing or unreadable user config
    }
  }

  const home = process.env.HOME ?? process.env.USERPROFILE
  if (home) {
    return join(home, "htdr-library")
  }

  return "./htdr-library"
}

export const getDefaultLibraryDir = getDefaultArchiveDir

/**
 * Resolves the dist/ directory containing static client bundles (htdr-reader.js, htdr-connector.user.js).
 * Works seamlessly both from source checkout (src/daemon/config.ts -> ../../dist)
 * and from the bundled daemon (dist/daemon.mjs -> .).
 */
export function resolveDistDir(): string {
  const currentModuleDir = dirname(fileURLToPath(import.meta.url))
  if (basename(currentModuleDir) === "dist") {
    return currentModuleDir
  }
  return join(currentModuleDir, "../../dist")
}

/**
 * Helper to get path to central shared assets directory (shared_assets)
 */
export function getSharedAssetsDir(archiveDir: string): string {
  return join(archiveDir, SHARED_ASSETS_DIR_NAME)
}

/**
 * Helper to get path to documents directory
 */
export function getDocumentsDir(archiveDir: string): string {
  return join(archiveDir, DOCUMENTS_DIR_NAME)
}

/**
 * Helper to get path to a specific document directory
 */
export function getDocumentDir(archiveDir: string, docId: string): string {
  try {
    const standard = join(archiveDir, DOCUMENTS_DIR_NAME, docId)
    if (statSync(standard).isDirectory()) return standard
  } catch {
    // ignore
  }
  return join(archiveDir, DOCUMENTS_DIR_NAME, docId)
}

/**
 * Helper to get path to shared_assets/assets.json
 */
export function getAssetsJsonPath(archiveDir: string): string {
  return join(archiveDir, SHARED_ASSETS_DIR_NAME, ASSETS_JSON_FILE)
}

/**
 * Helper to get path to settings.json
 */
export function getSettingsJsonPath(archiveDir: string): string {
  return join(archiveDir, SETTINGS_JSON_FILE)
}

/**
 * Helper to get path to AGENTS.md
 */
export function getAgentsMdPath(archiveDir: string): string {
  return join(archiveDir, AGENTS_MD_FILE)
}
