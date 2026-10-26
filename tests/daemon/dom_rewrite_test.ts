import { expect, test } from "vitest"
import { applySliceReplacements, rewriteDom } from "../../src/daemon/dom_rewrite.ts"

test("dom_rewrite - rewrites subresource refs with data-htdr-modified and data-htdr-original-*", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <link rel="stylesheet" href="https://arxiv.org/browse/0.3.4/css/arxiv.css">
  <link rel="icon" href="/favicon.ico">
</head>
<body>
  <img src="figures/perf.png" alt="Performance chart">
  <div style="background: url('/img/bg.png')"></div>
  <video src="media/demo.mp4"></video>
</body>
</html>`

  const assetMap = new Map<string, string>([
    ["https://arxiv.org/browse/0.3.4/css/arxiv.css", "./shared_assets/e2fc714c4e01a067.css"],
    ["https://arxiv.org/favicon.ico", "./shared_assets/fav_1234.ico"],
    ["https://arxiv.org/html/paper/figures/perf.png", "./assets/perf.png"],
    ["figures/perf.png", "./assets/perf.png"],
    ["https://arxiv.org/img/bg.png", "./assets/bg.png"],
    ["https://arxiv.org/html/paper/media/demo.mp4", "./assets/demo.mp4"],
    ["media/demo.mp4", "./assets/demo.mp4"],
  ])

  const result = await rewriteDom(html, {
    pageUrl: "https://arxiv.org/html/paper/",
    assetMap,
  })

  expect(result.modifiedCount > 0).toStrictEqual(true)

  // 1. Stylesheet
  expect(result.html).toContain('href="./shared_assets/e2fc714c4e01a067.css"')
  expect(result.html).toContain(
    'data-htdr-original-href="https://arxiv.org/browse/0.3.4/css/arxiv.css"',
  )
  expect(result.html).toContain('data-htdr-modified="true"')

  // 2. Image
  expect(result.html).toContain('src="./assets/perf.png"')
  expect(result.html).toContain('data-htdr-original-src="figures/perf.png"')

  // 3. Inline style
  expect(result.html).toContain('style="background: url(&quot;./assets/bg.png&quot;)')
  expect(result.html).toContain("data-htdr-original-style=\"background: url('/img/bg.png')\"")

  // 4. Video
  expect(result.html).toContain('src="./assets/demo.mp4"')
  expect(result.html).toContain('data-htdr-original-src="media/demo.mp4"')
})

test("dom_rewrite - Base64 data: URI handling follows Unified 8 KB rule and names without img_ prefix", async () => {
  // 1. Small data URI (<= 8 KB): should stay inline
  const smallBase64 = btoa("small image data")
  const smallDataUri = `data:image/png;base64,${smallBase64}`

  // 2. Large data URI (> 8 KB): should be extracted
  const largeBinary = new Uint8Array(9000).fill(70)
  let largeStr = ""
  for (let i = 0; i < largeBinary.length; i++) {
    largeStr += String.fromCharCode(largeBinary[i])
  }
  const largeBase64 = btoa(largeStr)
  const largeDataUri = `data:image/png;base64,${largeBase64}`

  const html = `<html><body>
    <img id="small" src="${smallDataUri}">
    <img id="large1" src="${largeDataUri}">
    <img id="large2" src="${largeDataUri}">
  </body></html>`

  const result = await rewriteDom(html, {
    pageUrl: "https://example.com/",
  })

  // Small image is untouched
  expect(result.html).toContain(`id="small" src="${smallDataUri}"`)

  // Exactly 1 extracted asset because large1 and large2 share the same content
  expect(result.extractedDataUris.length).toStrictEqual(1)
  const extracted = result.extractedDataUris[0]
  expect(extracted.ext).toStrictEqual(".png")
  // Filename is <16-hex-hash>.png, NO img_ prefix!
  expect(extracted.filename.startsWith("img_")).toStrictEqual(false)
  expect(extracted.filename).toStrictEqual(`${extracted.hash}.png`)
  expect(extracted.data.byteLength).toStrictEqual(9000)

  // In HTML, large images rewritten to ./assets/<hash>.png
  expect(result.html).toContain(`src="./assets/${extracted.filename}"`)
  expect(result.html).toContain('data-htdr-modified="true"')
  expect(result.html).toContain(`data-htdr-original-src="${largeDataUri}"`)
})

test("dom_rewrite - third-party script neutralization and lenient arXiv whitelist", async () => {
  const html = `<html>
<head>
  <!-- Inline script -->
  <script>window.tracker = 1;</script>
  <!-- Non-whitelisted tracking script -->
  <script src="https://cdn.telemetry.io/analytics.js" type="application/javascript"></script>
  <!-- Whitelisted arXiv script -->
  <script src="https://arxiv.org/browse/0.3.4/js/accordion.js"></script>
  <!-- Already injected script -->
  <script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>
</head>
<body><p>Hello</p></body>
</html>`

  const result = await rewriteDom(html, {
    pageUrl: "https://arxiv.org/html/2607.13639v1",
    scriptWhitelist: ["^https?://([^/]+\\.)?arxiv\\.org/"],
  })

  // 1. Inline script neutralized
  expect(result.html).toContain(
    `<script type="text/plain" data-htdr-modified="true" data-htdr-original-type="">window.tracker = 1;</script>`,
  )

  // 2. External tracking script neutralized (src is unchanged, so data-htdr-original-src is not added)
  expect(result.html).toContain('src="https://cdn.telemetry.io/analytics.js"')
  expect(result.html).toContain('type="text/plain"')
  expect(result.html).toContain('data-htdr-original-type="application/javascript"')
  expect(result.html).not.toContain("data-htdr-original-src=")

  // 3. Whitelisted arXiv script keeps its type intact (not neutralized to text/plain!)
  expect(result.html).toContain(
    '<script src="https://arxiv.org/browse/0.3.4/js/accordion.js"></script>',
  )

  // 4. Injected reader script remains untouched
  expect(result.html).toContain(
    '<script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>',
  )
})

test("dom_rewrite - Highwire Press metadata fill-if-missing and portable scripts injection", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Existing Title</title>
  <meta name="citation_title" content="Existing Citation Title">
</head>
<body>
  <h1>Document</h1>
</body>
</html>`

  const result = await rewriteDom(html, {
    pageUrl: "https://arxiv.org/html/2607.13639v1",
    metadata: {
      title: "Should Not Override Existing",
      authors: ["Author A", "Author B"],
      date: "2026-07-15",
      doi: "10.48550/arXiv.2607.13639",
      arxivId: "2607.13639v1",
      abstract: "A revolutionary paper on Transformers.",
    },
  })

  // 1. Existing citation_title is NOT overridden
  expect(result.html).toContain('<meta name="citation_title" content="Existing Citation Title">')
  expect(result.html.includes("Should Not Override Existing")).toStrictEqual(false)

  // 2. Missing author tags injected
  expect(result.html).toContain(
    '<meta name="citation_author" content="Author A" data-htdr-injected="true">',
  )
  expect(result.html).toContain(
    '<meta name="citation_author" content="Author B" data-htdr-injected="true">',
  )

  // 3. Missing date, doi, arxivId, abstract injected
  expect(result.html).toContain(
    '<meta name="citation_date" content="2026-07-15" data-htdr-injected="true">',
  )
  expect(result.html).toContain(
    '<meta name="citation_doi" content="10.48550/arXiv.2607.13639" data-htdr-injected="true">',
  )
  expect(result.html).toContain(
    '<meta name="citation_arxiv_id" content="2607.13639v1" data-htdr-injected="true">',
  )
  expect(result.html).toContain(
    '<meta name="citation_abstract" content="A revolutionary paper on Transformers." data-htdr-injected="true">',
  )

  // 4. Portable container scripts injected before </body>
  expect(result.html).toContain('<script src="./htdr-data.js" data-htdr-injected="true"></script>')
  expect(result.html).toContain(
    '<script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>',
  )
})

