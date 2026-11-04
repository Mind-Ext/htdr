import { initializeLibrary } from "../../src/daemon/init.ts"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { createApp } from "../../src/daemon/server.ts"

test("annotations route - GET /api/annotations/:docId returns empty array initially", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })
    const res = await app.request("http://localhost/api/annotations/test_doc_123")
    expect(res.status).toStrictEqual(200)
    const json = (await res.json()) as unknown[]
    expect(json).toStrictEqual([])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("annotations route - PUT /api/annotations/:docId saves to htdr-data.js and GET returns annotations", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const sampleAnnotation = {
      id: "urn:uuid:4a2f8b1c-9921-4b77-8df2-098b1a329d44",
      body: [{ type: "TextualBody", value: "Great paper" }],
      target: {
        selector: [{ type: "TextQuoteSelector", exact: "Attention is all you need" }],
      },
    }

    const putRes = await app.request("http://localhost/api/annotations/test_doc_123", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([sampleAnnotation]),
    })

    expect(putRes.status).toStrictEqual(200)
    const putData = (await putRes.json()) as { ok: boolean; count: number }
    expect(putData.ok).toStrictEqual(true)
    expect(putData.count).toStrictEqual(1)

    // Verify GET retrieves the saved annotation
    const getRes = await app.request("http://localhost/api/annotations/test_doc_123")
    expect(getRes.status).toStrictEqual(200)
    const getData = (await getRes.json()) as unknown[]
    expect(getData).toStrictEqual([sampleAnnotation])

    // Verify htdr-data.js on disk
    const htdrDataPath = join(tmpDir, "documents", "test_doc_123", "htdr-data.js")
    const fileContent = await readFile(htdrDataPath, "utf8")
    expect(fileContent.startsWith("window.__HTDR_DATA__ =\n")).toStrictEqual(true)

    // Verify DELETE clears the annotations
    const deleteRes = await app.request("http://localhost/api/annotations/test_doc_123", {
      method: "DELETE",
    })
    expect(deleteRes.status).toStrictEqual(200)

    const getAfterDelete = await app.request("http://localhost/api/annotations/test_doc_123")
    expect(await getAfterDelete.json()).toStrictEqual([])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("annotations route - PUT replaces annotations list and supports deletions", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const ann1 = {
      id: "urn:uuid:1",
      body: [{ type: "TextualBody", value: "First annotation" }],
    }
    const ann2 = {
      id: "urn:uuid:2",
      body: [{ type: "TextualBody", value: "Second annotation" }],
    }

    // Save two annotations
    const res1 = await app.request("http://localhost/api/annotations/doc_1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([ann1, ann2]),
    })
    expect(res1.status).toStrictEqual(200)
    expect(((await res1.json()) as { count: number }).count).toStrictEqual(2)

    // Delete ann1 by putting only [ann2]
    const res2 = await app.request("http://localhost/api/annotations/doc_1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([ann2]),
    })
    expect(res2.status).toStrictEqual(200)
    expect(((await res2.json()) as { count: number }).count).toStrictEqual(1)

    // Verify GET only returns [ann2]
    const getRes = await app.request("http://localhost/api/annotations/doc_1")
    expect(await getRes.json()).toStrictEqual([ann2])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
