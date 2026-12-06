import { initializeLibrary } from "../../src/daemon/init.ts"
import { readdirSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { Window } from "happy-dom"
import { createApp } from "../../src/daemon/server.ts"
import { captureAndIngest, setCachedDaemonUrl } from "../../src/connector/pipeline.ts"
import type { IngestSuccessResponse } from "../../src/shared/types.ts"

test("connector pipeline - end-to-end capture and ingest into real daemon", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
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
      <link rel="canonical" href="https://arxiv.org/html/previous-paper">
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
        <figure>
          <figcaption>
            <p>Caption preview</p>
            <button type="button" id="expand-caption">See more</button>
          </figcaption>
        </figure>
        <figure><figcaption>
          <button type="button" class="figure-viewer">Open in figure viewer</button>
        </figcaption></figure>
        <figure><figcaption>
          <button type="button" class="figure-viewer">Expand Figure</button>
        </figcaption></figure>
        <figure><figcaption>
          <button type="button" class="figure-viewer">Expand Image</button>
        </figcaption></figure>
        <figure><figcaption>
          <button type="button" class="figure-viewer">View all</button>
        </figcaption></figure>
        <figure><figcaption>
          <a href="#viewer"><button type="button" class="figure-viewer">See more</button></a>
        </figcaption></figure>
        <figure id="supplementary-table">
          <figcaption>Supplementary table caption</figcaption>
          <table><tbody><tr><td>Supplementary data</td></tr></tbody></table>
          <button type="button" id="expand-table" aria-controls="supplementary-table"
            aria-expanded="false">Expand for more</button>
        </figure>
      </article>
      <footer class="arxiv-footer">Funder logos and disclaimer</footer>
    `

    // Populate user dynamic state
    const input = doc.getElementById("note-input") as unknown as HTMLInputElement
    input.value = "Interesting architecture details"

    const captionButton = doc.getElementById("expand-caption")!
    Object.defineProperty(captionButton, "getClientRects", { value: () => [{}] })
    captionButton.addEventListener("click", () => {
      const caption = captionButton.closest("figcaption")!
      caption.setAttribute("aria-busy", "true")
      caption.querySelector("p")!.textContent = "A first chunk of caption text"
      setTimeout(() => {
        caption.innerHTML = "<p>Full figure caption</p>"
        caption.removeAttribute("aria-busy")
      }, 300)
    })
    const tableButton = doc.getElementById("expand-table")!
    Object.defineProperty(tableButton, "getClientRects", { value: () => [{}] })
    tableButton.addEventListener("click", () => {
      const row = doc.createElement("tr")
      const cell = doc.createElement("td")
      cell.textContent = "Revealed table row"
      row.appendChild(cell)
      doc.querySelector("#supplementary-table tbody")!.appendChild(row)
    })
    const viewerClicks: string[] = []
    for (const button of doc.querySelectorAll(".figure-viewer")) {
      Object.defineProperty(button, "getClientRects", { value: () => [{}] })
      button.addEventListener("click", () => viewerClicks.push(button.textContent))
    }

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
        omitCanonical: true,
        onProgress: (status) => progressUpdates.push(status),
      })
    } finally {
      globalThis.fetch = originalFetch
    }

    expect(result.success).toStrictEqual(true)
    expect(result.docId).toStrictEqual("arxiv.org_html_2607.13639v1")
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://arxiv.org/html/previous-paper",
    )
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
    expect(savedHtml).toContain("<figcaption><p>Full figure caption</p></figcaption>")
    expect(savedHtml).toContain("<td>Revealed table row</td>")
    expect(viewerClicks).toEqual([])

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

test("connector pipeline - Tier 1 arXiv E2E: recursive @import layer(), whitelisted scripts, natural figure names, and zero-404 reader audit", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-arxiv-e2e-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })
    const window = new Window()
    const doc = window.document
    const paperUrl = "https://arxiv.org/html/2607.13639v1"

    doc.head.innerHTML = `
      <title>OvisOCR2 Technical Report</title>
      <link rel="stylesheet" href="/static/browse/0.3.4/css/arxiv-html-papers-20260823.css" type="text/css">
      <link rel="preload" as="font" href="/static/browse/0.3.4/fonts/STIXTwoMath-Regular.woff2">
      <script src="/static/browse/0.3.4/js/arxiv-html-papers-20260131.js"></script>
      <link rel="icon" type="image/png" sizes="32x32" href="/static/browse/0.3.4/images/icons/favicon-32x32.png">
      <link rel="manifest" href="/static/browse/0.3.4/images/icons/site.webmanifest">
      <script type="module" src="http://127.0.0.1:5173/__vite-plugin-monkey.entry.js"></script>
      <style>
        @font-face {
          font-family: Inline;
          src: url("/fonts/unavailable.woff2"), url("/fonts/inline") format("opentype");
        }
      </style>
    `

    doc.body.innerHTML = `
      <header class="ds-site-header">Site navigation</header>
      <article class="ltx_document">
        <a href="/abs/2607.13639v1" title="Back to abstract page">Back to Abstract</a>
        <a href="/pdf/2607.13639v1" title="Download PDF">Download PDF</a>
        <h1 class="ltx_title">OvisOCR2 Technical Report</h1>
        <figure id="S0.F1" class="ltx_figure">
          <img src="2607.13639v1/figures/performance.png" width="419" height="290" alt="Refer to caption">
        </figure>
        <figure id="S2.F2" class="ltx_figure">
          <img src="2607.13639v1/figures/data_pipeline.png" width="419" height="438" alt="Refer to caption">
        </figure>
        <figure id="S3.F3" class="ltx_figure">
          <object type="image/svg+xml" data="2607.13639v1/training_pipeline.svg" width="476" height="191"></object>
        </figure>
        <a href="#S0.F1" class="ltx_ref">Figure 1</a>
        <a href="./2607.13639v1/__stdout.txt" class="ltx_ref">view the build logs</a>
      </article>
    `

    const wrapperCss = `@import "/static/browse/0.3.4/css/ar5iv.0.9.1.min.css" layer(ar5iv);
@import "/static/browse/0.3.4/css/arxiv-html-papers-theme-20260807.css" layer(arxiv-theme);
@layer ar5iv, arxiv-theme;`

    const ar5ivCss = `@font-face {
  font-family: "STIX Two Math";
  src: url("../fonts/STIXTwoMath-Regular.woff2?v=3") format("woff2"),
       url("../fonts/STIXTwoMath-Regular.woff"),
       url("../fonts/legacy?version=1") format("opentype");
}
.ltx_document { max-width: 800px; }`

    const themeCss = `html[data-theme="light"] { background: #ffffff; }`
    const fontBytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x11, 0x22, 0x33, 0x44])
    const inlineFontBytes = new Uint8Array(9500)
    inlineFontBytes.set([0x4f, 0x54, 0x54, 0x4f])
    const faviconBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03, 0x04])
    const arxivPaperJs = `function toggleReadingMode() { return true; }`

    // Document-specific figures (> 8 KB)
    const perfPngBytes = new Uint8Array(9500).fill(0x89)
    const dataPipelinePngBytes = new Uint8Array(9600).fill(0x50)
    const trainingSvgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${"<rect width='10' height='10'/>".repeat(350)}</svg>`
    const trainingSvgBytes = new TextEncoder().encode(trainingSvgText)

    const remoteOriginAssets: Record<string, { body: BodyInit; contentType: string }> = {
      "https://arxiv.org/static/browse/0.3.4/css/arxiv-html-papers-20260823.css": {
        body: wrapperCss,
        contentType: "text/css",
      },
      "https://arxiv.org/static/browse/0.3.4/css/ar5iv.0.9.1.min.css": {
        body: ar5ivCss,
        contentType: "text/css",
      },
      "https://arxiv.org/static/browse/0.3.4/css/arxiv-html-papers-theme-20260807.css": {
        body: themeCss,
        contentType: "text/css",
      },
      "https://arxiv.org/static/browse/0.3.4/fonts/STIXTwoMath-Regular.woff2": {
        body: fontBytes,
        contentType: "font/woff2",
      },
      "https://arxiv.org/fonts/inline": {
        body: inlineFontBytes,
        contentType: "application/octet-stream",
      },
      "https://arxiv.org/static/browse/0.3.4/js/arxiv-html-papers-20260131.js": {
        body: arxivPaperJs,
        contentType: "application/javascript",
      },
      "https://arxiv.org/static/browse/0.3.4/images/icons/favicon-32x32.png": {
        body: faviconBytes,
        contentType: "image/png",
      },
      "https://arxiv.org/html/2607.13639v1/figures/performance.png": {
        body: perfPngBytes,
        contentType: "image/png",
      },
      "https://arxiv.org/html/2607.13639v1/figures/data_pipeline.png": {
        body: dataPipelinePngBytes,
        contentType: "image/png",
      },
      "https://arxiv.org/html/2607.13639v1/training_pipeline.svg": {
        body: trainingSvgBytes,
        contentType: "image/svg+xml",
      },
    }

    const requestedUrls = new Set<string>()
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
        return await app.request(new Request(urlStr, init))
      }

      requestedUrls.add(urlStr)
      const remote = remoteOriginAssets[urlStr]
      if (remote) {
        return new Response(remote.body, {
          status: 200,
          headers: { "Content-Type": remote.contentType },
        })
      }

      return new Response("Not found: " + urlStr, { status: 404 })
    }

    const originalFetch = globalThis.fetch
    globalThis.fetch = mockFetch

    let result: IngestSuccessResponse
    try {
      result = await captureAndIngest({
        doc: doc as unknown as Document,
        url: paperUrl,
        daemonUrl: "http://127.0.0.1:23742",
        fetchFn: mockFetch,
        autoRedirect: false,
      })
    } finally {
      globalThis.fetch = originalFetch
    }

    expect(result.success).toStrictEqual(true)
    expect(result.docId).toStrictEqual("arxiv.org_html_2607.13639v1")
    expect([...requestedUrls].filter((url) => url.startsWith("https://arxiv.org/fonts/"))).toEqual([
      "https://arxiv.org/fonts/unavailable.woff2",
      "https://arxiv.org/fonts/inline",
    ])
    expect(requestedUrls).not.toContain(
      "https://arxiv.org/static/browse/0.3.4/fonts/STIXTwoMath-Regular.woff",
    )
    expect(requestedUrls).not.toContain(
      "https://arxiv.org/static/browse/0.3.4/fonts/STIXTwoMath-Regular.woff2?v=3",
    )
    expect(requestedUrls).not.toContain(
      "https://arxiv.org/static/browse/0.3.4/fonts/legacy?version=1",
    )

    const docDir = join(tmpDir, "documents", result.docId)
    const assetsNames = readdirSync(join(docDir, "assets")).sort()

    // 1. Natural filenames preserved (NOT "asset.png" / "<hash>_asset.png")
    expect(assetsNames).toStrictEqual([
      "data_pipeline.png",
      "performance.png",
      "training_pipeline.svg",
    ])

    // 2. Fetch the archived reader page from the Hono daemon and run a Zero-404 Subresource Audit
    const readerPageUrl = result.readerUrl
    const readerRes = await app.request(readerPageUrl)
    expect(readerRes.status).toStrictEqual(200)
    const readerHtml = await readerRes.text()
    const inlineFontPath = readerHtml.match(/url\("(\.\/shared_assets\/[a-f0-9]+\.otf)"\)/)?.[1]
    expect(inlineFontPath).toBeDefined()
    const inlineFontRes = await app.request(new URL(inlineFontPath!, readerPageUrl).href)
    expect(inlineFontRes.status).toBe(200)
    expect(inlineFontRes.headers.get("content-type")).toBe("font/otf")
    expect(new Uint8Array(await inlineFontRes.arrayBuffer())).toEqual(inlineFontBytes)

    // Pruned elements are absent
    expect(readerHtml.includes("__vite-plugin-monkey")).toStrictEqual(false)
    expect(readerHtml.includes("site.webmanifest")).toStrictEqual(false)

    // Relative hyperlinks (<a href>) resolved to https://arxiv.org/... while #anchor links stay intact
    expect(readerHtml).toContain(
      'href="https://arxiv.org/abs/2607.13639v1" data-htdr-original-href="/abs/2607.13639v1"',
    )
    expect(readerHtml).toContain(
      'href="https://arxiv.org/pdf/2607.13639v1" data-htdr-original-href="/pdf/2607.13639v1"',
    )
    expect(readerHtml).toContain(
      'href="https://arxiv.org/html/2607.13639v1/__stdout.txt" data-htdr-original-href="./2607.13639v1/__stdout.txt"',
    )
    expect(readerHtml).toContain('href="#S0.F1"')

    // Parse reader HTML and verify EVERY subresource (stylesheets, scripts, images, objects, and nested CSS @imports/fonts)
    const readerWin = new Window()
    readerWin.document.write(readerHtml)
    const rDoc = readerWin.document

    const subresourceUrls = new Set<string>()
    rDoc.querySelectorAll("link[href], img[src], object[data], script[src]").forEach((el) => {
      if (el.tagName.toLowerCase() === "script" && el.getAttribute("type") === "text/plain") {
        return
      }
      const raw = el.getAttribute("href") || el.getAttribute("src") || el.getAttribute("data") || ""
      if (raw && !raw.startsWith("data:")) {
        subresourceUrls.add(new URL(raw, readerPageUrl).href)
      }
    })

    // Walk all subresources (and recursively walk any CSS @import and url(...) inside served stylesheets)
    const queue = Array.from(subresourceUrls)
    const visited = new Set<string>()

    while (queue.length > 0) {
      const targetUrl = queue.shift()!
      if (visited.has(targetUrl)) continue
      visited.add(targetUrl)

      // Every active subresource must be served locally from http://127.0.0.1:23742 with HTTP 200
      expect(targetUrl.startsWith("http://127.0.0.1:23742/")).toStrictEqual(true)
      const subRes = await app.request(targetUrl)
      expect(subRes.status, `Expected 200 OK for ${targetUrl}`).toStrictEqual(200)

      if (targetUrl.endsWith(".css")) {
        const cssBody = await subRes.text()
        const withoutComments = cssBody.replace(/\/\*[\s\S]*?\*\//g, "")
        const urlMatches = withoutComments.matchAll(/url\(\s*['"]?([^)'"]+)['"]?\s*\)/gi)
        for (const m of urlMatches) {
          const nestedRaw = m[1].trim()
          if (nestedRaw && !nestedRaw.startsWith("data:") && !nestedRaw.startsWith("#")) {
            const nestedAbs = new URL(nestedRaw, targetUrl).href
            queue.push(nestedAbs)
          }
        }
      }
    }

    // Ensure our recursive audit verified the wrapper CSS, both @imported layer CSS files, the nested font, and the whitelisted script
    expect(visited.size >= 9).toStrictEqual(true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("connector pipeline - auto-discovers active daemon on shifted fallback port", async () => {
  const window = new Window()
  const doc = window.document
  doc.head.innerHTML = "<title>Test Paper</title>"
  doc.body.innerHTML = "<article><h1>Test Paper</h1></article>"

  const requestedUrls: string[] = []

  const mockFetch: typeof fetch = async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    requestedUrls.push(url)

    // Port 23742 is offline
    if (url === "http://127.0.0.1:23742/api/health") {
      throw new Error("Connection refused")
    }

    // Port 23743 has active htdr daemon
    if (url === "http://127.0.0.1:23743/api/health") {
      return new Response(JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/tmp" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }

    if (url === "http://127.0.0.1:23743/api/preflight") {
      return new Response(JSON.stringify({ missingHashes: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }

    if (url === "http://127.0.0.1:23743/api/ingest") {
      return new Response(
        JSON.stringify({ success: true, docId: "doc_test_123", readerUrl: "/read/doc_test_123/" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }

    if (url.endsWith("/api/health")) {
      return new Response("Not found", { status: 404 })
    }

    return new Response(new Uint8Array(0), { status: 200 })
  }

  setCachedDaemonUrl(null)
  try {
    const res = await captureAndIngest({
      doc: doc as unknown as Document,
      url: "https://example.com/paper.html",
      fetchFn: mockFetch,
      autoRedirect: false,
    })

    expect(res.success).toStrictEqual(true)
    expect(res.docId).toStrictEqual("doc_test_123")
    expect(requestedUrls).toContain("http://127.0.0.1:23743/api/preflight")
    expect(requestedUrls).toContain("http://127.0.0.1:23743/api/ingest")

    // Second capture verifies cached daemon URL probe without rescan
    const secondReqs: string[] = []
    await captureAndIngest({
      doc: doc as unknown as Document,
      url: "https://example.com/paper2.html",
      fetchFn: async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        secondReqs.push(u)
        return mockFetch(input, init)
      },
      autoRedirect: false,
    })
    const healthProbes = secondReqs.filter((u) => u.endsWith("/api/health"))
    expect(healthProbes).toStrictEqual(["http://127.0.0.1:23743/api/health"])
  } finally {
    setCachedDaemonUrl(null)
  }
})
