import { expect, test } from "vitest"
import {
  applySliceReplacements,
  isSameDocumentAnchor,
  rewriteDom,
} from "../../src/daemon/dom_rewrite.ts"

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

test("dom_rewrite - in-page citation and section anchors rewritten to relative #hash", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <title>Nature Article</title>
  <link rel="canonical" href="https://www.nature.com/articles/s41467-025-67785-3">
</head>
<body>
  <p>Citation 1: <a href="/articles/s41467-025-67785-3#ref-CR1">1</a></p>
  <p>Citation 2 (absolute): <a href="https://www.nature.com/articles/s41467-025-67785-3#ref-CR2">2</a></p>
  <p>Citation 3 (already fragment): <a href="#ref-CR3">3</a></p>
  <p>Figure 1: <a href="/articles/s41467-025-67785-3#Fig1">Fig 1</a></p>
  <p>External figure page: <a href="/articles/s41467-025-67785-3/figures/1">Full size</a></p>
  <p>External DOI: <a href="https://doi.org/10.1038/s41467-025-67785-3">DOI</a></p>
  <p>Protocol link: <a href="mailto:author@example.com">Contact</a></p>
</body>
</html>`

  const result = await rewriteDom(html, {
    pageUrl: "https://www.nature.com/articles/s41467-025-67785-3",
    metadata: {
      canonicalUrl: "https://www.nature.com/articles/s41467-025-67785-3",
    },
  })

  // 1. Root-relative anchor rewritten to fragment
  expect(result.html).toContain(
    '<a href="#ref-CR1" data-htdr-original-href="/articles/s41467-025-67785-3#ref-CR1" data-htdr-modified="true">1</a>',
  )

  // 2. Full absolute URL anchor matching page rewritten to fragment
  expect(result.html).toContain(
    '<a href="#ref-CR2" data-htdr-original-href="https://www.nature.com/articles/s41467-025-67785-3#ref-CR2" data-htdr-modified="true">2</a>',
  )

  // 3. Existing fragment anchor stays untouched
  expect(result.html).toContain('<a href="#ref-CR3">3</a>')
  expect(result.html).not.toContain('data-htdr-original-href="#ref-CR3"')

  // 4. In-page figure anchor rewritten to fragment
  expect(result.html).toContain(
    '<a href="#Fig1" data-htdr-original-href="/articles/s41467-025-67785-3#Fig1" data-htdr-modified="true">Fig 1</a>',
  )

  // 5. External figure page (different pathname) rewritten to absolute URL
  expect(result.html).toContain(
    '<a href="https://www.nature.com/articles/s41467-025-67785-3/figures/1" data-htdr-original-href="/articles/s41467-025-67785-3/figures/1" data-htdr-modified="true">Full size</a>',
  )

  // 6. External absolute link untouched
  expect(result.html).toContain('<a href="https://doi.org/10.1038/s41467-025-67785-3">DOI</a>')

  // 7. Mailto link untouched
  expect(result.html).toContain('<a href="mailto:author@example.com">Contact</a>')
})

test("isSameDocumentAnchor - unit coverage for all matching and boundary cases", () => {
  const pageUrl = new URL("https://example.com/articles/paper?v=1")
  const canonicalUrl = new URL("https://example.com/canonical/paper")
  const baseUrls = [pageUrl, canonicalUrl]

  // 1. No hash -> false
  expect(
    isSameDocumentAnchor(new URL("https://example.com/articles/paper?v=1"), baseUrls),
  ).toStrictEqual(false)

  // 2. Matches pageUrl with exact hash and query -> true
  expect(
    isSameDocumentAnchor(new URL("https://example.com/articles/paper?v=1#sec1"), baseUrls),
  ).toStrictEqual(true)

  // 3. Matches canonicalUrl (differing path) -> true
  expect(
    isSameDocumentAnchor(new URL("https://example.com/canonical/paper#ref1"), baseUrls),
  ).toStrictEqual(true)

  // 4. Trailing slash variations (/articles/paper/ vs /articles/paper) -> true
  expect(
    isSameDocumentAnchor(new URL("https://example.com/articles/paper/?v=1#sec1"), baseUrls),
  ).toStrictEqual(true)

  // 5. Different origin -> false
  expect(
    isSameDocumentAnchor(new URL("https://other.com/articles/paper?v=1#sec1"), baseUrls),
  ).toStrictEqual(false)

  // 6. Protocol-relative on same host resolves to same origin -> true
  const protoRel = new URL("//example.com/canonical/paper#ref1", "https://example.com")
  expect(isSameDocumentAnchor(protoRel, baseUrls)).toStrictEqual(true)

  // 7. Strict query mismatch in both directions -> false
  // Link has query, base does not
  expect(
    isSameDocumentAnchor(
      new URL("https://example.com/canonical/paper?tracking=true#ref1"),
      baseUrls,
    ),
  ).toStrictEqual(false)
  // Base has query, link does not
  expect(
    isSameDocumentAnchor(new URL("https://example.com/articles/paper#sec1"), baseUrls),
  ).toStrictEqual(false)

  // 8. Non-HTTP scheme (file://) support -> true for same file anchor
  const fileBase = [new URL("file:///tmp/doc/index.html")]
  expect(isSameDocumentAnchor(new URL("file:///tmp/doc/index.html#sec1"), fileBase)).toStrictEqual(
    true,
  )
  expect(isSameDocumentAnchor(new URL("file:///tmp/doc/other.html#sec1"), fileBase)).toStrictEqual(
    false,
  )
})

test("dom_rewrite - relative canonical URL extracted from HTML handles differing pageUrl and query-routed links", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <!-- Relative canonical link in HTML -->
  <link rel="canonical" href="/canonical-article">
</head>
<body>
  <a href="/canonical-article#cite1">Cite 1</a>
  <a href="/other-article#cite2">Cite 2</a>
</body>
</html>`

  // pageUrl has tracking parameters and different pathname, but HTML has relative canonical URL
  const result = await rewriteDom(html, {
    pageUrl: "https://example.com/tracked/article?utm_source=twitter",
  })

  // 1. Anchor matching canonical URL rewritten to fragment
  expect(result.html).toContain(
    '<a href="#cite1" data-htdr-original-href="/canonical-article#cite1" data-htdr-modified="true">Cite 1</a>',
  )

  // 2. Anchor pointing to another article absolutized
  expect(result.html).toContain(
    '<a href="https://example.com/other-article#cite2" data-htdr-original-href="/other-article#cite2" data-htdr-modified="true">Cite 2</a>',
  )
})

