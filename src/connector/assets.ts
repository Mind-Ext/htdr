/**
 * Subresource asset discovery and Two-Tier Asset Fetch (native cache-first fetch + GM_xmlhttpRequest fallback).
 */

import type { DiscoveredAsset, GMXmlHttpRequestFunction } from "./types.ts"

const DEFAULT_SCRIPT_WHITELIST_PATTERNS = [/^https?:\/\/([^/]+\.)?arxiv\.org\/.*\.js/i]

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

  function addAsset(rawUrl: string, type: DiscoveredAsset["type"]) {
    const absUrl = resolveAbsoluteUrl(rawUrl, baseUrl)
    if (!absUrl || absUrl.startsWith("data:")) return
    if (!assetMap.has(absUrl)) {
      assetMap.set(absUrl, { url: absUrl, type })
    }
  }

  // 1. Stylesheets & Icons (<link>)
  const links = root.querySelectorAll("link[href]")
  links.forEach((link) => {
    const rel = (link.getAttribute("rel") || "").toLowerCase()
    const href = link.getAttribute("href")
    if (!href) return

    if (rel.includes("stylesheet")) {
      addAsset(href, "stylesheet")
    } else if (rel.includes("icon")) {
      addAsset(href, "image")
    }
  })

  // 2. Images (<img>)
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

  // 3. Picture sources (<source>)
  const sources = root.querySelectorAll("source")
  sources.forEach((source) => {
    const src = source.getAttribute("src")
    if (src) addAsset(src, "media")

    const srcset = source.getAttribute("srcset")
    if (srcset) {
      const candidates = srcset.split(",").map((s) => s.trim().split(/\s+/)[0])
      for (const candidate of candidates) {
        if (candidate) addAsset(candidate, "image")
      }
    }
  })

  // 4. Media (<video>, <audio>, <object>)
  const mediaElements = root.querySelectorAll("video[src], audio[src], object[data]")
  mediaElements.forEach((el) => {
    const src = el.getAttribute("src") || el.getAttribute("data")
    if (src) addAsset(src, "media")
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
  },
): Promise<FetchAssetResult | null> {
  const fetchFn =
    options?.fetchFn ||
    (typeof globalThis !== "undefined" && "fetch" in globalThis
      ? globalThis.fetch.bind(globalThis)
      : undefined)
  const gmXhr = options?.gmXhr

  // Tier 1: window.fetch with force-cache
  if (fetchFn) {
    try {
      const fetchOpts: RequestInit = url.startsWith("blob:") ? {} : { cache: "force-cache" }
      const res = await fetchFn(url, fetchOpts)
      if (res.ok) {
        const buffer = new Uint8Array(await res.arrayBuffer())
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
              const buffer = new Uint8Array(resp.response as ArrayBuffer)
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
