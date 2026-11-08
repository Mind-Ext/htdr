import { expect, test } from "vitest"
import { Window } from "happy-dom"
import {
  discoverAssets,
  extractCssUrls,
  fetchAssetTwoTier,
  resolveAbsoluteUrl,
} from "../../src/connector/assets.ts"
import { computeHash16Client } from "../../src/connector/hash.ts"
import { computeHash16 } from "../../src/daemon/cas.ts"
import type { GMXmlHttpRequestOptions } from "../../src/connector/types.ts"

test("connector assets - extractCssUrls extracts valid url targets", () => {
  const css = `
    background: url("/img/bg.png");
    border-image: url('https://cdn.example.com/border.svg');
    cursor: url(icons/pointer.cur);
    mask: url("data:image/png;base64,1234");
  `
  const urls = extractCssUrls(css)
  expect(urls).toStrictEqual([
    "/img/bg.png",
    "https://cdn.example.com/border.svg",
    "icons/pointer.cur",
  ])
})

test("connector assets - resolveAbsoluteUrl handles relative, absolute, blob, and invalid schemes", () => {
  const base = "https://arxiv.org/html/2401.12345v1/"
  expect(resolveAbsoluteUrl("style.css", base)).toStrictEqual(
    "https://arxiv.org/html/2401.12345v1/style.css",
  )
  expect(resolveAbsoluteUrl("/browse/0.3.4/css/arxiv.css", base)).toStrictEqual(
    "https://arxiv.org/browse/0.3.4/css/arxiv.css",
  )
  expect(resolveAbsoluteUrl("blob:https://arxiv.org/1234-uuid", base)).toStrictEqual(
    "blob:https://arxiv.org/1234-uuid",
  )
  expect(resolveAbsoluteUrl("javascript:void(0)", base)).toStrictEqual(null)
  expect(resolveAbsoluteUrl("mailto:user@arxiv.org", base)).toStrictEqual(null)
})

test("connector assets - discoverAssets finds all stylesheets, images, media, and inline styles", () => {
  const window = new Window()
  const doc = window.document
  const baseUrl = "https://example.com/paper/"

  doc.body.innerHTML = `
    <link rel="stylesheet" href="styles/main.css">
    <link rel="icon" href="/favicon.ico">
    <img src="figures/fig1.png" srcset="figures/fig1_2x.png 2x">
    <video src="media/demo.mp4"></video>
    <div style="background-image: url('assets/texture.png')"></div>
    <script src="https://static.arxiv.org/static/design-system/latest/chrome/header.js"></script>
    <script src="https://cdn.telemetry.io/tracker.js"></script>
  `

  const assets = discoverAssets(doc.body as unknown as Element, baseUrl)
  const urls = assets.map((a) => a.url).sort()

  expect(urls).toStrictEqual([
    "https://example.com/favicon.ico",
    "https://example.com/paper/assets/texture.png",
    "https://example.com/paper/figures/fig1.png",
    "https://example.com/paper/figures/fig1_2x.png",
    "https://example.com/paper/media/demo.mp4",
    "https://example.com/paper/styles/main.css",
    "https://static.arxiv.org/static/design-system/latest/chrome/header.js",
  ])
})

test("connector assets - discoverAssets extracts preload links and noscript subresources", () => {
  const baseUrl = "https://example.com/paper/"
  const window = new Window({ url: baseUrl })
  const doc = window.document

  doc.body.innerHTML = `
    <link rel="preload" href="fonts/custom.woff2" as="font" type="font/woff2">
    <link rel="preload" href="styles/preload.css" as="style">
    <link rel="preload" href="img/hero.png" as="image">
    <noscript>
      <link rel="stylesheet" href="styles/fallback.css">
      <img src="img/fallback.png">
    </noscript>
  `

  const assets = discoverAssets(doc.body as unknown as Element, baseUrl)
  const urls = assets.map((a) => a.url).sort()

  expect(urls).toStrictEqual([
    "https://example.com/paper/fonts/custom.woff2",
    "https://example.com/paper/img/fallback.png",
    "https://example.com/paper/img/hero.png",
    "https://example.com/paper/styles/fallback.css",
    "https://example.com/paper/styles/preload.css",
  ])

  const fontAsset = assets.find((a) => a.url.includes("custom.woff2"))
  expect(fontAsset?.type).toStrictEqual("font")
  expect(fontAsset?.contentType).toStrictEqual("font/woff2")
})

test("connector hash - computeHash16Client matches daemon computeHash16 exactly", async () => {
  const testBytes = new TextEncoder().encode(
    "htdr content-addressed storage verification string 2026",
  )
  const clientHash = await computeHash16Client(testBytes)
  const daemonHash = await computeHash16(testBytes)

  expect(clientHash.length).toStrictEqual(16)
  expect(clientHash).toStrictEqual(daemonHash)
})

