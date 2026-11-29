import { copyFile, link, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import {
  ASSETS_JSON_FILE,
  getAssetsJsonPath,
  getSharedAssetsDir,
  HTDR_READER_BUNDLE_NAME,
  MIME_EXTENSION_MAP,
  resolveDistDir,
} from "./config.ts"
import { ensureDir, isNotFound } from "./fs_util.ts"
import { computeSha256Hex } from "./normalize.ts"
import { writeTextFileAtomic } from "./storage.ts"

export const UNIFIED_SIZE_THRESHOLD_BYTES = 8192 // 8 KB rule

/**
 * Computes 16-hex character SHA-256 prefix for an asset buffer or string.
 */
export async function computeHash16(data: string | Uint8Array): Promise<string> {
  return await computeSha256Hex(data, 16)
}

/**
 * Inspects initial magic bytes of a buffer to detect common formats.
 */
export function detectMagicExtension(data: Uint8Array): string | null {
  if (data.length >= 4) {
    // PNG: \x89PNG (0x89, 0x50, 0x4e, 0x47)
    if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
      return ".png"
    }
    // GIF: GIF8 (0x47, 0x49, 0x46, 0x38)
    if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x38) {
      return ".gif"
    }
    // WOFF: wOFF (0x77, 0x4f, 0x46, 0x46)
    if (data[0] === 0x77 && data[1] === 0x4f && data[2] === 0x46 && data[3] === 0x46) {
      return ".woff"
    }
    // WOFF2: wOF2 (0x77, 0x4f, 0x46, 0x32)
    if (data[0] === 0x77 && data[1] === 0x4f && data[2] === 0x46 && data[3] === 0x32) {
      return ".woff2"
    }
    // OpenType with CFF outlines: OTTO
    if (data[0] === 0x4f && data[1] === 0x54 && data[2] === 0x54 && data[3] === 0x4f) {
      return ".otf"
    }
    // TrueType outlines: sfnt version 1.0 or the legacy Apple 'true' tag
    const isTrueType =
      (data[0] === 0x00 && data[1] === 0x01 && data[2] === 0x00 && data[3] === 0x00) ||
      (data[0] === 0x74 && data[1] === 0x72 && data[2] === 0x75 && data[3] === 0x65)
    if (isTrueType && data.length >= 12) {
      const numTables = data[4] * 256 + data[5]
      if (numTables > 0 && 12 + numTables * 16 <= data.length) {
        return ".ttf"
      }
    }
    // PDF: %PDF (0x25, 0x50, 0x44, 0x46)
    if (data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46) {
      return ".pdf"
    }
  }

  if (data.length >= 3) {
    // JPEG: \xFF\xD8\xFF
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
      return ".jpg"
    }
  }

  if (data.length >= 12) {
    // WebP: RIFF....WEBP
    if (
      data[0] === 0x52 &&
      data[1] === 0x49 &&
      data[2] === 0x46 &&
      data[3] === 0x46 &&
      data[8] === 0x57 &&
      data[9] === 0x45 &&
      data[10] === 0x42 &&
      data[11] === 0x50
    ) {
      return ".webp"
    }
  }

  // SVG text sniffing
  if (data.length >= 5) {
    const headText = new TextDecoder()
      .decode(data.slice(0, Math.min(data.length, 512)))
      .trim()
      .toLowerCase()
    if (
      headText.startsWith("<svg") ||
      (headText.startsWith("<?xml") && headText.includes("<svg"))
    ) {
      return ".svg"
    }
  }

  return null
}

/**
 * Resolves appropriate file extension based on MIME type, magic bytes, and URL/filename hint.
 */
