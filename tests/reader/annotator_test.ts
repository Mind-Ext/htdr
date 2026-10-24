import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { injectAnnotationScript, injectDocumentFile } from "../../src/daemon/ingest.ts"

test("annotator - injectAnnotationScript injects CSS and JS into standard HTML", () => {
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

  expect(injected).toContain('<meta name="htdr-doc-id" content="arxiv_2401.12345"')
  expect(injected).toContain('<link rel="stylesheet" href="/static/recogito/text-annotator.css"')
  expect(injected).toContain('<script src="/static/recogito/text-annotator.umd.js"')
  expect(injected).toContain('<script src="/static/htdr-annotator.js"')

  // Test idempotency: injecting again returns identical string
  const doubleInjected = injectAnnotationScript(injected, { docId: "arxiv_2401.12345" })
  expect(doubleInjected).toStrictEqual(injected)
})

test("annotator - injectDocumentFile injects file on disk", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const documentDir = join(tmpDir, "arxiv_1001")
    await mkdir(documentDir)
    const indexPath = join(documentDir, "index.html")
    await writeFile(indexPath, "<html><head></head><body><h1>Hello</h1></body></html>", "utf8")

    const res = await injectDocumentFile(documentDir)
    expect(res.success).toStrictEqual(true)
    expect(res.docId).toStrictEqual("arxiv_1001")

    const content = await readFile(indexPath, "utf8")
    expect(content).toContain('<meta name="htdr-doc-id" content="arxiv_1001"')
    expect(content).toContain("/static/recogito/text-annotator.umd.js")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
