import { assertEquals, assertStringIncludes } from "@std/assert"
import { join } from "@std/path"
import { injectAnnotationScript, injectPaperFile } from "../src/core/annotator.ts"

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

  const injected = injectAnnotationScript(html, { paperId: "arxiv_2401.12345" })

  assertStringIncludes(injected, '<meta name="htdr-paper-id" content="arxiv_2401.12345"')
  assertStringIncludes(
    injected,
    '<link rel="stylesheet" href="/static/recogito/text-annotator.css"',
  )
  assertStringIncludes(injected, '<script src="/static/recogito/text-annotator.umd.js"')
  assertStringIncludes(injected, '<script src="/static/htdr-annotator.js"')

  // Test idempotency: injecting again returns identical string
  const doubleInjected = injectAnnotationScript(injected, { paperId: "arxiv_2401.12345" })
  assertEquals(doubleInjected, injected)
})

Deno.test("annotator - injectPaperFile injects file on disk", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const paperDir = join(tmpDir, "arxiv_1001")
    await Deno.mkdir(paperDir)
    const indexPath = join(paperDir, "index.html")
    await Deno.writeTextFile(indexPath, "<html><head></head><body><h1>Hello</h1></body></html>")

    const res = await injectPaperFile(paperDir)
    assertEquals(res.success, true)
    assertEquals(res.paperId, "arxiv_1001")

    const content = await Deno.readTextFile(indexPath)
    assertStringIncludes(content, '<meta name="htdr-paper-id" content="arxiv_1001"')
    assertStringIncludes(content, "/static/recogito/text-annotator.umd.js")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
