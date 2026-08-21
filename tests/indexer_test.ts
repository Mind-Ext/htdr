import { assertEquals } from "@std/assert"
import { join } from "@std/path"
import { readJsonFile, writeJsonFileAtomic } from "../src/core/indexer.ts"

Deno.test("indexer - read and write atomic JSON", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const filePath = join(tmpDir, "subfolder", "data.json")

    // Default value when file does not exist
    const defaultData = await readJsonFile<{ count: number; title?: string }>(filePath, {
      count: 0,
    })
    assertEquals(defaultData, { count: 0 })

    // Write data atomically
    await writeJsonFileAtomic(filePath, { count: 42, title: "Test Paper" })

    // Read updated data
    const savedData = await readJsonFile<{ count: number; title?: string }>(filePath, { count: 0 })
    assertEquals(savedData, { count: 42, title: "Test Paper" })
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
