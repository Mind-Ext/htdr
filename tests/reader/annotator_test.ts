import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { injectAnnotationScript, injectDocumentFile } from "../../src/daemon/ingest.ts"

test("annotator - injectAnnotationScript injects htdr-reader.js into standard HTML", () => {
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
  expect(injected).toContain('<script src="/static/htdr-reader.js"')

  // Test idempotency: injecting again returns identical string
  const doubleInjected = injectAnnotationScript(injected, { docId: "arxiv_2401.12345" })
  expect(doubleInjected).toStrictEqual(injected)

  // Already-ingested HTML with data-htdr-injected="true" and htdr-reader.js is untouched
  const portableHtml = `<html><body><script src="./htdr-data.js" data-htdr-injected="true"></script><script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script></body></html>`
  expect(injectAnnotationScript(portableHtml, { docId: "doc1" })).toStrictEqual(portableHtml)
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
    expect(content).toContain("/static/htdr-reader.js")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