test("connector assets - fetchAssetTwoTier Tier 1 succeeds with fetchFn", async () => {
  const content = new TextEncoder().encode("body { margin: 0; }")
  const mockFetch: typeof fetch = (_url: string | URL | Request) => {
    return Promise.resolve(
      new Response(content, {
        status: 200,
        headers: { "Content-Type": "text/css" },
      }),
    )
  }

  const res = await fetchAssetTwoTier("https://example.com/style.css", { fetchFn: mockFetch })
  expect(res !== null).toStrictEqual(true)
  expect(res?.contentType).toStrictEqual("text/css")
  expect(new TextDecoder().decode(res?.buffer)).toStrictEqual("body { margin: 0; }")
})

test("connector assets - fetchAssetTwoTier Tier 2 falls back to GM_xmlhttpRequest on CORS/error", async () => {
  const mockFetch: typeof fetch = (_url: string | URL | Request) => {
    return Promise.reject(new TypeError("Failed to fetch (CORS block)"))
  }

  const fallbackBytes = new TextEncoder().encode("font-data-woff2")
  const mockGmXhr = (opts: GMXmlHttpRequestOptions) => {
    opts.onload?.({
      status: 200,
      statusText: "OK",
      responseHeaders: "Content-Type: font/woff2\r\n",
      response: fallbackBytes.buffer,
      responseText: "",
    })
  }

  const res = await fetchAssetTwoTier("https://cross-origin.cdn/font.woff2", {
    fetchFn: mockFetch,
    gmXhr: mockGmXhr,
  })

  expect(res !== null).toStrictEqual(true)
  expect(res?.contentType).toStrictEqual("font/woff2")
  expect(new TextDecoder().decode(res?.buffer)).toStrictEqual("font-data-woff2")
})

test("connector assets - discoverAssets discovers video[poster] as image and classifies video vs audio", () => {
  const window = new Window()
  const doc = window.document
  const baseUrl = "https://example.com/article/"

  doc.body.innerHTML = `
    <video src="clips/intro.mp4" poster="thumbs/intro.jpg"></video>
    <video poster="thumbs/multi.png">
      <source src="clips/multi.webm" type="video/webm">
    </video>
    <audio src="narration/part1.mp3"></audio>
    <audio>
      <source src="narration/part2.ogg" type="audio/ogg">
    </audio>
  `

  const assets = discoverAssets(doc.body as unknown as Element, baseUrl)
  const byUrl = new Map(assets.map((a) => [a.url, a]))

  expect(byUrl.get("https://example.com/article/thumbs/intro.jpg")?.type).toStrictEqual("image")
  expect(byUrl.get("https://example.com/article/thumbs/multi.png")?.type).toStrictEqual("image")
  expect(byUrl.get("https://example.com/article/clips/intro.mp4")?.type).toStrictEqual("video")
  expect(byUrl.get("https://example.com/article/clips/multi.webm")?.type).toStrictEqual("video")
  expect(byUrl.get("https://example.com/article/narration/part1.mp3")?.type).toStrictEqual("audio")
  expect(byUrl.get("https://example.com/article/narration/part2.ogg")?.type).toStrictEqual("audio")
})

test("connector assets - fetchAssetTwoTier enforces maxBytes via Content-Length and buffer size", async () => {
  let exceededCount = 0
  let gmCalled = false

  const headerFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(new Uint8Array(10), {
        status: 200,
        headers: { "Content-Type": "image/png", "Content-Length": "5000" },
      }),
    )

  const res1 = await fetchAssetTwoTier("https://example.com/huge.png", {
    fetchFn: headerFetch,
    gmXhr: () => {
      gmCalled = true
    },
    maxBytes: 1000,
    onExceededLimit: () => {
      exceededCount++
    },
  })
  expect(res1).toStrictEqual(null)
  expect(exceededCount).toStrictEqual(1)
  expect(gmCalled).toStrictEqual(false)

  // Also enforces when Content-Length is omitted but body exceeds maxBytes
  const bodyFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(new Uint8Array(2048), {
        status: 200,
        headers: { "Content-Type": "text/css" },
      }),
    )

  const res2 = await fetchAssetTwoTier("https://example.com/big.css", {
    fetchFn: bodyFetch,
    maxBytes: 1024,
    onExceededLimit: () => {
      exceededCount++
    },
  })
  expect(res2).toStrictEqual(null)
  expect(exceededCount).toStrictEqual(2)
})
