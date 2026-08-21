import { assertEquals } from "@std/assert"
import { createApp } from "../src/server.ts"

Deno.test("annotations route - GET /api/annotations/:paperId returns empty array initially", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const app = createApp({ archiveDir: tmpDir })
    const res = await app.request("http://localhost/api/annotations/test_paper_123")
    assertEquals(res.status, 200)
    const json = await res.json()
    assertEquals(json, [])
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("annotations route - PUT /api/annotations/:paperId saves and GET returns annotations", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const app = createApp({ archiveDir: tmpDir })

    const sampleAnnotation = {
      id: "#anno-1",
      body: [{ type: "TextualBody", value: "Great paper" }],
      target: {
        selector: [{ type: "TextQuoteSelector", exact: "Attention is all you need" }],
      },
    }

    const putRes = await app.request("http://localhost/api/annotations/test_paper_123", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([sampleAnnotation]),
    })

    assertEquals(putRes.status, 200)
    const putData = await putRes.json()
    assertEquals(putData.ok, true)
    assertEquals(putData.count, 1)

    // Verify GET retrieves the saved annotation
    const getRes = await app.request("http://localhost/api/annotations/test_paper_123")
    assertEquals(getRes.status, 200)
    const getData = await getRes.json()
    assertEquals(getData, [sampleAnnotation])

    // Verify DELETE clears the annotations
    const deleteRes = await app.request("http://localhost/api/annotations/test_paper_123", {
      method: "DELETE",
    })
    assertEquals(deleteRes.status, 200)

    const getAfterDelete = await app.request("http://localhost/api/annotations/test_paper_123")
    assertEquals(await getAfterDelete.json(), [])
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
