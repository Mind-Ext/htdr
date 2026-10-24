import { readdirSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { Window } from "happy-dom"
import { createApp } from "../../src/daemon/server.ts"
import { captureAndIngest } from "../../src/connector/pipeline.ts"
import type { IngestSuccessResponse } from "../../src/shared/types.ts"

test("connector pipeline - end-to-end capture and ingest into real daemon", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const app = createApp({ archiveDir: tmpDir })

    const window = new Window()
    const doc = window.document
    const paperUrl = "https://arxiv.org/html/2607.13639v1?utm_source=twitter"

    doc.head.innerHTML = `
      <title>OvisOCR2 Technical Report</title>
      <meta name="citation_title" content="OvisOCR2 Technical Report">
      <meta name="citation_author" content="ATH-MaaS">
      <meta name="citation_author" content="Alibaba Group">
      <meta name="citation_publication_date" content="2026/07/15">
      <link rel="stylesheet" href="https://arxiv.org/css/paper.css">
      <link rel="stylesheet" href="https://arxiv.org/css/remote-fallback.css">
    `

    doc.body.innerHTML = `
      <article>
        <h1>OvisOCR2 Technical Report</h1>
        <p>A multimodal model for document parsing.</p>
        <img id="figure1" src="https://arxiv.org/figures/diagram1.png" alt="Architecture 1">
        <img id="figure2" src="https://arxiv.org/figures/diagram2.png" alt="Architecture 2">
        <canvas id="benchmark-canvas"></canvas>
        <input type="text" id="note-input">
      </article>
      <footer class="arxiv-footer">Funder logos and disclaimer</footer>
    `

    // Populate user dynamic state
    const input = doc.getElementById("note-input") as unknown as HTMLInputElement
    input.value = "Interesting architecture details"

    // Mock canvas toDataURL
    const fakeCanvasDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    const canvas = doc.getElementById("benchmark-canvas") as unknown as HTMLCanvasElement
    canvas.toDataURL = () => fakeCanvasDataUrl

    const paperCss = "body { font-family: serif; }"
    // Both diagram1 and diagram2 share identical bytes (tests duplicate hash URL preservation)
    const figureBytes = new Uint8Array(1024).fill(0x89)
    const fallbackCss = ".fallback { display: block; }"

    let clientAttemptedFallback = false

    // Mock fetchFn router:
    // Routes daemon calls (http://127.0.0.1:23742/*) directly to in-memory Hono app,
    // and serves remote assets for Tier 1 fetch.
    const mockFetch: typeof fetch = async (
      inputUrl: string | URL | Request,
      init?: RequestInit,
    ) => {
      const urlStr =
        typeof inputUrl === "string"
          ? inputUrl
          : inputUrl instanceof URL
            ? inputUrl.href
            : inputUrl.url

      if (urlStr.startsWith("http://127.0.0.1:23742")) {
        const req = new Request(urlStr, init)
        return await app.request(req)
      }

      if (urlStr === "https://arxiv.org/css/paper.css") {
        return new Response(paperCss, {
          status: 200,
          headers: { "Content-Type": "text/css" },
        })
      }

      // First client fetch for fallback.css fails, triggering daemon fallback fetch
      if (urlStr === "https://arxiv.org/css/remote-fallback.css") {
        if (!clientAttemptedFallback) {
          clientAttemptedFallback = true
          return new Response("CORS blocked in client", { status: 403 })
        }
        return new Response(fallbackCss, {
          status: 200,
          headers: { "Content-Type": "text/css" },
        })
      }

      // Both diagram1 and diagram2 return figureBytes (duplicate hash under different URLs)
      if (
        urlStr === "https://arxiv.org/figures/diagram1.png" ||
        urlStr === "https://arxiv.org/figures/diagram2.png"
      ) {
        return new Response(figureBytes, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      }

      return new Response("Not found", { status: 404 })
    }

    // Override global fetch for the daemon's background fallback fetcher
    const originalFetch = globalThis.fetch
    globalThis.fetch = mockFetch

    const progressUpdates: string[] = []
    let result: IngestSuccessResponse
    try {
      result = await captureAndIngest({
        doc: doc as unknown as Document,
        url: paperUrl,
        daemonUrl: "http://127.0.0.1:23742",
        fetchFn: mockFetch,
        autoRedirect: false,
        onProgress: (status) => progressUpdates.push(status),
      })
    } finally {
      globalThis.fetch = originalFetch
    }

    expect(result.success).toStrictEqual(true)
    expect(result.docId).toStrictEqual("arxiv.org_html_2607.13639v1")
    expect(result.readerUrl).toStrictEqual(
      "http://127.0.0.1:23742/read/arxiv.org_html_2607.13639v1/",
    )

    // Progress updates occurred
    expect(progressUpdates.length > 0).toStrictEqual(true)

    // Verify disk files in tmpDir
    const docDir = join(tmpDir, "documents", result.docId)
    const indexHtmlPath = join(docDir, "index.html")
    const htdrDataPath = join(docDir, "htdr-data.js")

    const savedHtml = await readFile(indexHtmlPath, "utf8")

    // 1. Content preserved
    expect(savedHtml).toContain("OvisOCR2 Technical Report")

    // 2. Dynamic state preserved
    expect(savedHtml).toContain('value="Interesting architecture details"')

    // 3. Clutter pruned
    expect(savedHtml.includes("arxiv-footer")).toStrictEqual(false)

    // 4. Injected scripts present
    expect(savedHtml).toContain('<script src="./htdr-data.js"')
    expect(savedHtml).toContain('<script src="./shared_assets/htdr-reader.js"')

    expect(savedHtml.includes(' src="https://arxiv.org/figures/diagram1.png"')).toStrictEqual(false)
    expect(savedHtml.includes(' src="https://arxiv.org/figures/diagram2.png"')).toStrictEqual(false)
    expect(savedHtml).toContain('data-htdr-original-src="https://arxiv.org/figures/diagram1.png"')
    expect(savedHtml).toContain('data-htdr-original-src="https://arxiv.org/figures/diagram2.png"')

    // 6. Dynamic Canvas replaced with image and rewritten to ./assets/ (Bug 4 verification)
    expect(savedHtml).toContain('data-htdr-canvas="canvas_0"')
    expect(savedHtml).toContain('src="./assets/canvas_0.png"')

    // 7. Client-failed asset recovered and rewritten by daemon fallback fetcher (Bug 5 verification)
    expect(savedHtml.includes(' href="https://arxiv.org/css/remote-fallback.css"')).toStrictEqual(
      false,
    )
    expect(savedHtml).toContain(
      'data-htdr-original-href="https://arxiv.org/css/remote-fallback.css"',
    )

    // Verify htdr-data.js
    const savedData = await readFile(htdrDataPath, "utf8")
    expect(savedData).toContain("window.__HTDR_DATA__ =")
    expect(savedData).toContain('"title": "OvisOCR2 Technical Report"')
    expect(savedData).toContain('"ATH-MaaS"')
    expect(savedData).toContain('"Alibaba Group"')

    // Verify assets directory on disk contains canvas_0.png
    const assetsDir = join(docDir, "assets")
    const assetEntries = readdirSync(assetsDir, { withFileTypes: true }).map((e) => e.name)
    expect(assetEntries.includes("canvas_0.png")).toStrictEqual(true)

    // Verify shared assets exist
    const sharedAssetsDir = join(docDir, "shared_assets")
    const sharedEntries = readdirSync(sharedAssetsDir, { withFileTypes: true })
    expect(sharedEntries.length > 0).toStrictEqual(true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
