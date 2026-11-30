import { readdir, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import {
  ASSETS_JSON_FILE,
  DOCUMENTS_DIR_NAME,
  getAssetsJsonPath,
  getDocumentsDir,
  getSharedAssetsDir,
  HTDR_READER_BUNDLE_NAME,
  SETTINGS_JSON_FILE,
  SHARED_ASSETS_DIR_NAME,
} from "./config.ts"
import { isNotFound } from "./fs_util.ts"
import { readAssetsJson } from "./cas.ts"
import { writeTextFileAtomic } from "./storage.ts"

export class LibraryValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LibraryValidationError"
  }
}

export interface StorageStats {
  archiveDir: string
  documentsCount: number
  documentsSizeBytes: number
  totalSharedAssetsCount: number
  totalSharedAssetsBytes: number
  unreferencedCount: number
  unreferencedBytes: number
  unreferencedFiles: string[]
  totalBytes: number
  sharedAssetsBytes: number
  privateAssetsBytes: number
  privateAssetsCount: number
  htmlPapersBytes: number
  metadataAnnotationsBytes: number
  metadataAnnotationsCount: number
  libraryMetadataBytes: number
}

export interface CollectStorageStatsOptions {
  includeDocSizes?: boolean
  gracePeriodMs?: number
}

export interface PruneSharedAssetsOptions {
  dryRun?: boolean
  gracePeriodMs?: number
}

export interface PruneResult {
  archiveDir: string
  dryRun: boolean
  prunedCount: number
  reclaimedBytes: number
  prunedFiles: string[]
  failedFiles: string[]
  totalSharedAssetsCount: number
  totalSharedAssetsBytes: number
  remainingCount: number
  remainingBytes: number
  cleanedAssetsJsonEntries: number
}

/**
 * Checks whether an asset filename in shared_assets/ is protected from pruning.
 * System bundles (e.g. htdr-reader.js), assets.json, and hidden/dotfiles (.gitkeep, etc.) must never be deleted.
 */
export function isProtectedSharedAsset(filename: string): boolean {
  if (filename.startsWith(".")) {
    return true
  }
  if (filename === HTDR_READER_BUNDLE_NAME || filename === ASSETS_JSON_FILE) {
    return true
  }
  return false
}

/**
 * Validates whether the given directory is an existing, valid htdr library.
 * Throws a LibraryValidationError if not found or if library markers are missing.
 */
export async function validateLibraryDir(archiveDir: string): Promise<void> {
  try {
    const s = await stat(archiveDir)
    if (!s.isDirectory()) {
      throw new LibraryValidationError(`Archive directory is not a directory: ${archiveDir}`)
    }
  } catch (err) {
    if (err instanceof LibraryValidationError) {
      throw err
    }
    if (isNotFound(err)) {
      throw new LibraryValidationError(`Archive directory does not exist: ${archiveDir}`)
    }
    throw err
  }

  // Signature check: must contain at least one characteristic library element
  const checkPaths = [
    join(archiveDir, DOCUMENTS_DIR_NAME),
    join(archiveDir, SHARED_ASSETS_DIR_NAME),
    join(archiveDir, SETTINGS_JSON_FILE),
    getAssetsJsonPath(archiveDir),
  ]

  let foundSignature = false
  for (const p of checkPaths) {
    try {
      await stat(p)
      foundSignature = true
      break
    } catch {
      // try next
    }
  }

  if (!foundSignature) {
    throw new LibraryValidationError(
      `Directory '${archiveDir}' does not appear to be an htdr library (missing library markers: documents/ or shared_assets/).`,
    )
  }
}

/**
 * Recursively computes the total size in bytes of all files inside a directory.
 */
export async function getDirSizeBytes(dirPath: string): Promise<number> {
  return (await getDirFileStats(dirPath)).bytes
}

async function getDirFileStats(dirPath: string): Promise<{ bytes: number; count: number }> {
  let total = 0
  let count = 0
  try {
    const entries = await readdir(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name)
      if (entry.isFile()) {
        try {
          const s = await stat(fullPath)
          total += s.size
          count++
        } catch {
          // ignore
        }
      } else if (entry.isDirectory()) {
        const nested = await getDirFileStats(fullPath)
        total += nested.bytes
        count += nested.count
      }
    }
  } catch {
    // ignore
  }
  return { bytes: total, count }
}

/**
 * Collects storage statistics and identifies unreferenced shared asset blobs via active document scan.
 */
