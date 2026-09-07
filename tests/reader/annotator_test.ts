import { assertEquals, assertStringIncludes } from "@std/assert"
import { join } from "@std/path"
import { injectAnnotationScript, injectDocumentFile } from "../../src/daemon/ingest.ts"

Deno.test("annotator - injectAnnotationScript injects CSS and JS into standard HTML", () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <title>Sample Paper</title>
</head>
<body>
  <h1>Sample Paper</h1>
  <p>Some text content.</p>
</body>
</html>`

  const injected = injectAnnotationScript(html, { docId: "arxiv_2401.12345" })

  assertStringIncludes(injected, '<meta name="htdr-doc-id" content="arxiv_2401.12345"')
  assertStringIncludes(
    injected,
    '<link rel="stylesheet" href="/static/recogito/text-annotator.css"',
  )
  assertStringIncludes(injected, '<script src="/static/recogito/text-annotator.umd.js"')
  assertStringIncludes(injected, '<script src="/static/htdr-annotator.js"')

  // Test idempotency: injecting again returns identical string
  const doubleInjected = injectAnnotationScript(injected, { docId: "arxiv_2401.12345" })
  assertEquals(doubleInjected, injected)
})

Deno.test("annotator - injectDocumentFile injects file on disk", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const documentDir = join(tmpDir, "arxiv_1001")
    await Deno.mkdir(documentDir)
    const indexPath = join(documentDir, "index.html")
    await Deno.writeTextFile(indexPath, "<html><head></head><body><h1>Hello</h1></body></html>")

    const res = await injectDocumentFile(documentDir)
    assertEquals(res.success, true)
    assertEquals(res.docId, "arxiv_1001")

    const content = await Deno.readTextFile(indexPath)
    assertStringIncludes(content, '<meta name="htdr-doc-id" content="arxiv_1001"')
    assertStringIncludes(content, "/static/recogito/text-annotator.umd.js")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
