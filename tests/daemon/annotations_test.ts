import { assertEquals } from "@std/assert"
import { join } from "@std/path"
import { createApp } from "../../src/daemon/server.ts"

Deno.test(
  "annotations route - GET /api/annotations/:docId returns empty array initially",
  async () => {
    const tmpDir = await Deno.makeTempDir()
    try {
      const app = createApp({ archiveDir: tmpDir })
      const res = await app.request("http://localhost/api/annotations/test_doc_123")
      assertEquals(res.status, 200)
      const json = await res.json()
      assertEquals(json, [])
    } finally {
      await Deno.remove(tmpDir, { recursive: true })
    }
  },
)

Deno.test(
  "annotations route - PUT /api/annotations/:docId saves to htdr-data.js and GET returns annotations",
  async () => {
    const tmpDir = await Deno.makeTempDir()
    try {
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

      assertEquals(putRes.status, 200)
      const putData = await putRes.json()
      assertEquals(putData.ok, true)
      assertEquals(putData.count, 1)

      // Verify GET retrieves the saved annotation
      const getRes = await app.request("http://localhost/api/annotations/test_doc_123")
      assertEquals(getRes.status, 200)
      const getData = await getRes.json()
      assertEquals(getData, [sampleAnnotation])

      // Verify htdr-data.js on disk
      const htdrDataPath = join(tmpDir, "documents", "test_doc_123", "htdr-data.js")
      const fileContent = await Deno.readTextFile(htdrDataPath)
      assertEquals(fileContent.startsWith("window.__HTDR_DATA__ =\n"), true)

      // Verify DELETE clears the annotations
      const deleteRes = await app.request("http://localhost/api/annotations/test_doc_123", {
        method: "DELETE",
      })
      assertEquals(deleteRes.status, 200)

      const getAfterDelete = await app.request("http://localhost/api/annotations/test_doc_123")
      assertEquals(await getAfterDelete.json(), [])
    } finally {
      await Deno.remove(tmpDir, { recursive: true })
    }
  },
)

Deno.test("annotations route - PUT replaces annotations list and supports deletions", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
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
    assertEquals(res1.status, 200)
    assertEquals((await res1.json()).count, 2)

    // Delete ann1 by putting only [ann2]
    const res2 = await app.request("http://localhost/api/annotations/doc_1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([ann2]),
    })
    assertEquals(res2.status, 200)
    assertEquals((await res2.json()).count, 1)

    // Verify GET only returns [ann2]
    const getRes = await app.request("http://localhost/api/annotations/doc_1")
    assertEquals(await getRes.json(), [ann2])
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
