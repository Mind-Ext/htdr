import { assertEquals, assertStringIncludes } from "@std/assert"
import { join } from "@std/path"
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

Deno.test("ingest route - POST /api/preflight checks CAS presence", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const app = createApp({ archiveDir: tmpDir })

    // 1. Create one existing asset in .shared_assets/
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

    assertEquals(res.status, 200)
    const data: PreflightResponse = await res.json()
    assertEquals(data.missingHashes, [missingHash])
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("ingest route - POST /api/ingest with JSON payload and CAS deduplication", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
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
      url: "https://arxiv.org/html/2607.13639v1?utm_source=twitter",
      html: "<!DOCTYPE html><html><head><title>Test Paper</title></head><body><h1>Content</h1></body></html>",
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

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })

    assertEquals(res.status, 200)
    const data: IngestSuccessResponse = await res.json()
    assertEquals(data.success, true)
    assertEquals(data.docId, "arxiv.org_html_2607.13639v1")
    assertEquals(data.readerUrl.includes("/read/arxiv.org_html_2607.13639v1/"), true)

    // Verify filesystem state:
    const docDir = join(tmpDir, "documents", "arxiv.org_html_2607.13639v1")

    // index.html
    const indexHtml = await Deno.readTextFile(join(docDir, "index.html"))
    assertEquals(indexHtml.includes("<h1>Content</h1>"), true)

    // htdr-data.js
    const htdrData = await readHtdrDataFile(join(docDir, "htdr-data.js"))
    assertEquals(htdrData.metadata.title, "Test Paper Title")
    assertEquals(htdrData.metadata.id, "arxiv.org_html_2607.13639v1")
    assertEquals(htdrData.annotations, [])

    // Shared assets: CSS is in .shared_assets and hardlinked to doc shared_assets
    const sharedCasCss = join(tmpDir, ".shared_assets", `${cssHash}.css`)
    const docSharedCss = join(docDir, "shared_assets", `${cssHash}.css`)
    assertEquals((await Deno.stat(sharedCasCss)).isFile, true)
    assertEquals((await Deno.stat(docSharedCss)).isFile, true)
    assertEquals(await Deno.readTextFile(docSharedCss), cssText)

    // Static reader bundle exists in shared_assets
    const docReaderBundle = join(docDir, "shared_assets", "htdr-reader.js")
    assertEquals((await Deno.stat(docReaderBundle)).isFile, true)

    // Doc-specific assets: Figure (> 8 KB) is in assets/
    const docFigure = join(docDir, "assets", "figure.png")
    assertEquals((await Deno.stat(docFigure)).isFile, true)

    // assets.json updated
    const assetsJsonText = await Deno.readTextFile(join(tmpDir, "assets.json"))
    const assetsJson = JSON.parse(assetsJsonText)
    assertEquals(assetsJson["https://arxiv.org/style.css"], `${cssHash}.css`)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("ingest route - POST /api/ingest with multipart/form-data payload", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const app = createApp({ archiveDir: tmpDir })

    const fontBytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x01, 0x02, 0x03])
    const fontHash = await computeHash16(fontBytes)

    const metadataPart = {
      url: "https://example.com/article",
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

    assertEquals(res.status, 200)
    const data: IngestSuccessResponse = await res.json()
    assertEquals(data.success, true)
    assertEquals(data.docId, "example.com_article")

    const docDir = join(tmpDir, "documents", "example.com_article")
    const docFont = join(docDir, "shared_assets", `${fontHash}.woff2`)
    assertEquals((await Deno.stat(docFont)).isFile, true)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("ingest service - in-flight concurrency coalescing", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const service = new IngestionService({ archiveDir: tmpDir })

    const payload = {
      url: "https://example.com/concurrent-paper",
      html: "<html><body><p>Concurrent test</p></body></html>",
      metadata: { title: "Concurrent Test" },
    }

    // Launch two ingestions for the same document concurrently
    const [res1, res2] = await Promise.all([service.ingest(payload), service.ingest(payload)])

    assertEquals(res1.docId, res2.docId)
    assertEquals(res1.readerUrl, res2.readerUrl)
    assertEquals(res1.success, true)

    // Staging directories are cleanly cleaned up, only final doc exists
    const docsDir = join(tmpDir, "documents")
    let stagingCount = 0
    for await (const entry of Deno.readDir(docsDir)) {
      if (entry.name.startsWith(".staging_")) {
        stagingCount++
      }
    }
    assertEquals(stagingCount, 0)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("ingest service - re-ingestion preserves existing annotations", async () => {
  const tmpDir = await Deno.makeTempDir()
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
    const updatedHtml = await Deno.readTextFile(join(docDir, "index.html"))
    assertEquals(updatedHtml.includes("Version 2"), true)

    const preservedData = await readHtdrDataFile(dataPath)
    assertEquals(preservedData.metadata.title, "V2 Updated")
    assertEquals(preservedData.annotations.length, 1)
    assertEquals(preservedData.annotations[0].id, "urn:uuid:annotation-123")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test(
  "ingest service - cleanupStagingDirectories scavenges orphaned staging/trash dirs",
  async () => {
    const tmpDir = await Deno.makeTempDir()
    try {
      const docsDir = join(tmpDir, "documents")
      await Deno.mkdir(join(docsDir, ".staging_doc1_12345"), { recursive: true })
      await Deno.mkdir(join(docsDir, ".trash_doc2_67890"), { recursive: true })
      await Deno.mkdir(join(docsDir, "normal_doc"), { recursive: true })

      const cleaned = await cleanupStagingDirectories(tmpDir)
      assertEquals(cleaned, 2)

      // normal_doc remains untouched
      const stat = await Deno.stat(join(docsDir, "normal_doc"))
      assertEquals(stat.isDirectory, true)
    } finally {
      await Deno.remove(tmpDir, { recursive: true })
    }
  },
)

Deno.test(
  "ingest service - daemon metadata authority prevents client tampering and extracts HTML title",
  async () => {
    const tmpDir = await Deno.makeTempDir()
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

      assertEquals(res.docId, "example.com_paper-authority")
      const docDir = join(tmpDir, "documents", "example.com_paper-authority")
      const data = await readHtdrDataFile(join(docDir, "htdr-data.js"))

      // Daemon-managed fields MUST be preserved
      assertEquals(data.metadata.id, "example.com_paper-authority")
      assertEquals(data.metadata.sourceUrl, "https://example.com/paper-authority")
      assertEquals(data.metadata.capturedAt !== "1970-01-01T00:00:00.000Z", true)
      // Client-allowed fields take effect
      assertEquals(data.metadata.title, "Client Overridden Title")

      // Test 2: Ingestion with zero metadata extracts title from HTML
      const res2 = await service.ingest({
        url: "https://example.com/auto-title",
        html: "<html><head><title>Extracted Automatic Title</title></head><body>Content</body></html>",
      })

      const docDir2 = join(tmpDir, "documents", res2.docId)
      const data2 = await readHtdrDataFile(join(docDir2, "htdr-data.js"))
      assertEquals(data2.metadata.title, "Extracted Automatic Title")
    } finally {
      await Deno.remove(tmpDir, { recursive: true })
    }
  },
)

Deno.test("ingest route - returns 413 when Content-Length exceeds 128 MB", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const app = createApp({ archiveDir: tmpDir })

    const res = await app.request("http://localhost:23742/api/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(130 * 1024 * 1024), // 130 MB
      },
      body: JSON.stringify({ url: "https://example.com/big", html: "<html></html>" }),
    })

    assertEquals(res.status, 413)
    const json = await res.json()
    assertEquals(json.error.includes("128 MB"), true)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test(
  "ingest service - Step 3 end-to-end: asset URL rewriting, script neutralization, Highwire metadata, and CSS CoW",
  async () => {
    const tmpDir = await Deno.makeTempDir()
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

      assertEquals(res.success, true)
      assertEquals(res.docId, "arxiv.org_html_paper")

      const docDir = join(tmpDir, "documents", "arxiv.org_html_paper")

      // 1. Check index.html DOM rewriting
      const indexHtml = await Deno.readTextFile(join(docDir, "index.html"))

      // Stylesheet rewritten
      assertStringIncludes(indexHtml, `href="./shared_assets/${cssHash}.css"`)
      assertStringIncludes(indexHtml, `data-htdr-original-href="${cssUrl}"`)
      assertStringIncludes(indexHtml, 'data-htdr-modified="true"')

      // Image rewritten to natural filename perf.png
      assertStringIncludes(indexHtml, 'src="./assets/perf.png"')
      assertStringIncludes(indexHtml, `data-htdr-original-src="${figureUrl}"`)

      // Inline script neutralized
      assertStringIncludes(
        indexHtml,
        '<script type="text/plain" data-htdr-modified="true" data-htdr-original-type="">window.__TRACKER = true;</script>',
      )

      // Third-party telemetry script neutralized
      assertStringIncludes(indexHtml, 'type="text/plain"')
      assertStringIncludes(indexHtml, 'data-htdr-original-type="module"')
      assertStringIncludes(
        indexHtml,
        'data-htdr-original-src="https://telemetry.example.com/log.js"',
      )

      // Whitelisted arXiv script retains its type
      assertStringIncludes(
        indexHtml,
        '<script src="https://arxiv.org/browse/0.3.4/js/accordion.js"></script>',
      )

      // Highwire Press metadata tags injected into <head>
      assertStringIncludes(
        indexHtml,
        '<meta name="citation_title" content="Deep Residual Learning for Image Recognition" data-htdr-injected="true">',
      )
      assertStringIncludes(
        indexHtml,
        '<meta name="citation_author" content="Kaiming He" data-htdr-injected="true">',
      )
      assertStringIncludes(
        indexHtml,
        '<meta name="citation_author" content="Xiangyu Zhang" data-htdr-injected="true">',
      )
      assertStringIncludes(
        indexHtml,
        '<meta name="citation_arxiv_id" content="1512.03385v1" data-htdr-injected="true">',
      )

      // Portable scripts injected before </body>
      assertStringIncludes(
        indexHtml,
        '<script src="./htdr-data.js" data-htdr-injected="true"></script>',
      )
      assertStringIncludes(
        indexHtml,
        '<script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>',
      )

      // 2. Check CSS Copy-on-Write (CoW) in staging/doc shared_assets vs master in .shared_assets
      const docCssPath = join(docDir, "shared_assets", `${cssHash}.css`)
      const docCss = await Deno.readTextFile(docCssPath)

      // In doc shared_assets, the CSS url was rewritten to point to font and has provenance comment
      assertStringIncludes(docCss, `url("./${fontHash}.woff2")`)
      assertStringIncludes(docCss, `/* htdr-original: ${fontUrl} */`)
      assertStringIncludes(docCss, `/* [htdr-modified] original-source: ${cssUrl} */`)

      // Master CAS in .shared_assets/ remains pristine (unmodified)!
      const masterCasCssPath = join(tmpDir, ".shared_assets", `${cssHash}.css`)
      const masterCasCss = await Deno.readTextFile(masterCasCssPath)
      assertEquals(masterCasCss, rawCss)
    } finally {
      await Deno.remove(tmpDir, { recursive: true })
    }
  },
)

Deno.test(
  "ingest service - CSS subresource lookup reuses existing assets.json mapping without re-fetching",
  async () => {
    const tmpDir = await Deno.makeTempDir()
    try {
      const service = new IngestionService({ archiveDir: tmpDir })

      // 1. Seed .shared_assets/ with an existing cached font and record in assets.json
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

      assertEquals(res.success, true)

      // 3. Verify that the document's shared_assets/ contains the cached font file
      const docDir = join(tmpDir, "documents", res.docId)
      const linkedFontPath = join(docDir, "shared_assets", fontFilename)
      const linkedFontStat = await Deno.stat(linkedFontPath)
      assertEquals(linkedFontStat.isFile, true)

      // 4. Verify that rewritten style.css in the document points to ./${fontFilename}
      const rewrittenCssPath = join(docDir, "shared_assets", `${cssHash}.css`)
      const rewrittenCss = await Deno.readTextFile(rewrittenCssPath)
      assertStringIncludes(rewrittenCss, `url("./${fontFilename}")`)
      assertStringIncludes(rewrittenCss, `/* htdr-original: ${fontUrl} */`)
    } finally {
      await Deno.remove(tmpDir, { recursive: true })
    }
  },
)
