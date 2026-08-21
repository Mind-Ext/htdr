import { dirname, join } from "@std/path"
import { ensureDir } from "@std/fs"

/**
 * Reads and parses a JSON file. Returns defaultValue if file does not exist.
 */
export async function readJsonFile<T>(filePath: string, defaultValue: T): Promise<T> {
  try {
    const text = await Deno.readTextFile(filePath)
    return JSON.parse(text) as T
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return defaultValue
    }
    throw error
  }
}

/**
 * Atomically writes data to a JSON file using a temporary file and rename.
 */
export async function writeJsonFileAtomic<T>(filePath: string, data: T): Promise<void> {
  const dir = dirname(filePath)
  await ensureDir(dir)

  const tempPath = join(
    dir,
    `.tmp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.json`,
  )
  const jsonContent = JSON.stringify(data, null, 2)

  try {
    await Deno.writeTextFile(tempPath, jsonContent)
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