test("dom_rewrite - WHATWG edge cases: attributes with > and complex MathML", async () => {
  const html = `<!DOCTYPE html>
<html>
<head><title>Edge cases</title></head>
<body>
  <math xmlns="http://www.w3.org/1998/Math/MathML"><msup><mi>x</mi><mn>2</mn></msup></math>
  <img alt="Chart where x > 5 and y < 10" src="https://arxiv.org/perf.png" />
</body>
</html>`

  const assetMap = new Map<string, string>([["https://arxiv.org/perf.png", "./assets/perf.png"]])

  const result = await rewriteDom(html, {
    pageUrl: "https://arxiv.org/",
    assetMap,
  })

  // Verifies that > inside alt did NOT split the tag or prevent src from rewriting
  expect(result.html).toContain('alt="Chart where x > 5 and y < 10"')
  expect(result.html).toContain('src="./assets/perf.png"')
  expect(result.html).toContain('data-htdr-original-src="https://arxiv.org/perf.png"')
  expect(result.html).toContain('data-htdr-modified="true"')

  // Verifies MathML was completely untouched
  expect(result.html).toContain(
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><msup><mi>x</mi><mn>2</mn></msup></math>',
  )
})

test("dom_rewrite - multiple rewritten attributes (src, srcset, style) on single element without offset collisions", async () => {
  const html = `<!DOCTYPE html>
<html>
<head><title>Multi-attr test</title></head>
<body>
  <img src="figures/perf.png" srcset="figures/perf.png 1x, figures/perf@2x.png 2x" style="background: url('/img/bg.png')" alt="Multi-attribute test" />
</body>
</html>`

  const assetMap = new Map<string, string>([
    ["figures/perf.png", "./assets/perf.png"],
    ["figures/perf@2x.png", "./assets/perf_2x.png"],
    ["https://arxiv.org/html/paper/figures/perf.png", "./assets/perf.png"],
    ["https://arxiv.org/html/paper/figures/perf@2x.png", "./assets/perf_2x.png"],
    ["https://arxiv.org/img/bg.png", "./assets/bg.png"],
  ])

  const result = await rewriteDom(html, {
    pageUrl: "https://arxiv.org/html/paper/",
    assetMap,
  })

  // 1. All three attributes are rewritten
  expect(result.html).toContain('src="./assets/perf.png"')
  expect(result.html).toContain('data-htdr-original-src="figures/perf.png"')
  expect(result.html).toContain('srcset="./assets/perf.png 1x, ./assets/perf_2x.png 2x"')
  expect(result.html).toContain(
    'data-htdr-original-srcset="figures/perf.png 1x, figures/perf@2x.png 2x"',
  )
  expect(result.html).toContain('style="background: url(&quot;./assets/bg.png&quot;)')
  expect(result.html).toContain("data-htdr-original-style=\"background: url('/img/bg.png')\"")

  // 2. data-htdr-modified is added
  expect(result.html).toContain('data-htdr-modified="true"')

  // 3. Untouched alt attribute remains verbatim
  expect(result.html).toContain('alt="Multi-attribute test"')
})

