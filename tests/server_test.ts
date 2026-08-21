import { assertEquals, assertStringIncludes } from "@std/assert"
import { join } from "@std/path"
import { createApp } from "../src/server.ts"

Deno.test("server - health check endpoint and CORS headers", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const app = createApp({ archiveDir: tmpDir })
    const res = await app.request("http://localhost/api/health")
    assertEquals(res.status, 200)
    assertEquals(res.headers.get("access-control-allow-origin"), "*")
    const data = await res.json()
    assertEquals(data.status, "ok")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("server - dynamic HTML injection and file preservation on disk", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const paperDir = join(tmpDir, "papers", "paper_xyz")
    await Deno.mkdir(paperDir, { recursive: true })
    const diskContent =
      "<!DOCTYPE html><html><head><title>Test</title></head><body><h1>Paper XYZ</h1></body></html>"
    await Deno.writeTextFile(join(paperDir, "index.html"), diskContent)

    // Also write a CSS file with query params in its disk filename
    await Deno.writeTextFile(
      join(paperDir, "style.css?v=123.css"),
      "body { background: #fff; }",
    )

    const app = createApp({ archiveDir: tmpDir })

    // 1. Redirect /papers/paper_xyz to /papers/paper_xyz/
    const redirectRes = await app.request("http://localhost/papers/paper_xyz")
    assertEquals(redirectRes.status, 301)
    assertEquals(redirectRes.headers.get("location"), "/papers/paper_xyz/")

    // 2. Serving /papers/paper_xyz/ returns dynamically injected HTML
    const paperRes = await app.request("http://localhost/papers/paper_xyz/")
    assertEquals(paperRes.status, 200)
    const servedHtml = await paperRes.text()
    assertStringIncludes(servedHtml, '<meta name="htdr-paper-id" content="paper_xyz"')
    assertStringIncludes(servedHtml, "/static/recogito/text-annotator.umd.js")
    assertStringIncludes(servedHtml, "/static/htdr-annotator.js")

    // 3. Verify file on disk is completely untouched!
    const fileOnDiskAfter = await Deno.readTextFile(join(paperDir, "index.html"))
    assertEquals(fileOnDiskAfter, diskContent)

    // 4. Test query-string-suffixed asset resolution
    const cssRes = await app.request("http://localhost/papers/paper_xyz/style.css?v=123.css")
    assertEquals(cssRes.status, 200)
    assertEquals(await cssRes.text(), "body { background: #fff; }")
    assertEquals(cssRes.headers.get("content-type"), "text/css; charset=utf-8")

    // 5. Test static vendor JS serving
    const staticRes = await app.request("http://localhost/static/recogito/text-annotator.umd.js")
    assertEquals(staticRes.status, 200)
    assertStringIncludes(await staticRes.text(), "RecogitoJS")

    // 6. Test client annotator script serving
    const annotatorRes = await app.request("http://localhost/static/htdr-annotator.js")
    assertEquals(annotatorRes.status, 200)
    assertStringIncludes(await annotatorRes.text(), "__HTDR_ANNOTATOR_LOADED__")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
