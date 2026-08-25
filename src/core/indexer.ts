import { dirname, join } from "@std/path"
import { ensureDir } from "@std/fs"

export interface HtdrMetadata {
  id?: string
  title?: string
  authors?: string[]
  date?: string
  doi?: string
  arxivId?: string
  abstract?: string
  sourceUrl?: string
  capturedAt?: string
  [key: string]: unknown
}

export interface W3CAnnotation {
  "@context"?: string
  id?: string
  type?: string
  created?: string
  modified?: string
  target?: unknown
  body?: unknown
  [key: string]: unknown
}

export interface HtdrData {
  metadata: HtdrMetadata
  annotations: W3CAnnotation[]
}

export const HTDR_DATA_HEADER = "window.__HTDR_DATA__ ="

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
    const text = await Deno.readTextFile(filePath)
    return parseHtdrData(text)
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return defaultData ?? { metadata: {}, annotations: [] }
    }
    throw error
  }
}

/**
 * Atomically writes text content to a file using a temporary file and rename.
 */
export async function writeTextFileAtomic(
  filePath: string,
  content: string,
): Promise<void> {
  const dir = dirname(filePath)
  await ensureDir(dir)

  const tempPath = join(
    dir,
    `.tmp_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
  )

  try {
    await Deno.writeTextFile(tempPath, content)
    await Deno.rename(tempPath, filePath)
  } catch (error) {
    try {
      await Deno.remove(tempPath)
    } catch {
      // ignore cleanup errors
    }
    throw error
  }
}