test("dom_rewrite - applySliceReplacements safely detects overlaps and merges identical offset insertions", () => {
  const source = "0123456789"

  // 1. Normal non-overlapping replacements in arbitrary order
  const nonOverlapping = [
    { start: 7, end: 9, replacement: "SEVEN-EIGHT" },
    { start: 1, end: 3, replacement: "ONE-TWO" },
  ]
  const res1 = applySliceReplacements(source, nonOverlapping)
  expect(res1).toStrictEqual("0ONE-TWO3456SEVEN-EIGHT9")

  // 2. Merging zero-width insertions at the exact same offset
  const insertions = [
    { start: 5, end: 5, replacement: "[A]" },
    { start: 5, end: 5, replacement: "[B]" },
  ]
  const res2 = applySliceReplacements(source, insertions)
  expect(res2).toStrictEqual("01234[A][B]56789")

  // 3. Discarding overlapping range replacements to prevent text corruption
  const overlapping = [
    { start: 2, end: 6, replacement: "VALID" },
    { start: 4, end: 8, replacement: "CONFLICT" }, // overlaps [2, 6]
  ]
  const res3 = applySliceReplacements(source, overlapping)
  expect(res3).toStrictEqual("01VALID6789")
})

test("dom_rewrite - rewrites preloaded assets and noscript fallback subresources", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <link rel="preload" href="/fonts/HardingText.woff2" as="font" type="font/woff2">
  <link rel="prefetch" href="/styles/future.css" as="style">
  <noscript>
    <link rel="stylesheet" href="/fallback.css">
    <img src="/fallback.png">
  </noscript>
</head>
<body>
</body>
</html>`

  const assetMap = new Map<string, string>([
    ["https://example.com/fonts/HardingText.woff2", "./shared_assets/font123.woff2"],
    ["/fonts/HardingText.woff2", "./shared_assets/font123.woff2"],
    ["https://example.com/styles/future.css", "./shared_assets/css123.css"],
    ["/styles/future.css", "./shared_assets/css123.css"],
    ["https://example.com/fallback.css", "./shared_assets/fallback.css"],
    ["/fallback.css", "./shared_assets/fallback.css"],
    ["https://example.com/fallback.png", "./assets/fallback.png"],
    ["/fallback.png", "./assets/fallback.png"],
  ])

  const result = await rewriteDom(html, {
    pageUrl: "https://example.com/article/",
    assetMap,
  })

  // Preload & prefetch rewritten
  expect(result.html).toContain('href="./shared_assets/font123.woff2"')
  expect(result.html).toContain('data-htdr-original-href="/fonts/HardingText.woff2"')
  expect(result.html).toContain('href="./shared_assets/css123.css"')
  expect(result.html).toContain('data-htdr-original-href="/styles/future.css"')

  // Fallback inside noscript rewritten
  expect(result.html).toContain('href="./shared_assets/fallback.css"')
  expect(result.html).toContain('data-htdr-original-href="/fallback.css"')
  expect(result.html).toContain('src="./assets/fallback.png"')
  expect(result.html).toContain('data-htdr-original-src="/fallback.png"')
})