export async function collectStorageStats(
  archiveDir: string,
  options?: CollectStorageStatsOptions,
): Promise<StorageStats> {
  await validateLibraryDir(archiveDir)

  const documentsDir = getDocumentsDir(archiveDir)
  const sharedAssetsDir = getSharedAssetsDir(archiveDir)

  const referencedSet = new Set<string>()
  let documentsCount = 0
  let documentsSizeBytes = 0
  let privateAssetsBytes = 0
  let privateAssetsCount = 0
  let htmlPapersBytes = 0
  let metadataAnnotationsBytes = 0
  let metadataAnnotationsCount = 0

  async function addPrivateDirectory(dirPath: string) {
    const files = await getDirFileStats(dirPath)
    privateAssetsBytes += files.bytes
    privateAssetsCount += files.count
  }

  // 1. Scan documents/ to find active shared assets and calculate breakdown
  try {
    const docEntries = await readdir(documentsDir, { withFileTypes: true })
    for (const docEntry of docEntries) {
      if (docEntry.isDirectory()) {
        const isStagingOrTrash =
          docEntry.name.startsWith(".staging_") || docEntry.name.startsWith(".trash_")

        const docDir = join(documentsDir, docEntry.name)

        if (!isStagingOrTrash) {
          documentsCount++
          if (options?.includeDocSizes) {
            documentsSizeBytes += await getDirSizeBytes(docDir)
          }

          try {
            const innerEntries = await readdir(docDir, { withFileTypes: true })
            for (const entry of innerEntries) {
              const fullPath = join(docDir, entry.name)
              if (entry.name === "shared_assets") {
                try {
                  const sharedInDoc = await readdir(fullPath, { withFileTypes: true })
                  for (const item of sharedInDoc) {
                    if (item.isFile()) {
                      referencedSet.add(item.name)
                    }
                  }
                } catch {
                  // ignore
                }
              } else if (entry.name === "assets") {
                await addPrivateDirectory(fullPath)
              } else if (entry.name === "htdr-data.js") {
                try {
                  const s = await stat(fullPath)
                  if (s.isFile()) {
                    metadataAnnotationsBytes += s.size
                    metadataAnnotationsCount++
                  }
                } catch {
                  // ignore
                }
              } else if (
                entry.isFile() &&
                (entry.name.endsWith(".html") || entry.name.endsWith(".htm"))
              ) {
                try {
                  const s = await stat(fullPath)
                  htmlPapersBytes += s.size
                } catch {
                  // ignore
                }
              } else {
                if (entry.isDirectory()) {
                  await addPrivateDirectory(fullPath)
                } else if (entry.isFile()) {
                  try {
                    const s = await stat(fullPath)
                    privateAssetsBytes += s.size
                    privateAssetsCount++
                  } catch {
                    // ignore
                  }
                }
              }
            }
          } catch {
            // ignore
          }
        } else {
          // Shared assets in in-flight staging/trash count as referenced
          const docSharedDir = join(docDir, "shared_assets")
          try {
            const sharedInDoc = await readdir(docSharedDir, { withFileTypes: true })
            for (const item of sharedInDoc) {
              if (item.isFile()) {
                referencedSet.add(item.name)
              }
            }
          } catch {
            // Doc might not have any shared assets
          }
        }
      }
    }
  } catch (err) {
    if (!isNotFound(err)) {
      throw err
    }
  }

  // 2. Keep library-level metadata in the total, separate from paper metadata.
  let libraryMetadataBytes = 0
  const rootMetaFiles = [
    getAssetsJsonPath(archiveDir),
    join(archiveDir, SETTINGS_JSON_FILE),
    join(archiveDir, "AGENTS.md"),
  ]
  for (const p of rootMetaFiles) {
    try {
      const s = await stat(p)
      if (s.isFile()) {
        libraryMetadataBytes += s.size
      }
    } catch {
      // ignore
    }
  }

  // 3. Inspect shared_assets/ to detect unreferenced blobs
  let totalSharedAssetsCount = 0
  let totalSharedAssetsBytes = 0
  let unreferencedCount = 0
  let unreferencedBytes = 0
  const unreferencedFiles: string[] = []

  const now = Date.now()
  const gracePeriod = options?.gracePeriodMs ?? 60_000

  try {
    const sharedEntries = await readdir(sharedAssetsDir, { withFileTypes: true })
    for (const entry of sharedEntries) {
      if (entry.isFile() && entry.name !== ASSETS_JSON_FILE) {
        const filePath = join(sharedAssetsDir, entry.name)
        let fileSize = 0
        let mtimeMs = 0
        try {
          const s = await stat(filePath)
          fileSize = s.size
          mtimeMs = s.mtimeMs
        } catch {
          // ignore
        }

        totalSharedAssetsCount++
        totalSharedAssetsBytes += fileSize

        if (isProtectedSharedAsset(entry.name)) {
          continue
        }

        // Grace period protection: skip freshly written blobs to prevent ingest race conditions
        if (gracePeriod > 0 && now - mtimeMs < gracePeriod) {
          continue
        }

        if (!referencedSet.has(entry.name)) {
          unreferencedCount++
          unreferencedBytes += fileSize
          unreferencedFiles.push(entry.name)
        }
      }
    }
  } catch (err) {
    if (!isNotFound(err)) {
      throw err
    }
  }

  const sharedAssetsBytes = totalSharedAssetsBytes
  const totalBytes =
    sharedAssetsBytes +
    privateAssetsBytes +
    htmlPapersBytes +
    metadataAnnotationsBytes +
    libraryMetadataBytes

  return {
    archiveDir,
    documentsCount,
    documentsSizeBytes,
    totalSharedAssetsCount,
    totalSharedAssetsBytes,
    unreferencedCount,
    unreferencedBytes,
    unreferencedFiles,
    totalBytes,
    sharedAssetsBytes,
    privateAssetsBytes,
    privateAssetsCount,
    htmlPapersBytes,
    metadataAnnotationsBytes,
    metadataAnnotationsCount,
    libraryMetadataBytes,
  }
}

