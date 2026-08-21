import { join } from "@std/path"

/**
 * Default networking constants
 */
export const DEFAULT_PORT = 23742
export const DEFAULT_HOST = "127.0.0.1"

/**
 * Standard archive layout constants
 */
export const SHARED_ASSETS_DIR_NAME = ".shared_assets"
export const PAPERS_DIR_NAME = "papers"
export const ASSETS_JSON_FILE = "assets.json"
export const PAPERS_JSON_FILE = "papers.json"
export const META_JSON_FILE = "meta.json"
export const ANNOTATIONS_JSON_FILE = "annotations.json"
export const INDEX_HTML_FILE = "index.html"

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
 * Priority: HTDR_ARCHIVE_DIR env var -> ~/archive -> ./archive fallback
 */
export function getDefaultArchiveDir(): string {
  const envDir = Deno.env.get("HTDR_ARCHIVE_DIR")
  if (envDir && envDir.trim().length > 0) {
    return envDir.trim()
  }

  const home = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE")
  if (home) {
    return join(home, "archive")
  }

  return "./archive"
}

/**
 * Helper to get path to central shared assets directory (.shared_assets)
 */
export function getSharedAssetsDir(archiveDir: string): string {
  return join(archiveDir, SHARED_ASSETS_DIR_NAME)
}

/**
 * Helper to get path to papers directory
 */
export function getPapersDir(archiveDir: string): string {
  return join(archiveDir, PAPERS_DIR_NAME)
}

/**
 * Helper to get path to a specific paper directory
 */
export function getPaperDir(archiveDir: string, paperId: string): string {
  try {
    const standard = join(archiveDir, PAPERS_DIR_NAME, paperId)
    if (Deno.statSync(standard).isDirectory) return standard
  } catch {
    // ignore
  }
  try {
    const direct = join(archiveDir, paperId)
    if (Deno.statSync(direct).isDirectory) return direct
  } catch {
    // ignore
  }
  return join(archiveDir, PAPERS_DIR_NAME, paperId)
}

/**
 * Helper to get path to assets.json
 */
export function getAssetsJsonPath(archiveDir: string): string {
  return join(archiveDir, ASSETS_JSON_FILE)
}

/**
 * Helper to get path to papers.json
 */
export function getPapersJsonPath(archiveDir: string): string {
  return join(archiveDir, PAPERS_JSON_FILE)
}
