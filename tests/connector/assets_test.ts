import { assertEquals } from "@std/assert"
import { Window } from "happy-dom"
import {
  discoverAssets,
  extractCssUrls,
  fetchAssetTwoTier,
  resolveAbsoluteUrl,
} from "../../src/connector/assets.ts"
import { computeHash16Client } from "../../src/connector/hash.ts"
import { computeHash16 } from "../../src/daemon/cas.ts"
import type {
  GMXmlHttpRequestFunction,
  GMXmlHttpRequestOptions,
} from "../../src/connector/types.ts"

Deno.test("connector assets - extractCssUrls extracts valid url targets", () => {
  const css = `
    background: url("/img/bg.png");
    border-image: url('https://cdn.example.com/border.svg');
    cursor: url(icons/pointer.cur);
    mask: url("data:image/png;base64,1234");
  `
  const urls = extractCssUrls(css)
  assertEquals(urls, ["/img/bg.png", "https://cdn.example.com/border.svg", "icons/pointer.cur"])
})

Deno.test(
  "connector assets - resolveAbsoluteUrl handles relative, absolute, blob, and invalid schemes",
  () => {
    const base = "https://arxiv.org/html/2401.12345v1/"
    assertEquals(
      resolveAbsoluteUrl("style.css", base),
      "https://arxiv.org/html/2401.12345v1/style.css",
    )
    assertEquals(
      resolveAbsoluteUrl("/browse/0.3.4/css/arxiv.css", base),
      "https://arxiv.org/browse/0.3.4/css/arxiv.css",
    )
    assertEquals(
      resolveAbsoluteUrl("blob:https://arxiv.org/1234-uuid", base),
      "blob:https://arxiv.org/1234-uuid",
    )
    assertEquals(resolveAbsoluteUrl("javascript:void(0)", base), null)
    assertEquals(resolveAbsoluteUrl("mailto:user@arxiv.org", base), null)
  },
)

Deno.test(
  "connector assets - discoverAssets finds all stylesheets, images, media, and inline styles",
  () => {
    const window = new Window()
    const doc = window.document
    const baseUrl = "https://example.com/paper/"

    doc.body.innerHTML = `
    <link rel="stylesheet" href="styles/main.css">
    <link rel="icon" href="/favicon.ico">
    <img src="figures/fig1.png" srcset="figures/fig1_2x.png 2x">
    <video src="media/demo.mp4"></video>
    <div style="background-image: url('assets/texture.png')"></div>
  `

    const assets = discoverAssets(doc.body as unknown as Element, baseUrl)
    const urls = assets.map((a) => a.url).sort()

    assertEquals(urls, [
      "https://example.com/favicon.ico",
      "https://example.com/paper/assets/texture.png",
      "https://example.com/paper/figures/fig1.png",
      "https://example.com/paper/figures/fig1_2x.png",
      "https://example.com/paper/media/demo.mp4",
      "https://example.com/paper/styles/main.css",
    ])
  },
)

Deno.test("connector hash - computeHash16Client matches daemon computeHash16 exactly", async () => {
  const testBytes = new TextEncoder().encode(
    "htdr content-addressed storage verification string 2026",
  )
  const clientHash = await computeHash16Client(testBytes)
  const daemonHash = await computeHash16(testBytes)

  assertEquals(clientHash.length, 16)
  assertEquals(clientHash, daemonHash)
})

Deno.test("connector assets - fetchAssetTwoTier Tier 1 succeeds with fetchFn", async () => {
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
  assertEquals(res !== null, true)
  assertEquals(res?.contentType, "text/css")
  assertEquals(new TextDecoder().decode(res?.buffer), "body { margin: 0; }")
})

Deno.test(
  "connector assets - fetchAssetTwoTier Tier 2 falls back to GM_xmlhttpRequest on CORS/error",
  async () => {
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
      gmXhr: mockGmXhr as unknown as GMXmlHttpRequestFunction,
    })

    assertEquals(res !== null, true)
    assertEquals(res?.contentType, "font/woff2")
    assertEquals(new TextDecoder().decode(res?.buffer), "font-data-woff2")
  },
)
