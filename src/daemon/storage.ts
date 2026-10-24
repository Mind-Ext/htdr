import { readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { ensureDir, isNotFound } from "./fs_util.ts"
import {
  HTDR_DATA_HEADER,
  type HtdrData,
  type HtdrMetadata,
  type W3CAnnotation,
} from "../shared/types.ts"

export type { HtdrData, HtdrMetadata, W3CAnnotation }
export { HTDR_DATA_HEADER }

/**
 * Parses htdr-data.js content.
 * Expected format:
 * window.__HTDR_DATA__ =
 * {
 *   "metadata": { ... },
 *   "annotations": [ ... ]
 * }
 */
export function parseHtdrData(content: string): HtdrData {
  let trimmed = content.trim()
  if (trimmed.startsWith(HTDR_DATA_HEADER)) {
    trimmed = trimmed.slice(HTDR_DATA_HEADER.length).trim()
  }
  trimmed = trimmed.replace(/;\s*$/, "").trim()
  return JSON.parse(trimmed) as HtdrData
}

/**
 * Serializes HtdrData into htdr-data.js format.
 * First line is `window.__HTDR_DATA__ =` so `tail -n +2` gives valid JSON.
 */
export function serializeHtdrData(data: HtdrData): string {
  return `${HTDR_DATA_HEADER}\n${JSON.stringify(data, null, 2)}\n`
}

/**
 * Reads and parses htdr-data.js. Returns defaultData if file does not exist.
 */
export async function readHtdrDataFile(
  filePath: string,
  defaultData?: HtdrData,
): Promise<HtdrData> {
  try {
    const text = await readFile(filePath, "utf8")
    return parseHtdrData(text)
  } catch (error) {
    if (isNotFound(error)) {
      return defaultData ?? { metadata: {}, annotations: [] }
    }
    throw error
  }
}

/**
 * Atomically writes text content to a file using a temporary file and rename.
 */
export async function writeTextFileAtomic(filePath: string, content: string): Promise<void> {
  const dir = dirname(filePath)
  await ensureDir(dir)

  const tempPath = join(dir, `.tmp_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`)

  try {
    await writeFile(tempPath, content, "utf8")
    await rename(tempPath, filePath)
  } catch (error) {
    try {
      await rm(tempPath)
    } catch {
      // ignore cleanup errors
    }
    throw error
  }
}
