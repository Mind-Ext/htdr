/**
 * Subresource asset discovery and Two-Tier Asset Fetch (native cache-first fetch + GM_xmlhttpRequest fallback).
 */

import {
  MAX_FONT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_OTHER_ASSET_BYTES,
  MAX_STYLESHEET_BYTES,
} from "../shared/settings.ts"
import type { AssetType } from "../shared/types.ts"
import type { DiscoveredAsset, GMXmlHttpRequestFunction } from "./types.ts"

const DEFAULT_SCRIPT_WHITELIST_PATTERNS = [/^https?:\/\/([^/]+\.)?arxiv\.org\/.*\.js/i]

export function getFixedAssetMaxBytes(type?: AssetType): number {
  switch (type) {
    case "stylesheet":
      return MAX_STYLESHEET_BYTES
    case "font":
      return MAX_FONT_BYTES
    case "image":
    case "canvas":
      return MAX_IMAGE_BYTES
    default:
      return MAX_OTHER_ASSET_BYTES
  }
}

/**
 * Extracts all URLs from CSS text, including @import "..." and url("...").
 */
export function extractCssUrls(styleText: string): string[] {
  const urls: string[] = []
  const seen = new Set<string>()
  const withoutComments = styleText.replace(/\/\*[\s\S]*?\*\//g, "")

  const importRegex = /@import\s+(?:['"])([^'"]+)(?:['"])/gi
  let match: RegExpExecArray | null
  while ((match = importRegex.exec(withoutComments)) !== null) {
    const raw = match[1]?.trim()
    if (raw && !raw.startsWith("data:") && !raw.startsWith("#") && !seen.has(raw)) {
      seen.add(raw)
      urls.push(raw)
    }
  }

  const urlRegex = /url\(\s*(?:['"]?)(.*?)(?:['"]?)\s*\)/gi
  while ((match = urlRegex.exec(withoutComments)) !== null) {
    const raw = match[1]?.trim()
    if (raw && !raw.startsWith("data:") && !raw.startsWith("#") && !seen.has(raw)) {
      seen.add(raw)
      urls.push(raw)
    }
  }
  return urls
}

/**
 * Resolves a raw URL to an absolute URL against baseUrl.
 */
export function resolveAbsoluteUrl(raw: string, baseUrl: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.startsWith("javascript:") || trimmed.startsWith("mailto:")) {
    return null
  }
  if (trimmed.startsWith("blob:") || trimmed.startsWith("data:")) {
    return trimmed
  }
  try {
    return new URL(trimmed, baseUrl).href
  } catch {
    return null
  }
}

/**
 * Discovers subresource assets from the DOM via traversal.
 */
export function discoverAssets(root: Element, baseUrl: string): DiscoveredAsset[] {
  const assetMap = new Map<string, DiscoveredAsset>()

  function addAsset(rawUrl: string, type: DiscoveredAsset["type"], contentType?: string) {
    const absUrl = resolveAbsoluteUrl(rawUrl, baseUrl)
    if (!absUrl || absUrl.startsWith("data:")) return
    if (!assetMap.has(absUrl)) {
      assetMap.set(absUrl, { url: absUrl, type, contentType })
    }
  }

  // 1. Stylesheets, Icons & Preloaded Subresources (<link>)
  const links = root.querySelectorAll("link[href]")
  links.forEach((link) => {
    const rel = (link.getAttribute("rel") || "").toLowerCase()
    const href = link.getAttribute("href")
    if (!href) return

    if (rel.includes("stylesheet")) {
      addAsset(href, "stylesheet", "text/css")
    } else if (rel.includes("icon")) {
      addAsset(href, "image")
    } else if (rel.includes("preload") || rel.includes("prefetch")) {
      const as = (link.getAttribute("as") || "").toLowerCase()
      const type = (link.getAttribute("type") || "").toLowerCase()
      if (as === "font" || type.includes("font") || /\.(woff2?|ttf|otf|eot)([?#]|$)/i.test(href)) {
        addAsset(href, "font", type || "font/woff2")
      } else if (as === "style" || type.includes("css") || /\.css([?#]|$)/i.test(href)) {
        addAsset(href, "stylesheet", type || "text/css")
      } else if (
        as === "image" ||
        type.includes("image") ||
        /\.(png|jpe?g|gif|svg|webp|avif)([?#]|$)/i.test(href)
      ) {
        addAsset(href, "image", type || undefined)
      } else if (as === "audio" || type.startsWith("audio/")) {
        addAsset(href, "audio", type || undefined)
      } else if (as === "video" || as === "media" || type.startsWith("video/")) {
        addAsset(href, "video", type || undefined)
      } else if (as === "script") {
        const absUrl = resolveAbsoluteUrl(href, baseUrl)
        if (absUrl && DEFAULT_SCRIPT_WHITELIST_PATTERNS.some((re) => re.test(absUrl))) {
          addAsset(href, "other", type || "text/javascript")
        }
      }
    }
  })

  // 2. Images (<img>) & Video posters (<video poster="...">)
  const images = root.querySelectorAll("img")
  images.forEach((img) => {
    const src = img.getAttribute("src")
    if (src) addAsset(src, "image")

    const srcset = img.getAttribute("srcset")
    if (srcset) {
      const candidates = srcset.split(",").map((s) => s.trim().split(/\s+/)[0])
      for (const candidate of candidates) {
        if (candidate) addAsset(candidate, "image")
      }
    }
  })

  const videoPosters = root.querySelectorAll("video[poster]")
  videoPosters.forEach((video) => {
    const poster = video.getAttribute("poster")
    if (poster) addAsset(poster, "image")
  })

  // 3. Picture & media sources (<source>)
  const sources = root.querySelectorAll("source")
  sources.forEach((source) => {
    const src = source.getAttribute("src")
    if (src) {
      const parentTag = source.parentElement?.tagName.toLowerCase()
      const mime = (source.getAttribute("type") || "").toLowerCase()
      if (
        parentTag === "picture" ||
        mime.startsWith("image/") ||
        /\.(png|jpe?g|gif|svg|webp|avif)([?#]|$)/i.test(src)
      ) {
        addAsset(src, "image", mime || undefined)
      } else if (
        parentTag === "audio" ||
        mime.startsWith("audio/") ||
        /\.(mp3|wav|ogg|flac|m4a|aac)([?#]|$)/i.test(src)
      ) {
        addAsset(src, "audio", mime || undefined)
      } else {
        addAsset(src, "video", mime || undefined)
      }
    }

    const srcset = source.getAttribute("srcset")
    if (srcset) {
      const candidates = srcset.split(",").map((s) => s.trim().split(/\s+/)[0])
      for (const candidate of candidates) {
        if (candidate) addAsset(candidate, "image")
      }
    }
  })

  // 4. Media (<video>, <audio>, <object>)
  const videoElements = root.querySelectorAll("video[src]")
  videoElements.forEach((el) => {
    const src = el.getAttribute("src")
    if (src) addAsset(src, "video")
  })

  const audioElements = root.querySelectorAll("audio[src]")
  audioElements.forEach((el) => {
    const src = el.getAttribute("src")
    if (src) addAsset(src, "audio")
  })

  const objectElements = root.querySelectorAll("object[data]")
  objectElements.forEach((el) => {
    const data = el.getAttribute("data")
    if (!data) return
    const mime = (el.getAttribute("type") || "").toLowerCase()
    if (mime.startsWith("video/") || /\.(mp4|webm|mov|ogv)([?#]|$)/i.test(data)) {
      addAsset(data, "video", mime || undefined)
    } else if (mime.startsWith("audio/") || /\.(mp3|wav|ogg|flac|m4a)([?#]|$)/i.test(data)) {
      addAsset(data, "audio", mime || undefined)
    } else if (mime.startsWith("image/") || /\.(svg|png|jpe?g|gif|webp|avif)([?#]|$)/i.test(data)) {
      addAsset(data, "image", mime || undefined)
    } else {
      addAsset(data, "other", mime || undefined)
    }
  })

  // 5. Inline CSS styles with url(...)
  const styledElements = root.querySelectorAll("[style]")
  styledElements.forEach((el) => {
    const styleAttr = el.getAttribute("style")
    if (styleAttr && styleAttr.includes("url(")) {
      const urls = extractCssUrls(styleAttr)
      for (const u of urls) {
        addAsset(u, "image")
      }
    }
  })

  // 6. Whitelisted external scripts (<script src="...">)
  const scripts = root.querySelectorAll("script[src]")
  scripts.forEach((script) => {
    if (script.getAttribute("data-htdr-injected") === "true") return
    const src = script.getAttribute("src")
    if (!src) return
    const absUrl = resolveAbsoluteUrl(src, baseUrl)
    if (!absUrl) return
    if (DEFAULT_SCRIPT_WHITELIST_PATTERNS.some((re) => re.test(absUrl))) {
      addAsset(src, "other")
    }
  })

  // 7. Fallback subresources inside <noscript>
  const noscripts = root.querySelectorAll("noscript")
  noscripts.forEach((ns) => {
    const text = ns.textContent || ""
    if (
      text.includes("<link") ||
      text.includes("<img") ||
      text.includes("<source") ||
      text.includes("<video") ||
      text.includes("<audio")
    ) {
      try {
        if (typeof DOMParser !== "undefined") {
          const parser = new DOMParser()
          const parsedDoc = parser.parseFromString(text, "text/html")
          const nested = discoverAssets(parsedDoc.body || parsedDoc.documentElement, baseUrl)
          for (const asset of nested) {
            if (!assetMap.has(asset.url)) {
              assetMap.set(asset.url, asset)
            }
          }
        }
      } catch {
        // ignore parse error
      }
    }
  })

  return Array.from(assetMap.values())
}

export interface FetchAssetResult {
  buffer: Uint8Array
  contentType?: string
}

/**
 * Two-Tier Asset Fetch:
 * Tier 1: window.fetch with { cache: "force-cache" } for warm browser cache and blob: URLs
 * Tier 2: GM_xmlhttpRequest fallback if blocked by CORS or session paywalls
 */
export async function fetchAssetTwoTier(
  url: string,
  options?: {
    gmXhr?: GMXmlHttpRequestFunction
    fetchFn?: typeof fetch
    maxBytes?: number
    onExceededLimit?: () => void
  },
): Promise<FetchAssetResult | null> {
  const fetchFn =
    options?.fetchFn ||
    (typeof globalThis !== "undefined" && "fetch" in globalThis
      ? globalThis.fetch.bind(globalThis)
      : undefined)
  const gmXhr = options?.gmXhr
  const maxBytes = options?.maxBytes

  // Tier 1: window.fetch with force-cache
  if (fetchFn) {
    try {
      const fetchOpts: RequestInit = url.startsWith("blob:") ? {} : { cache: "force-cache" }
      const res = await fetchFn(url, fetchOpts)
      if (res.ok) {
        if (maxBytes !== undefined) {
          const cl = res.headers.get("content-length")
          const declaredSize = cl ? Number.parseInt(cl, 10) : NaN
          if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
            await res.body?.cancel().catch(() => {})
            options?.onExceededLimit?.()
            return null
          }
        }
        const buffer = new Uint8Array(await res.arrayBuffer())
        if (maxBytes !== undefined && buffer.byteLength > maxBytes) {
          options?.onExceededLimit?.()
          return null
        }
        const contentType = res.headers.get("content-type") || undefined
        return { buffer, contentType }
      }
    } catch {
      // CORS or network failure: proceed to Tier 2
    }
  }

  // Tier 2: GM_xmlhttpRequest fallback
  if (gmXhr && !url.startsWith("blob:")) {
    try {
      return await new Promise<FetchAssetResult | null>((resolve) => {
        gmXhr({
          method: "GET",
          url,
          responseType: "arraybuffer",
          timeout: 20000,
          onload: (resp) => {
            if (resp.status >= 200 && resp.status < 300 && resp.response) {
              if (maxBytes !== undefined && resp.responseHeaders) {
                const clMatch = resp.responseHeaders.match(/content-length:\s*(\d+)/i)
                if (clMatch?.[1] && Number.parseInt(clMatch[1], 10) > maxBytes) {
                  options?.onExceededLimit?.()
                  resolve(null)
                  return
                }
              }
              const buffer = new Uint8Array(resp.response as ArrayBuffer)
              if (maxBytes !== undefined && buffer.byteLength > maxBytes) {
                options?.onExceededLimit?.()
                resolve(null)
                return
              }
              let contentType: string | undefined
              if (resp.responseHeaders) {
                const match = resp.responseHeaders.match(/content-type:\s*([^\r\n;]+)/i)
                if (match?.[1]) contentType = match[1].trim()
              }
              resolve({ buffer, contentType })
            } else {
              resolve(null)
            }
          },
          onerror: () => resolve(null),
          ontimeout: () => resolve(null),
        })
      })
    } catch {
      return null
    }
  }

  return null
}