test("dom_rewrite - strict query comparison for query-routed pages", async () => {
  const html = `<!DOCTYPE html>
<html><body>
  <a id="same" href="/view.php?id=1#sec">Same view</a>
  <a id="diff" href="/view.php?id=2#sec">Different view</a>
  <a id="top" href="/view.php#top">Index top</a>
</body></html>`

  const result = await rewriteDom(html, {
    pageUrl: "https://example.com/view.php?id=1",
  })

  // 1. Same query param -> in-page anchor
  expect(result.html).toContain(
    '<a id="same" href="#sec" data-htdr-original-href="/view.php?id=1#sec" data-htdr-modified="true">Same view</a>',
  )

  // 2. Different query param -> external absolute link
  expect(result.html).toContain(
    '<a id="diff" href="https://example.com/view.php?id=2#sec" data-htdr-original-href="/view.php?id=2#sec" data-htdr-modified="true">Different view</a>',
  )

  // 3. Missing query param -> external absolute link
  expect(result.html).toContain(
    '<a id="top" href="https://example.com/view.php#top" data-htdr-original-href="/view.php#top" data-htdr-modified="true">Index top</a>',
  )
})

test("dom_rewrite - non-HTTP pageUrl does not absolutize relative hyperlinks, and absolute links with hashes avoid assetMap corruption", async () => {
  // 1. Non-HTTP pageUrl (file:///...)
  const fileHtml = `<html><body>
    <a href="other.html">Relative Page</a>
    <a href="file:///tmp/doc/index.html#sec1">Same file anchor</a>
  </body></html>`

  const fileResult = await rewriteDom(fileHtml, {
    pageUrl: "file:///tmp/doc/index.html",
  })

  // Relative link is untouched (NOT rewritten to file:///tmp/doc/other.html)
  expect(fileResult.html).toContain('<a href="other.html">Relative Page</a>')
  expect(fileResult.html).not.toContain('href="file:///tmp/doc/other.html"')

  // Same document anchor is still rewritten to fragment
  expect(fileResult.html).toContain(
    '<a href="#sec1" data-htdr-original-href="file:///tmp/doc/index.html#sec1" data-htdr-modified="true">Same file anchor</a>',
  )

  // 2. Absolute link with hash does not get corrupted or stripped of fragment by assetMap
  const assetMap = new Map<string, string>([
    ["https://cdn.example.com/paper.pdf", "./assets/paper.pdf"],
  ])
  const httpHtml = `<html><body>
    <a href="https://cdn.example.com/paper.pdf#page=3">External PDF Page 3</a>
  </body></html>`

  const httpResult = await rewriteDom(httpHtml, {
    pageUrl: "https://example.com/doc",
    assetMap,
  })

  // Absolute external link is untouched; does NOT become ./assets/paper.pdf and does NOT lose #page=3
  expect(httpResult.html).toContain(
    '<a href="https://cdn.example.com/paper.pdf#page=3">External PDF Page 3</a>',
  )
  expect(httpResult.html).not.toContain("./assets/paper.pdf")
})

