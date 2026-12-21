import { initializeLibrary } from "../../src/daemon/init.ts"
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { createApp } from "../../src/daemon/server.ts"
import { cleanupStagingDirectories, IngestionService } from "../../src/daemon/ingest_service.ts"
import { computeHash16, saveSharedAsset, updateAssetsJson } from "../../src/daemon/cas.ts"
import {
  readHtdrDataFile,
  serializeHtdrData,
  writeTextFileAtomic,
} from "../../src/daemon/storage.ts"
import type {
  IngestPayloadJSON,
  IngestSuccessResponse,
  PreflightRequest,
  PreflightResponse,
} from "../../src/shared/types.ts"

test("ingest route - POST /api/preflight checks CAS presence", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    // 1. Create one existing asset in shared_assets/
    const existingContent = new TextEncoder().encode("/* existing css */")
    const existingHash = await computeHash16(existingContent)
    await saveSharedAsset(tmpDir, existingHash, ".css", existingContent)

    // Preflight request with 2 items: 1 existing, 1 missing
    const missingContent = new TextEncoder().encode("/* missing css */")
    const missingHash = await computeHash16(missingContent)

    const reqBody: PreflightRequest = {
      manifest: [
        { url: "https://example.com/existing.css", hash: existingHash, contentType: "text/css" },
        { url: "https://example.com/missing.css", hash: missingHash, contentType: "text/css" },
      ],
    }

    const res = await app.request("http://localhost:23742/api/preflight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reqBody),
    })

    expect(res.status).toStrictEqual(200)
    const data = (await res.json()) as PreflightResponse
    expect(data.missingHashes).toStrictEqual([missingHash])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest route - POST /api/ingest with JSON payload and CAS deduplication", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const cssText = "body { font-family: serif; }"
    const cssBytes = new TextEncoder().encode(cssText)
    const cssHash = await computeHash16(cssBytes)
    const cssBase64 = btoa(cssText)

    // Large image (> 8 KB) -> document-specific
    const largeImageData = new Uint8Array(9000).fill(65)
    const imageHash = await computeHash16(largeImageData)
    let binaryStr = ""
    for (let i = 0; i < largeImageData.length; i++) {
      binaryStr += String.fromCharCode(largeImageData[i])
    }
    const imageBase64 = btoa(binaryStr)

    const payload: IngestPayloadJSON = {
      url: "https://arxiv.org/abs/2607.13639v1",
      html: '<!DOCTYPE html><html><head><title>Test Paper</title><link rel="canonical" href="https://arxiv.org/html/2607.13639v1"></head><body><h1>Content</h1></body></html>',
      metadata: {
        title: "Test Paper Title",
        authors: ["Author One", "Author Two"],
      },
      assetManifest: [
        { url: "https://arxiv.org/style.css", hash: cssHash, contentType: "text/css" },
        {
          url: "https://arxiv.org/figure.png",
          hash: imageHash,
          contentType: "image/png",
          name: "figure.png",
        },
      ],
      newAssetBlobs: [
        { hash: cssHash, contentType: "text/css", dataBase64: cssBase64, name: "style.css" },
        { hash: imageHash, contentType: "image/png", dataBase64: imageBase64, name: "figure.png" },
      ],
    }

    const lookup = new URL("http://localhost:23742/api/documents/lookup")
    lookup.searchParams.set("url", "https://arxiv.org/html/2607.13639v1?utm_source=twitter")
    expect(await (await app.request(lookup.href)).json()).toEqual({ readerPath: null })

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })

    expect(res.status).toStrictEqual(200)
    const data = (await res.json()) as IngestSuccessResponse
    expect(data.success).toStrictEqual(true)
    expect(data.docId).toStrictEqual("arxiv.org_html_2607.13639v1")
    expect(data.readerUrl.includes("/read/arxiv.org_html_2607.13639v1/")).toStrictEqual(true)

    const found = await app.request(lookup.href)
    expect(found.headers.get("cache-control")).toBe("no-store")
    expect(await found.json()).toEqual({ readerPath: "/read/arxiv.org_html_2607.13639v1/" })

    // Verify filesystem state:
    const docDir = join(tmpDir, "documents", "arxiv.org_html_2607.13639v1")

    // index.html
    const indexHtml = await readFile(join(docDir, "index.html"), "utf8")
    expect(indexHtml.includes("<h1>Content</h1>")).toStrictEqual(true)

    // htdr-data.js
    const htdrData = await readHtdrDataFile(join(docDir, "htdr-data.js"))
    expect(htdrData.metadata.title).toStrictEqual("Test Paper Title")
    expect(htdrData.metadata.id).toStrictEqual("arxiv.org_html_2607.13639v1")
    expect(htdrData.annotations).toStrictEqual([])

    // Shared assets: CSS is in shared_assets and hardlinked to doc shared_assets
    const sharedCasCss = join(tmpDir, "shared_assets", `${cssHash}.css`)
    const docSharedCss = join(docDir, "shared_assets", `${cssHash}.css`)
    expect((await stat(sharedCasCss)).isFile()).toStrictEqual(true)
    expect((await stat(docSharedCss)).isFile()).toStrictEqual(true)
    expect(await readFile(docSharedCss, "utf8")).toStrictEqual(cssText)

    // Static reader bundle exists in shared_assets
    const docReaderBundle = join(docDir, "shared_assets", "htdr-reader.js")
    expect((await stat(docReaderBundle)).isFile()).toStrictEqual(true)

    // Doc-specific assets: Figure (> 8 KB) is in assets/
    const docFigure = join(docDir, "assets", "figure.png")
    expect((await stat(docFigure)).isFile()).toStrictEqual(true)

    // assets.json updated
    const assetsJsonText = await readFile(join(tmpDir, "shared_assets", "assets.json"), "utf8")
    const assetsJson = JSON.parse(assetsJsonText) as Record<string, string>
    expect(assetsJson["https://arxiv.org/style.css"]).toStrictEqual(`${cssHash}.css`)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest route - POST /api/ingest with multipart/form-data payload", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const fontBytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x01, 0x02, 0x03])
    const fontHash = await computeHash16(fontBytes)

    const metadataPart = {
      url: "https://example.com/article?utm_source=test",
      html: "<html><body><p>Hello Multipart</p></body></html>",
      metadata: { title: "Multipart Paper" },
      assetManifest: [
        { url: "https://example.com/font.woff2", hash: fontHash, contentType: "font/woff2" },
      ],
    }

    const formData = new FormData()
    formData.append("metadata", JSON.stringify(metadataPart))
    formData.append(
      `asset_${fontHash}`,
      new File([fontBytes], "font.woff2", { type: "font/woff2" }),
    )

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      body: formData,
    })

    expect(res.status).toStrictEqual(200)
    const data = (await res.json()) as IngestSuccessResponse
    expect(data.success).toStrictEqual(true)
    expect(data.docId).toStrictEqual("example.com_article")

    const docDir = join(tmpDir, "documents", "example.com_article")
    const docFont = join(docDir, "shared_assets", `${fontHash}.woff2`)
    expect((await stat(docFont)).isFile()).toStrictEqual(true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service - in-flight concurrency coalescing", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const service = new IngestionService({ archiveDir: tmpDir })

    const payload = {
      url: "https://example.com/concurrent-paper",
      html: "<html><body><p>Concurrent test</p></body></html>",
      metadata: { title: "Concurrent Test" },
    }

    // Launch two ingestions for the same document concurrently
    const [res1, res2] = await Promise.all([service.ingest(payload), service.ingest(payload)])

    expect(res1.docId).toStrictEqual(res2.docId)
    expect(res1.readerUrl).toStrictEqual(res2.readerUrl)
    expect(res1.success).toStrictEqual(true)

    // Staging directories are cleanly cleaned up, only final doc exists
    const docsDir = join(tmpDir, "documents")
    let stagingCount = 0
    for (const entry of await readdir(docsDir, { withFileTypes: true })) {
      if (entry.name.startsWith(".staging_")) {
        stagingCount++
      }
    }
    expect(stagingCount).toStrictEqual(0)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service - re-ingestion preserves existing annotations", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const service = new IngestionService({ archiveDir: tmpDir })

    const url = "https://example.com/annotated-paper"

    // 1. First ingestion
    await service.ingest({
      url,
      html: "<html><body><p>Version 1</p></body></html>",
      metadata: { title: "V1" },
    })

    // 2. Simulate user adding an annotation to htdr-data.js
    const docDir = join(tmpDir, "documents", "example.com_annotated-paper")
    const dataPath = join(docDir, "htdr-data.js")
    const currentData = await readHtdrDataFile(dataPath)
    currentData.annotations = [
      {
        id: "urn:uuid:annotation-123",
        body: { value: "Interesting paragraph" },
      },
    ]
    await writeTextFileAtomic(dataPath, serializeHtdrData(currentData))

    // 3. Re-ingest updated version of the paper
    await service.ingest({
      url,
      html: "<html><body><p>Version 2</p></body></html>",
      metadata: { title: "V2 Updated" },
    })

    // 4. Verify that HTML is updated to Version 2, but annotations are preserved!
    const updatedHtml = await readFile(join(docDir, "index.html"), "utf8")
    expect(updatedHtml.includes("Version 2")).toStrictEqual(true)

    const preservedData = await readHtdrDataFile(dataPath)
    expect(preservedData.metadata.title).toStrictEqual("V2 Updated")
    expect(preservedData.annotations.length).toStrictEqual(1)
    expect(preservedData.annotations[0].id).toStrictEqual("urn:uuid:annotation-123")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest normalizes slash-separated and ISO publication dates at save time", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-ingest-date-"))
  try {
    const service = new IngestionService({ archiveDir: tmpDir })
    await service.ingest({
      url: "https://arxiv.org/html/2506.19065v3",
      html: "<html><head><title>Paper</title></head><body><p>Text</p></body></html>",
      metadata: { title: "Paper", date: "2025/6/3" },
      assetManifest: [],
      jsonBlobs: [],
    })
    const slashData = await readHtdrDataFile(
      join(tmpDir, "documents", "arxiv.org_html_2506.19065v3", "htdr-data.js"),
    )
    expect(slashData.metadata.date).toBe("2025-06-03")

    await service.ingest({
      url: "https://example.org/partial-date",
      html: "<html><head><title>Paper 2</title></head><body><p>Text</p></body></html>",
      metadata: { title: "Paper 2", date: "Nov 2023" },
      assetManifest: [],
      jsonBlobs: [],
    })
    const partialData = await readHtdrDataFile(
      join(tmpDir, "documents", "example.org_partial-date", "htdr-data.js"),
    )
    expect(partialData.metadata.date).toBe("Nov 2023")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service - cleanupStagingDirectories scavenges orphaned staging/trash dirs", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const docsDir = join(tmpDir, "documents")
    await mkdir(join(docsDir, ".staging_doc1_12345"), { recursive: true })
    await mkdir(join(docsDir, ".trash_doc2_67890"), { recursive: true })
    await mkdir(join(docsDir, "normal_doc"), { recursive: true })

    const cleaned = await cleanupStagingDirectories(tmpDir)
    expect(cleaned).toStrictEqual(2)

    // normal_doc remains untouched
    const dirStat = await stat(join(docsDir, "normal_doc"))
    expect(dirStat.isDirectory()).toStrictEqual(true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service - daemon metadata authority prevents client tampering and extracts HTML title", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const service = new IngestionService({ archiveDir: tmpDir })

    // Test 1: Client tries to forge id, sourceUrl, and capturedAt
    const res = await service.ingest({
      url: "https://example.com/paper-authority",
      html: "<html><head><title>Original Page Title</title></head><body>Content</body></html>",
      metadata: {
        title: "Client Overridden Title",
        id: "forged_id_attempt",
        sourceUrl: "https://attacker.example.com",
        capturedAt: "1970-01-01T00:00:00.000Z",
      },
    })

    expect(res.docId).toStrictEqual("example.com_paper-authority")
    const docDir = join(tmpDir, "documents", "example.com_paper-authority")
    const data = await readHtdrDataFile(join(docDir, "htdr-data.js"))

    // Daemon-managed fields MUST be preserved
    expect(data.metadata.id).toStrictEqual("example.com_paper-authority")
    expect(data.metadata.sourceUrl).toStrictEqual("https://example.com/paper-authority")
    expect(data.metadata.capturedAt !== "1970-01-01T00:00:00.000Z").toStrictEqual(true)
    // Client-allowed fields take effect
    expect(data.metadata.title).toStrictEqual("Client Overridden Title")

    // Test 2: Ingestion with zero metadata extracts title from HTML
    const res2 = await service.ingest({
      url: "https://example.com/auto-title",
      html: "<html><head><title>Extracted Automatic Title</title></head><body>Content</body></html>",
    })

    const docDir2 = join(tmpDir, "documents", res2.docId)
    const data2 = await readHtdrDataFile(join(docDir2, "htdr-data.js"))
    expect(data2.metadata.title).toStrictEqual("Extracted Automatic Title")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest route - returns 413 when Content-Length exceeds 128 MB", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(130 * 1024 * 1024), // 130 MB
      },
      body: JSON.stringify({ url: "https://example.com/big", html: "<html></html>" }),
    })

    expect(res.status).toStrictEqual(413)
    const json = (await res.json()) as { error: string }
    expect(json.error.includes("128 MB")).toStrictEqual(true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service - Step 3 end-to-end: asset URL rewriting, script neutralization, Highwire metadata, and CSS CoW", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const service = new IngestionService({ archiveDir: tmpDir })

    const fontBytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0xaa, 0xbb, 0xcc])
    const fontHash = await computeHash16(fontBytes)
    const fontUrl = "https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2"

    const rawCss = `
@font-face {
  font-family: 'KaTeX_Math';
  src: url("${fontUrl}") format("woff2");
}
.hero { background: #fff; }`
    const cssBytes = new TextEncoder().encode(rawCss)
    const cssHash = await computeHash16(cssBytes)
    const cssUrl = "https://arxiv.org/browse/0.3.4/css/arxiv.css"

    // Figure image (> 8 KB)
    const figureBytes = new Uint8Array(9500).fill(88)
    const figureHash = await computeHash16(figureBytes)
    const figureUrl = "https://arxiv.org/html/paper/figures/perf.png"

    let figBinaryStr = ""
    for (let i = 0; i < figureBytes.length; i++) {
      figBinaryStr += String.fromCharCode(figureBytes[i])
    }

    let fontBinaryStr = ""
    for (let i = 0; i < fontBytes.length; i++) {
      fontBinaryStr += String.fromCharCode(fontBytes[i])
    }

    const html = `<!DOCTYPE html>
<html>
<head>
  <title>Deep Residual Learning</title>
  <link rel="stylesheet" href="${cssUrl}">
</head>
<body>
  <h1>Deep Residual Learning</h1>
  <img src="${figureUrl}" alt="Performance">
  <script>window.__TRACKER = true;</script>
  <script src="https://telemetry.example.com/log.js" type="module"></script>
  <script src="https://arxiv.org/browse/0.3.4/js/accordion.js"></script>
</body>
</html>`

    const res = await service.ingest({
      url: "https://arxiv.org/html/paper/",
      html,
      metadata: {
        title: "Deep Residual Learning for Image Recognition",
        authors: ["Kaiming He", "Xiangyu Zhang"],
        date: "2015-12-10",
        doi: "10.1109/CVPR.2016.90",
        arxivId: "1512.03385v1",
        abstract: "Deeper neural networks are more difficult to train.",
      },
      assetManifest: [
        { url: cssUrl, hash: cssHash, contentType: "text/css" },
        { url: fontUrl, hash: fontHash, contentType: "font/woff2" },
        { url: figureUrl, hash: figureHash, contentType: "image/png", name: "perf.png" },
      ],
      jsonBlobs: [
        { hash: cssHash, contentType: "text/css", dataBase64: btoa(rawCss) },
        { hash: fontHash, contentType: "font/woff2", dataBase64: btoa(fontBinaryStr) },
        {
          hash: figureHash,
          contentType: "image/png",
          dataBase64: btoa(figBinaryStr),
          name: "perf.png",
        },
      ],
    })

    expect(res.success).toStrictEqual(true)
    expect(res.docId).toStrictEqual("arxiv.org_html_paper")

    const docDir = join(tmpDir, "documents", "arxiv.org_html_paper")

    // 1. Check index.html DOM rewriting
    const indexHtml = await readFile(join(docDir, "index.html"), "utf8")

    // Stylesheet rewritten
    expect(indexHtml).toContain(`href="./shared_assets/${cssHash}.css"`)
    expect(indexHtml).toContain(`data-htdr-original-href="${cssUrl}"`)
    expect(indexHtml).toContain('data-htdr-modified="true"')

    // Image rewritten to natural filename perf.png
    expect(indexHtml).toContain('src="./assets/perf.png"')
    expect(indexHtml).toContain(`data-htdr-original-src="${figureUrl}"`)

    // Inline script neutralized
    expect(indexHtml).toContain(
      '<script type="text/plain" data-htdr-modified="true" data-htdr-original-type="">window.__TRACKER = true;</script>',
    )

    // Third-party telemetry script neutralized (src is unchanged, so data-htdr-original-src is omitted)
    expect(indexHtml).toContain('src="https://telemetry.example.com/log.js"')
    expect(indexHtml).toContain('type="text/plain"')
    expect(indexHtml).toContain('data-htdr-original-type="module"')
    expect(indexHtml).not.toContain('data-htdr-original-src="https://telemetry.example.com/log.js"')

    // Non-whitelisted arXiv script is also neutralized by default
    expect(indexHtml).toContain(
      '<script src="https://arxiv.org/browse/0.3.4/js/accordion.js" type="text/plain" data-htdr-original-type="" data-htdr-modified="true"></script>',
    )

    // Highwire Press metadata tags injected into <head>
    expect(indexHtml).toContain(
      '<meta name="citation_title" content="Deep Residual Learning for Image Recognition" data-htdr-injected="true">',
    )
    expect(indexHtml).toContain(
      '<meta name="citation_author" content="Kaiming He" data-htdr-injected="true">',
    )
    expect(indexHtml).toContain(
      '<meta name="citation_author" content="Xiangyu Zhang" data-htdr-injected="true">',
    )
    expect(indexHtml).toContain(
      '<meta name="citation_arxiv_id" content="1512.03385v1" data-htdr-injected="true">',
    )

    // Portable scripts injected before </body>
    expect(indexHtml).toContain('<script src="./htdr-data.js" data-htdr-injected="true"></script>')
    expect(indexHtml).toContain(
      '<script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>',
    )

    // 2. Check CSS Copy-on-Write (CoW) in staging/doc shared_assets vs master in shared_assets
    const docCssPath = join(docDir, "shared_assets", `${cssHash}.css`)
    const docCss = await readFile(docCssPath, "utf8")

    // In doc shared_assets, the CSS url was rewritten to point to font and has provenance comment
    expect(docCss).toContain(`url("./${fontHash}.woff2")`)
    expect(docCss).toContain(`/* htdr-original: ${fontUrl} */`)
    expect(docCss).toContain(`/* [htdr-modified] original-source: ${cssUrl} */`)

    // Master CAS in shared_assets/ remains pristine (unmodified)!
    const masterCasCssPath = join(tmpDir, "shared_assets", `${cssHash}.css`)
    const masterCasCss = await readFile(masterCasCssPath, "utf8")
    expect(masterCasCss).toStrictEqual(rawCss)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service - CSS subresource lookup reuses existing assets.json mapping without re-fetching", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const service = new IngestionService({ archiveDir: tmpDir })

    // 1. Seed shared_assets/ with an existing cached font and record in assets.json
    const fontBytes = new TextEncoder().encode("cached font data woff2")
    const fontHash = await computeHash16(fontBytes)
    const fontFilename = await saveSharedAsset(tmpDir, fontHash, ".woff2", fontBytes)
    const fontUrl = "https://fonts.example.org/cached-roboto.woff2"
    await updateAssetsJson(tmpDir, {
      [fontUrl]: fontFilename,
    })

    // 2. Ingest a paper that contains a stylesheet referencing fontUrl
    const cssContent = `@font-face { font-family: Roboto; src: url("${fontUrl}"); }`
    const cssBytes = new TextEncoder().encode(cssContent)
    const cssHash = await computeHash16(cssBytes)

    const res = await service.ingest({
      url: "https://arxiv.org/html/paper-with-cached-subresource",
      html: `<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body>Hello</body></html>`,
      assetManifest: [
        {
          name: "style.css",
          url: "https://arxiv.org/html/style.css",
          hash: cssHash,
          contentType: "text/css",
        },
      ],
      jsonBlobs: [
        {
          name: "style.css",
          contentType: "text/css",
          dataBase64: btoa(cssContent),
          hash: cssHash,
        },
      ],
    })

    expect(res.success).toStrictEqual(true)

    // 3. Verify that the document's shared_assets/ contains the cached font file
    const docDir = join(tmpDir, "documents", res.docId)
    const linkedFontPath = join(docDir, "shared_assets", fontFilename)
    const linkedFontStat = await stat(linkedFontPath)
    expect(linkedFontStat.isFile()).toStrictEqual(true)

    // 4. Verify that rewritten style.css in the document points to ./${fontFilename}
    const rewrittenCssPath = join(docDir, "shared_assets", `${cssHash}.css`)
    const rewrittenCss = await readFile(rewrittenCssPath, "utf8")
    expect(rewrittenCss).toContain(`url("./${fontFilename}")`)
    expect(rewrittenCss).toContain(`/* htdr-original: ${fontUrl} */`)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("ingest service & server - enforces maxVideoSizeMb, preserves external URLs when exceeded/disabled, and serves archived video with HTTP Range", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-media-"))
  const originalFetch = globalThis.fetch
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const smallVideoBytes = new Uint8Array(1024).fill(0x11)
    const largeVideoBytes = new Uint8Array(2 * 1024 * 1024).fill(0x22) // 2 MB

    globalThis.fetch = async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === "https://example.com/media/small.mp4") {
        return new Response(smallVideoBytes, {
          status: 200,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Length": String(smallVideoBytes.byteLength),
          },
        })
      }
      if (url === "https://example.com/media/large.mp4") {
        return new Response(largeVideoBytes, {
          status: 200,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Length": String(largeVideoBytes.byteLength),
          },
        })
      }
      return new Response("Not Found", { status: 404 })
    }

    // 1. Default maxVideoSizeMb is 0 (disabled): neither video is downloaded
    const service = new IngestionService({ archiveDir: tmpDir })
    const disabledRes = await service.ingest({
      url: "https://example.com/article-disabled",
      html: `<!DOCTYPE html><html><body><video src="https://example.com/media/small.mp4"></video></body></html>`,
      assetManifest: [
        {
          url: "https://example.com/media/small.mp4",
          hash: "",
          contentType: "video/mp4",
          assetType: "video",
        },
      ],
    })
    const disabledHtml = await readFile(
      join(tmpDir, "documents", disabledRes.docId, "index.html"),
      "utf8",
    )
    expect(disabledHtml).toContain('src="https://example.com/media/small.mp4"')
    expect(disabledHtml).toContain('data-htdr-external="true"')

    // 2. Enable maxVideoSizeMb = 1 (1 MB): small.mp4 (1 KB) is archived, large.mp4 (2 MB) is skipped
    const { saveSettings } = await import("../../src/daemon/settings.ts")
    await saveSettings(tmpDir, { maxVideoSizeMb: 1, maxAudioSizeMb: 0 })

    const enabledRes = await service.ingest({
      url: "https://example.com/article-enabled",
      html: `<!DOCTYPE html><html><body>
        <video id="v-small" src="https://example.com/media/small.mp4"></video>
        <video id="v-large" src="https://example.com/media/large.mp4"></video>
      </body></html>`,
      assetManifest: [
        {
          url: "https://example.com/media/small.mp4",
          hash: "",
          contentType: "video/mp4",
          assetType: "video",
        },
        {
          url: "https://example.com/media/large.mp4",
          hash: "",
          contentType: "video/mp4",
          assetType: "video",
        },
      ],
    })

    const enabledHtml = await readFile(
      join(tmpDir, "documents", enabledRes.docId, "index.html"),
      "utf8",
    )
    expect(enabledHtml).toContain('id="v-small" src="./assets/small.mp4"')
    expect(enabledHtml).toContain(
      'id="v-large" src="https://example.com/media/large.mp4" data-htdr-external="true"',
    )

    // 3. Verify HTTP Range request (206 Partial Content) on /read/:docId/assets/small.mp4
    const rangeRes = await app.request(
      `http://localhost:23742/read/${enabledRes.docId}/assets/small.mp4`,
      {
        headers: { Range: "bytes=0-99" },
      },
    )
    expect(rangeRes.status).toStrictEqual(206)
    expect(rangeRes.headers.get("content-type")).toStrictEqual("video/mp4")
    expect(rangeRes.headers.get("accept-ranges")).toStrictEqual("bytes")
    expect(rangeRes.headers.get("content-range")).toStrictEqual("bytes 0-99/1024")
    const rangeBuf = new Uint8Array(await rangeRes.arrayBuffer())
    expect(rangeBuf.byteLength).toStrictEqual(100)

    // 4. Verify resolveAssetMaxBytes precedence (audio/webm and image with .mp4 query param) and getContentType for .icons.woff2
    const { resolveAssetMaxBytes } = await import("../../src/daemon/ingest_service.ts")
    const { getContentType } = await import("../../src/daemon/server.ts")
    expect(
      resolveAssetMaxBytes(
        { assetType: "audio", contentType: "audio/webm", urlOrName: "https://example.com/a.webm" },
        { maxVideoSizeMb: 0, maxAudioSizeMb: 5 },
      ),
    ).toStrictEqual(5 * 1024 * 1024)
    expect(
      resolveAssetMaxBytes(
        {
          assetType: "image",
          contentType: "image/jpeg",
          urlOrName: "https://example.com/thumb?video=intro.mp4",
        },
        { maxVideoSizeMb: 0, maxAudioSizeMb: 0 },
      ),
    ).toStrictEqual(25 * 1024 * 1024)
    expect(getContentType("/assets/material.icons.woff2", "assets/material.icons.woff2")).toBe(
      "font/woff2",
    )
  } finally {
    globalThis.fetch = originalFetch
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("POST /api/ingest normalizes Last, First authors in htdr-data.js without duplicating citation_author", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-ingest-authors-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const payload: IngestPayloadJSON = {
      url: "https://example.org/paper/authors",
      html: `<!DOCTYPE html>
<html>
<head>
  <title>Author Normalization</title>
  <meta name="citation_author" content="Vaswani, Ashish">
  <meta name="citation_author" content="Shazeer, Noam">
</head>
<body><h1>Paper</h1></body>
</html>`,
      metadata: {
        title: "Author Normalization",
        authors: ["Vaswani, Ashish", "Shazeer, Noam"],
      },
      assetManifest: [],
      newAssetBlobs: [],
    }

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { docId: string }

    const docDir = join(tmpDir, "documents", body.docId)
    const htdrData = await readHtdrDataFile(join(docDir, "htdr-data.js"))
    expect(htdrData.metadata.authors).toStrictEqual(["Ashish Vaswani", "Noam Shazeer"])

    const indexHtml = await readFile(join(docDir, "index.html"), "utf8")
    expect(indexHtml).toContain('<meta name="citation_author" content="Vaswani, Ashish">')
    expect(indexHtml).not.toContain(
      '<meta name="citation_author" content="Ashish Vaswani" data-htdr-injected="true">',
    )
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("POST /api/ingest strips URL anchor fragments from sourceUrl and canonicalUrl", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-ingest-hash-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    const payload: IngestPayloadJSON = {
      url: "https://example.org/articles/s41586-026-00001?version=2#Sec3",
      html: `<!DOCTYPE html>
<html>
<head>
  <title>Anchor Stripping</title>
  <link rel="canonical" href="https://example.org/articles/s41586-026-00001#abstract">
</head>
<body><h1>Paper</h1></body>
</html>`,
      metadata: {
        title: "Anchor Stripping",
      },
      assetManifest: [],
      newAssetBlobs: [],
    }

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { docId: string }

    const docDir = join(tmpDir, "documents", body.docId)
    const htdrData = await readHtdrDataFile(join(docDir, "htdr-data.js"))
    expect(htdrData.metadata.sourceUrl).toBe(
      "https://example.org/articles/s41586-026-00001?version=2",
    )
    expect(htdrData.metadata.canonicalUrl).toBe("https://example.org/articles/s41586-026-00001")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