/**
 * Cleans up assets.json by removing URL mappings pointing to unreferenced CAS filenames.
 */
export async function pruneAssetsJson(
  archiveDir: string,
  prunedFilenames: Set<string>,
): Promise<number> {
  const existing = await readAssetsJson(archiveDir)
  let removedCount = 0
  const updated: Record<string, string> = {}

  for (const [url, filename] of Object.entries(existing)) {
    if (prunedFilenames.has(filename)) {
      removedCount++
    } else {
      updated[url] = filename
    }
  }

  if (removedCount > 0) {
    const filePath = getAssetsJsonPath(archiveDir)
    await writeTextFileAtomic(filePath, JSON.stringify(updated, null, 2) + "\n")
  }

  return removedCount
}

/**
 * Prunes unreferenced CAS assets from shared_assets/ and synchronizes assets.json.
 * Supports dryRun mode to simulate and inspect reclaimable space without modifying disk.
 */
export async function pruneSharedAssets(
  archiveDir: string,
  options?: PruneSharedAssetsOptions,
): Promise<PruneResult> {
  const dryRun = Boolean(options?.dryRun)
  const stats = await collectStorageStats(archiveDir, {
    includeDocSizes: false,
    gracePeriodMs: options?.gracePeriodMs,
  })
  const sharedAssetsDir = getSharedAssetsDir(archiveDir)

  const successfullyPruned: string[] = []
  const failedFiles: string[] = []
  let actualReclaimedBytes = 0
  let cleanedAssetsJsonEntries = 0

  if (!dryRun && stats.unreferencedFiles.length > 0) {
    for (const filename of stats.unreferencedFiles) {
      const filePath = join(sharedAssetsDir, filename)
      try {
        let size = 0
        try {
          const s = await stat(filePath)
          size = s.size
        } catch {
          // ignore
        }
        await rm(filePath, { force: true })
        successfullyPruned.push(filename)
        actualReclaimedBytes += size
      } catch (err) {
        console.warn(`[htdr] Warning: could not delete unreferenced asset ${filePath}:`, err)
        failedFiles.push(filename)
      }
    }

    const prunedSet = new Set(successfullyPruned)
    cleanedAssetsJsonEntries = await pruneAssetsJson(archiveDir, prunedSet)
  }

  const prunedFiles = dryRun ? stats.unreferencedFiles : successfullyPruned
  const reclaimedBytes = dryRun ? stats.unreferencedBytes : actualReclaimedBytes

  return {
    archiveDir,
    dryRun,
    prunedCount: prunedFiles.length,
    reclaimedBytes,
    prunedFiles,
    failedFiles,
    totalSharedAssetsCount: stats.totalSharedAssetsCount,
    totalSharedAssetsBytes: stats.totalSharedAssetsBytes,
    remainingCount: stats.totalSharedAssetsCount - (dryRun ? 0 : successfullyPruned.length),
    remainingBytes: stats.totalSharedAssetsBytes - (dryRun ? 0 : actualReclaimedBytes),
    cleanedAssetsJsonEntries,
  }
}

/**
 * Formats a byte number into a human-readable string (e.g. "2.41 MB").
 */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  const idx = Math.min(i, units.length - 1)
  const formatted = (bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 2)
  return `${formatted} ${units[idx]}`
}
