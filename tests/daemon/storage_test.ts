import { assertEquals } from "@std/assert"
import { join } from "@std/path"
import {
  parseHtdrData,
  readHtdrDataFile,
  serializeHtdrData,
  writeTextFileAtomic,
} from "../../src/daemon/storage.ts"

Deno.test("indexer - write text file atomically", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const filePath = join(tmpDir, "nested", "atomic.txt")
    await writeTextFileAtomic(filePath, "Hello Atomic World")
    const content = await Deno.readTextFile(filePath)
    assertEquals(content, "Hello Atomic World")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("indexer - parse, serialize, read and write htdr-data.js", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const filePath = join(tmpDir, "subfolder", "htdr-data.js")

    const initialData = {
      metadata: {
        id: "arxiv_2607.13639v1",
        title: "Sample Paper Title",
        authors: ["Author A", "Author B"],
      },
      annotations: [
        {
          id: "urn:uuid:123",
          body: [{ type: "TextualBody", value: "Insight" }],
        },
      ],
    }

    const serialized = serializeHtdrData(initialData)
    assertEquals(serialized.startsWith("window.__HTDR_DATA__ =\n"), true)

    // parse serialized
    const parsed = parseHtdrData(serialized)
    assertEquals(parsed.metadata.title, "Sample Paper Title")
    assertEquals(parsed.annotations.length, 1)

    // write and read file using writeTextFileAtomic
    await writeTextFileAtomic(filePath, serializeHtdrData(initialData))
    const readBack = await readHtdrDataFile(filePath)
    assertEquals(readBack.metadata.id, "arxiv_2607.13639v1")
    assertEquals(readBack.annotations[0].id, "urn:uuid:123")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
