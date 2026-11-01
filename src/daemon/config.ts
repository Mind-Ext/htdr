import { statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Release version constant
 */
export const VERSION = "0.1.0"

/**
 * Default networking constants
 */
export const DEFAULT_PORT = 23742
export const DEFAULT_HOST = "127.0.0.1"

/**
 * Standard archive layout constants
 */
export const SHARED_ASSETS_DIR_NAME = ".shared_assets"
export const DOCUMENTS_DIR_NAME = "documents"
export const ASSETS_JSON_FILE = "assets.json"
export const SETTINGS_JSON_FILE = "settings.json"
export const HTDR_DATA_JS_FILE = "htdr-data.js"
export const INDEX_HTML_FILE = "index.html"
export const HTDR_READER_BUNDLE_NAME = "htdr-reader.js"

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
}

/**
 * Resolves the default archive directory.
 * Priority: HTDR_ARCHIVE_DIR env var -> ~/htdr-library -> ./htdr-library fallback
 */
export function getDefaultArchiveDir(): string {
  const envDir = process.env.HTDR_ARCHIVE_DIR
  if (envDir && envDir.trim().length > 0) {
    return envDir.trim()
  }

  const home = process.env.HOME ?? process.env.USERPROFILE
  if (home) {
    return join(home, "htdr-library")
  }

  return "./htdr-library"
}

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
 * Helper to get path to central shared assets directory (.shared_assets)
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
 * Helper to get path to assets.json
 */
export function getAssetsJsonPath(archiveDir: string): string {
  return join(archiveDir, ASSETS_JSON_FILE)
}

/**
 * Helper to get path to settings.json
 */
export function getSettingsJsonPath(archiveDir: string): string {
  return join(archiveDir, SETTINGS_JSON_FILE)
}
