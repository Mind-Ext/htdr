import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import {
  parseHtdrData,
  readHtdrDataFile,
  serializeHtdrData,
  writeTextFileAtomic,
} from "../../src/daemon/storage.ts"

test("indexer - write text file atomically", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const filePath = join(tmpDir, "nested", "atomic.txt")
    await writeTextFileAtomic(filePath, "Hello Atomic World")
    const content = await readFile(filePath, "utf8")
    expect(content).toStrictEqual("Hello Atomic World")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("indexer - parse, serialize, read and write htdr-data.js", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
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
    expect(serialized.startsWith("window.__HTDR_DATA__ =\n")).toStrictEqual(true)

    // parse serialized
    const parsed = parseHtdrData(serialized)
    expect(parsed.metadata.title).toStrictEqual("Sample Paper Title")
    expect(parsed.annotations.length).toStrictEqual(1)

    // write and read file using writeTextFileAtomic
    await writeTextFileAtomic(filePath, serializeHtdrData(initialData))
    const readBack = await readHtdrDataFile(filePath)
    expect(readBack.metadata.id).toStrictEqual("arxiv_2607.13639v1")
    expect(readBack.annotations[0].id).toStrictEqual("urn:uuid:123")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