test("dom_rewrite - resolves links and subresources against <base href> and neutralizes active base href", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <base href="https://example.com/site/paper/" target="_blank">
  <title>Paper with Base</title>
</head>
<body>
  <a id="cite" href="paper#ref1">Citation 1</a>
  <a id="other" href="other-paper#sec2">Other Paper</a>
  <img src="figures/fig1.png" alt="Figure 1">
</body>
</html>`

  const assetMap = new Map<string, string>([
    ["https://example.com/site/paper/figures/fig1.png", "./assets/fig1.png"],
  ])

  const result = await rewriteDom(html, {
    pageUrl: "https://example.com/site/paper/paper",
    assetMap,
  })

  // 1. <base href="..."> is neutralized to prevent offline URL hijacking, keeping target="_blank"
  expect(result.html).toContain(
    '<base data-htdr-original-href="https://example.com/site/paper/" target="_blank" data-htdr-modified="true">',
  )
  expect(result.html).not.toContain("<base href=")

  // 2. Relative link resolves against base href and matches same-document anchor -> rewritten to fragment
  expect(result.html).toContain(
    '<a id="cite" href="#ref1" data-htdr-original-href="paper#ref1" data-htdr-modified="true">Citation 1</a>',
  )

  // 3. Out-of-document link resolves against base href and is absolutized
  expect(result.html).toContain(
    '<a id="other" href="https://example.com/site/paper/other-paper#sec2" data-htdr-original-href="other-paper#sec2" data-htdr-modified="true">Other Paper</a>',
  )

  // 4. Subresource resolved against base href and found in assetMap
  expect(result.html).toContain('src="./assets/fig1.png" data-htdr-original-src="figures/fig1.png"')

  // 5. Base without href (e.g. <base target="_blank"> only) is untouched
  const noHrefHtml = `<html><head><base target="_blank"></head><body><p>Hello</p></body></html>`
  const noHrefResult = await rewriteDom(noHrefHtml, { pageUrl: "https://example.com/doc" })
  expect(noHrefResult.html).toContain('<base target="_blank">')
  expect(noHrefResult.html).not.toContain("data-htdr-original-href")
})

test("dom_rewrite - rewrites video[poster] and marks skipped external media with data-htdr-external", async () => {
  const html = `<!DOCTYPE html>
<html>
<body>
  <video id="v-archived" poster="thumbs/p1.png" src="media/local.mp4"></video>
  <video id="v-skipped" poster="thumbs/p2.png" src="media/huge.mp4"></video>
  <video id="v-source-skipped">
    <source src="/streams/clip.webm" type="video/webm">
  </video>
  <audio id="a-skipped" src="https://cdn.example.com/talk.mp3"></audio>
</body>
</html>`

  const assetMap = new Map<string, string>([
    ["https://example.com/paper/thumbs/p1.png", "./assets/p1.png"],
    ["https://example.com/paper/thumbs/p2.png", "./assets/p2.png"],
    ["https://example.com/paper/media/local.mp4", "./assets/local.mp4"],
  ])

  const result = await rewriteDom(html, {
    pageUrl: "https://example.com/paper/",
    assetMap,
  })

  // 1. Archived video has both poster and src rewritten locally, and is NOT marked external
  expect(result.html).toContain(
    '<video id="v-archived" poster="./assets/p1.png" data-htdr-original-poster="thumbs/p1.png" src="./assets/local.mp4" data-htdr-original-src="media/local.mp4" data-htdr-modified="true"></video>',
  )

  // 2. Skipped video has poster rewritten locally, relative src resolved to external URL, and data-htdr-external="true"
  expect(result.html).toContain(
    '<video id="v-skipped" poster="./assets/p2.png" data-htdr-original-poster="thumbs/p2.png" src="https://example.com/paper/media/huge.mp4" data-htdr-original-src="media/huge.mp4" data-htdr-external="true" data-htdr-modified="true"></video>',
  )

  // 3. Video with skipped child <source> gets data-htdr-external="true" on both <video> and <source>
  expect(result.html).toContain(
    '<video id="v-source-skipped" data-htdr-external="true" data-htdr-modified="true">',
  )
  expect(result.html).toContain(
    '<source src="https://example.com/streams/clip.webm" data-htdr-original-src="/streams/clip.webm" type="video/webm" data-htdr-external="true" data-htdr-modified="true">',
  )

  // 4. Skipped audio with absolute URL keeps src and gets data-htdr-external="true"
  expect(result.html).toContain(
    '<audio id="a-skipped" src="https://cdn.example.com/talk.mp3" data-htdr-external="true" data-htdr-modified="true"></audio>',
  )

  // 5. Video with blob: src and external fallback <source> strips blob: src and still marks <video> external
  const blobFallbackHtml = `<html><body><video id="v-blob-fallback" src="blob:https://example.com/uuid"><source src="https://example.com/fallback.mp4"></video></body></html>`
  const blobFallbackRes = await rewriteDom(blobFallbackHtml, {
    pageUrl: "https://example.com/paper/",
  })
  expect(blobFallbackRes.html).toContain(
    '<video id="v-blob-fallback" data-htdr-original-src="blob:https://example.com/uuid" data-htdr-blob-skipped="true" data-htdr-external="true" data-htdr-modified="true">',
  )
})

test("rewriteDom does not inject duplicate citation_author tags when page already has them", async () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta name="citation_author" content="Doe, Jane">
  <meta name="citation_author" content="Smith, John">
</head>
<body><p>Paper</p></body>
</html>`

  const result = await rewriteDom(html, {
    pageUrl: "https://arxiv.org/abs/2401.00001",
    metadata: {
      authors: ["Jane Doe", "John Smith"],
    },
  })

  expect(result.html).toContain('<meta name="citation_author" content="Doe, Jane">')
  expect(result.html).not.toContain(
    '<meta name="citation_author" content="Jane Doe" data-htdr-injected="true">',
  )
  expect(result.html).not.toContain(
    '<meta name="citation_author" content="John Smith" data-htdr-injected="true">',
  )

  // Partial existing list also blocks synthetic injection (existing page tags remain authoritative)
  const partialHtml = `<!DOCTYPE html>
<html>
<head>
  <meta name="citation_author" content="Doe, Jane">
</head>
<body><p>Paper</p></body>
</html>`
  const partialResult = await rewriteDom(partialHtml, {
    pageUrl: "https://arxiv.org/abs/2401.00001",
    metadata: {
      authors: ["Jane Doe", "John Smith"],
    },
  })
  expect(partialResult.html).toContain('<meta name="citation_author" content="Doe, Jane">')
  expect(partialResult.html).not.toContain(
    '<meta name="citation_author" content="Jane Doe" data-htdr-injected="true">',
  )
  expect(partialResult.html).not.toContain(
    '<meta name="citation_author" content="John Smith" data-htdr-injected="true">',
  )
})