export function resolveAssetExtension(
  contentType?: string,
  data?: Uint8Array,
  urlOrName?: string,
): string {
  if (contentType) {
    const cleanMime = contentType.split(";")[0].trim().toLowerCase()
    if (MIME_EXTENSION_MAP[cleanMime]) {
      return MIME_EXTENSION_MAP[cleanMime]
    }
    if (cleanMime.includes("css")) return ".css"
    if (cleanMime.includes("woff2")) return ".woff2"
    if (cleanMime.includes("woff")) return ".woff"
    if (cleanMime.includes("ttf")) return ".ttf"
    if (cleanMime.includes("otf")) return ".otf"
    if (cleanMime.includes("javascript")) return ".js"
    if (cleanMime.includes("svg")) return ".svg"
    if (cleanMime.includes("png")) return ".png"
    if (cleanMime.includes("jpeg") || cleanMime.includes("jpg")) return ".jpg"
    if (cleanMime.includes("webp")) return ".webp"
    if (cleanMime.includes("icon")) return ".ico"
    if (cleanMime.includes("video/mp4")) return ".mp4"
    if (cleanMime.includes("video/webm")) return ".webm"
    if (cleanMime.includes("audio/mpeg") || cleanMime.includes("audio/mp3")) return ".mp3"
    if (cleanMime.includes("audio/wav")) return ".wav"
    if (cleanMime.includes("audio/ogg")) return ".ogg"
  }

  if (data) {
    const magicExt = detectMagicExtension(data)
    if (magicExt) return magicExt
  }

  if (urlOrName) {
    try {
      const parsedPath = urlOrName.startsWith("http") ? new URL(urlOrName).pathname : urlOrName
      const match = parsedPath.match(/\.([a-zA-Z0-9]{2,5})(?:[?#]|$)/)
      if (match) {
        return `.${match[1].toLowerCase()}`
      }
    } catch {
      // ignore URL parse errors
    }
  }

  return ".bin"
}

/**
 * Asset classification heuristic governed by the Unified 8 KB Rule (PLAN_ingestion.md section 13).
 *
 * Shared Assets (shared_assets/<16-hex-hash>.<ext>):
 *   - Stylesheets: text/css (.css) - always shared
 *   - WebFonts: font/*, application/font-*, etc. - always shared
 *   - Favicons & Emblems: rel contains icon or favicon name - always shared
 *   - Small External Images & Logos (<= 8 KB)
 *
 * Document-Specific Assets (documents/<docId>/assets/):
 *   - External Images & Media (> 8 KB)
 *   - Extracted dynamic canvas snapshots & ephemeral blob: URLs
 */
export function isSharedAsset(options: {
  contentType?: string
  size: number
  urlOrName?: string
  isCanvasOrBlob?: boolean
  extension?: string
}): boolean {
  if (options.isCanvasOrBlob) {
    return false
  }

  const mime = (options.contentType ?? "").toLowerCase()
  const name = (options.urlOrName ?? "").toLowerCase()

  // 1. Stylesheets & reusable scripts: always shared
  if (
    mime.includes("text/css") ||
    name.endsWith(".css") ||
    mime.includes("javascript") ||
    mime.includes("ecmascript") ||
    /\.m?js(\?.*)?$/i.test(name)
  ) {
    return true
  }

  // 2. WebFonts: always shared
  if (
    mime.startsWith("font/") ||
    mime.includes("font") ||
    /^(\.woff2?|\.ttf|\.otf|\.eot)$/.test(options.extension ?? "") ||
    /\.(woff2?|ttf|otf|eot)(\?.*)?$/i.test(name)
  ) {
    return true
  }

  // 3. Favicons & Emblems: always shared
  if (
    mime === "image/x-icon" ||
    mime === "image/vnd.microsoft.icon" ||
    mime.includes("icon") ||
    name.includes("favicon") ||
    (/\.(ico|svg)(\?.*)?$/i.test(name) && options.size <= UNIFIED_SIZE_THRESHOLD_BYTES)
  ) {
    return true
  }

  // 4. Small External Images & Logos (<= 8 KB)
  if (
    options.size <= UNIFIED_SIZE_THRESHOLD_BYTES &&
    (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(name))
  ) {
    return true
  }

  return false
}

/**
 * Links a file from source to target. Falls back to physical copy if hardlinks fail
 * (e.g. cross-device link, FAT32/exFAT, or NTFS 1024 ceiling).
 */
export async function linkOrCopyAsset(
  sourcePath: string,
  targetPath: string,
): Promise<"link" | "copy"> {
  const targetDir = dirname(targetPath)
  await ensureDir(targetDir)

  // Remove existing target if present to prevent link collisions
  try {
    await rm(targetPath)
  } catch {
    // ignore
  }

  try {
    await link(sourcePath, targetPath)
    return "link"
  } catch {
    await copyFile(sourcePath, targetPath)
    return "copy"
  }
}

/**
 * Reads assets.json mapping (URL -> CAS filename).
 */
export async function readAssetsJson(archiveDir: string): Promise<Record<string, string>> {
  const filePath = getAssetsJsonPath(archiveDir)
  try {
    const text = await readFile(filePath, "utf8")
    return JSON.parse(text) as Record<string, string>
  } catch (error) {
    if (isNotFound(error)) {
      return {}
    }
    throw error
  }
}

/**
 * Atomically updates assets.json mapping.
 */
export async function updateAssetsJson(
  archiveDir: string,
  newEntries: Record<string, string>,
): Promise<void> {
  const current = await readAssetsJson(archiveDir)
  const merged = { ...current, ...newEntries }
  const filePath = getAssetsJsonPath(archiveDir)
  await writeTextFileAtomic(filePath, JSON.stringify(merged, null, 2) + "\n")
}

/**
 * Checks if a CAS asset with the given 16-hex hash exists in shared_assets/.
 * Returns the matching filename (e.g. "e2fc714c4e01a067.css") or null.
 */
export async function findSharedAssetByHash(
  archiveDir: string,
  hash: string,
): Promise<string | null> {
  if (!hash) return null
  const sharedDir = getSharedAssetsDir(archiveDir)
  try {
    const entries = await readdir(sharedDir, { withFileTypes: true })
    for (const entry of entries) {
      if (
        entry.isFile() &&
        entry.name !== ASSETS_JSON_FILE &&
        entry.name !== HTDR_READER_BUNDLE_NAME &&
        entry.name.startsWith(hash)
      ) {
        return entry.name
      }
    }
  } catch {
    // dir doesn't exist yet
  }
  return null
}

/**
 * Saves a shared asset buffer to shared_assets/<hash><ext>.
 * Returns the saved filename.
 */
export async function saveSharedAsset(
  archiveDir: string,
  hash: string,
  ext: string,
  data: Uint8Array,
): Promise<string> {
  const sharedDir = getSharedAssetsDir(archiveDir)
  await ensureDir(sharedDir)
  const cleanExt = ext.startsWith(".") ? ext : `.${ext}`
  const filename = `${hash}${cleanExt}`
  const filePath = join(sharedDir, filename)

  try {
    await stat(filePath)
    // Already exists
    return filename
  } catch {
    // Write new CAS asset
    await writeFile(filePath, data)
    return filename
  }
}

/**
 * Ensures named static reader bundle exists at shared_assets/htdr-reader.js.
 * When forceRefresh is true (e.g. on daemon startup), writes the latest dist/htdr-reader.js
 * in-place only if content differs, preserving hardlink inodes across documents/<docId>/shared_assets/
 * without needlessly bumping mtimes when unchanged.
 * (Documents that fell back to physical copy on cross-device/FAT filesystems are tracked by self-healing scan.)
 */
export async function ensureSharedReaderBundle(
  archiveDir: string,
  forceRefresh = false,
): Promise<string> {
  const sharedDir = getSharedAssetsDir(archiveDir)
  await ensureDir(sharedDir)
  const targetPath = join(sharedDir, HTDR_READER_BUNDLE_NAME)

  if (!forceRefresh) {
    try {
      await stat(targetPath)
      return targetPath
    } catch {
      // Proceed to write
    }
  }

  // Check if dist/htdr-reader.js exists
  const distPath = join(resolveDistDir(), HTDR_READER_BUNDLE_NAME)
  try {
    const content = await readFile(distPath)
    try {
      const existing = await readFile(targetPath)
      if (Buffer.compare(existing, content) === 0) {
        return targetPath
      }
    } catch {
      // targetPath does not exist yet
    }
    // Truncate and write in-place to preserve hardlink inode across document directories
    await writeFile(targetPath, content)
    return targetPath
  } catch {
    try {
      await stat(targetPath)
      return targetPath
    } catch {
      console.warn(
        "[htdr] Warning: dist/htdr-reader.js not found; writing fallback stub. Run 'pnpm build:reader' to build the full reader bundle.",
      )
      const fallback = `// htdr reader runtime bundle\nwindow.__HTDR_READER_ACTIVE__ = true;\n`
      await writeFile(targetPath, fallback, "utf8")
      return targetPath
    }
  }
}
