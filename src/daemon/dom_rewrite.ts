import * as parse5 from "parse5"
import { computeHash16, resolveAssetExtension } from "./cas.ts"
import { rewriteCss } from "./css_rewrite.ts"
import { extractCanonicalUrlFromHtml } from "./metadata.ts"
import { isScriptWhitelisted } from "./settings.ts"
import type { HtdrMetadata } from "../shared/types.ts"

export interface ExtractedDataUriAsset {
  hash: string
  filename: string
  ext: string
  data: Uint8Array
  contentType: string
  originalDataUri: string
  relativePath: string
}

export interface RewriteDomOptions {
  pageUrl: string
  canonicalUrl?: string
  metadata?: HtdrMetadata
  assetMap?: Map<string, string> // maps full URL or raw URL to relative path (e.g. ./shared_assets/... or ./assets/...)
  scriptWhitelist?: string[]
}

export interface RewriteDomResult {
  html: string
  extractedDataUris: ExtractedDataUriAsset[]
  modifiedCount: number
}

/**
 * Escapes characters for HTML attribute values.
 */
export function escapeHtmlAttr(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
}

/**
 * Checks if a resolved URL points to the same document anchor as the base page or canonical URL.
 * Matches origin and pathname (normalizing trailing slashes), and strictly compares query strings
 * so query-routed articles (e.g. /view?id=1 vs /view?id=2) are not misclassified.
 */
export function isSameDocumentAnchor(resolvedUrl: URL, baseUrls: URL[]): boolean {
  if (!resolvedUrl.hash) return false

  const targetPath = resolvedUrl.pathname.replace(/\/+$/, "")
  for (const base of baseUrls) {
    if (resolvedUrl.origin !== base.origin) continue
    const basePath = base.pathname.replace(/\/+$/, "")
    if (targetPath !== basePath) continue
    if (resolvedUrl.search !== base.search) continue
    return true
  }
  return false
}

/**
 * Finds the first <base href="..."> in the parsed AST.
 */
export function findFirstBaseHref(node: parse5.DefaultTreeAdapterMap["node"]): string | null {
  if ("tagName" in node && node.tagName.toLowerCase() === "base") {
    const hrefAttr = node.attrs.find((a) => a.name.toLowerCase() === "href")
    if (hrefAttr && hrefAttr.value) {
      const trimmed = hrefAttr.value.trim()
      if (trimmed) return trimmed
    }
  }
  if ("childNodes" in node && node.childNodes) {
    for (const child of node.childNodes) {
      const found = findFirstBaseHref(child)
      if (found) return found
    }
  }
  return null
}

function getEffectiveBaseUrl(
  doc: parse5.DefaultTreeAdapterMap["document"],
  pageUrl: string,
): string {
  const rawBaseHref = findFirstBaseHref(doc)
  try {
    return rawBaseHref ? new URL(rawBaseHref, pageUrl).href : pageUrl
  } catch {
    return pageUrl
  }
}

function isCssStyleElement(element: parse5.DefaultTreeAdapterMap["element"]): boolean {
  if (element.tagName !== "style") return false
  const type = element.attrs
    .find((attr) => attr.name === "type")
    ?.value.trim()
    .toLowerCase()
  return !type || type === "text/css"
}

export function getInlineStylesheets(
  html: string,
  pageUrl: string,
): {
  styles: string[]
  baseUrl: string
} {
  const doc = parse5.parse(html, { scriptingEnabled: false })
  const styles: string[] = []

  function visit(node: parse5.DefaultTreeAdapterMap["node"]) {
    if ("tagName" in node && isCssStyleElement(node)) {
      if (!node.attrs.some((attr) => attr.name === "data-htdr-modified")) {
        const text = node.childNodes[0]
        if (text && "value" in text) styles.push(text.value)
      }
    } else if ("childNodes" in node) {
      node.childNodes.forEach(visit)
    }
  }

  visit(doc)
  return { styles, baseUrl: getEffectiveBaseUrl(doc, pageUrl) }
}

/**
 * Resolves an asset URL against page URL and checks the asset map.
 */
export function lookupAssetRelativePath(
  rawUrl: string,
  pageUrl: string,
  assetMap?: Map<string, string>,
): string | null {
  if (!assetMap || !rawUrl) {
    return null
  }

  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("javascript:")) {
    return null
  }

  // 1. Direct match on raw string
  if (assetMap.has(trimmed)) {
    return assetMap.get(trimmed)!
  }

  // 2. Absolute URL match
  try {
    const absUrl = new URL(trimmed, pageUrl).href
    if (assetMap.has(absUrl)) {
      return assetMap.get(absUrl)!
    }

    // 3. Match without query/hash
    const parsed = new URL(trimmed, pageUrl)
    const cleanUrl = parsed.origin + parsed.pathname
    if (assetMap.has(cleanUrl)) {
      return assetMap.get(cleanUrl)!
    }
  } catch {
    // ignore URL parsing errors
  }

  return null
}

/**
 * Extracts large data: URIs (> 8 KB) from an HTML attribute value and converts them to binary assets.
 */
export async function processDataUri(
  dataUri: string,
  extractedMap: Map<string, ExtractedDataUriAsset>,
): Promise<{ relativePath: string; asset?: ExtractedDataUriAsset } | null> {
  const trimmed = dataUri.trim()
  if (!trimmed.startsWith("data:")) {
    return null
  }

  // Check if already extracted
  if (extractedMap.has(trimmed)) {
    return { relativePath: extractedMap.get(trimmed)!.relativePath }
  }

  const match = trimmed.match(/^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,([\s\S]+)$/i)
  if (!match) {
    return null
  }

  const mime = match[1] || "application/octet-stream"
  const base64Str = match[2].replace(/\s+/g, "")

  // Unified 8 KB rule: only extract if > 8,192 bytes
  const approxBytes = Math.floor(base64Str.length * 0.75)
  if (approxBytes <= 8192) {
    return null
  }

  try {
    const binaryString = atob(base64Str)
    const len = binaryString.length
    if (len <= 8192) {
      return null
    }

    const bytes = new Uint8Array(len)
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    const hash = await computeHash16(bytes)
    const ext = resolveAssetExtension(mime, bytes)
    const filename = `${hash}${ext}`
    const relativePath = `./assets/${filename}`

    const asset: ExtractedDataUriAsset = {
      hash,
      filename,
      ext,
      data: bytes,
      contentType: mime,
      originalDataUri: trimmed,
      relativePath,
    }

    extractedMap.set(trimmed, asset)
    return { relativePath, asset }
  } catch {
    return null
  }
}

/**
 * Injects missing Highwire Press metadata tags (<meta name="citation_*">) into <head>.
 */
export function injectHighwireMetadata(html: string, metadata?: HtdrMetadata): string {
  if (!metadata) {
    return html
  }

  const tagsToInject: string[] = []

  const hasCitationTag = (name: string, contentSubstr?: string): boolean => {
    const pattern = new RegExp(`<meta\\s+[^>]*name=["']citation_${name}["'][^>]*>`, "i")
    if (!pattern.test(html)) {
      const revPattern = new RegExp(
        `<meta\\s+[^>]*content=[^>]*name=["']citation_${name}["'][^>]*>`,
        "i",
      )
      if (!revPattern.test(html)) return false
    }
    if (contentSubstr) {
      return html.includes(contentSubstr)
    }
    return true
  }

  // 1. citation_title
  if (metadata.title && !hasCitationTag("title")) {
    tagsToInject.push(
      `<meta name="citation_title" content="${escapeHtmlAttr(
        metadata.title,
      )}" data-htdr-injected="true">`,
    )
  }

  // 2. citation_author (one per author)
  if (Array.isArray(metadata.authors)) {
    for (const author of metadata.authors) {
      if (author && !hasCitationTag("author", author)) {
        tagsToInject.push(
          `<meta name="citation_author" content="${escapeHtmlAttr(
            author,
          )}" data-htdr-injected="true">`,
        )
      }
    }
  }

  // 3. citation_date
  if (metadata.date && !hasCitationTag("date") && !hasCitationTag("publication_date")) {
    tagsToInject.push(
      `<meta name="citation_date" content="${escapeHtmlAttr(
        metadata.date,
      )}" data-htdr-injected="true">`,
    )
  }

  // 4. citation_doi
  if (metadata.doi && !hasCitationTag("doi")) {
    tagsToInject.push(
      `<meta name="citation_doi" content="${escapeHtmlAttr(
        metadata.doi,
      )}" data-htdr-injected="true">`,
    )
  }

  // 5. citation_arxiv_id
  if (metadata.arxivId && !hasCitationTag("arxiv_id")) {
    tagsToInject.push(
      `<meta name="citation_arxiv_id" content="${escapeHtmlAttr(
        metadata.arxivId,
      )}" data-htdr-injected="true">`,
    )
  }

  // 6. citation_abstract
  if (metadata.abstract && !hasCitationTag("abstract")) {
    tagsToInject.push(
      `<meta name="citation_abstract" content="${escapeHtmlAttr(
        metadata.abstract,
      )}" data-htdr-injected="true">`,
    )
  }

  if (tagsToInject.length === 0) {
    return html
  }

  const injectionBlock = "  " + tagsToInject.join("\n  ") + "\n"

  if (html.includes("</head>")) {
    return html.replace("</head>", `${injectionBlock}</head>`)
  } else if (html.includes("<head>")) {
    return html.replace("<head>", `<head>\n${injectionBlock}`)
  } else {
    return `<head>\n${injectionBlock}</head>\n${html}`
  }
}

/**
 * Injects portable container scripts (htdr-data.js and htdr-reader.js) before </body>.
 */
export function injectPortableScripts(html: string): string {
  if (html.includes("./htdr-data.js") && html.includes("data-htdr-injected")) {
    return html
  }

  const scriptBlock = `
  <!-- htdr portable data & reader runtime -->
  <script src="./htdr-data.js" data-htdr-injected="true"></script>
  <script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>
`

  if (html.includes("</body>")) {
    return html.replace("</body>", `${scriptBlock}</body>`)
  } else {
    return `${html}${scriptBlock}`
  }
}

export interface SliceReplacement {
  start: number
  end: number
  replacement: string
}

/**
 * Applies a list of slice replacements to an HTML string safely:
 * 1. Validates that no non-zero ranges overlap with each other, logging a warning and discarding overlapping edits.
 * 2. Merges multiple zero-width insertions occurring at the exact same character offset.
 * 3. Applies the merged replacements in descending order by start offset so character positions remain strictly valid.
 */
export function applySliceReplacements(html: string, replacements: SliceReplacement[]): string {
  if (replacements.length === 0) return html

  // 1. Sort by start ascending; for equal start, sort by end ascending
  const sorted = [...replacements].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    return a.end - b.end
  })

  // 2. Validate non-overlapping ranges and merge zero-width insertions at same offset
  const merged: SliceReplacement[] = []
  for (const current of sorted) {
    if (current.start < 0 || current.end < current.start) {
      console.warn(
        `[htdr] Warning: Invalid slice replacement range [${current.start}, ${current.end}], skipping.`,
      )
      continue
    }

    if (merged.length > 0) {
      const prev = merged[merged.length - 1]
      // If prev is a range (prev.end > prev.start) and overlaps with current (prev.end > current.start)
      if (prev.end > prev.start && prev.end > current.start) {
        console.warn(
          `[htdr] Warning: Overlapping slice replacement detected at [${current.start}, ${current.end}] with [${prev.start}, ${prev.end}]. Skipping conflicting replacement.`,
        )
        continue
      }
      // If both are zero-width insertions at the exact same location, merge them
      if (
        prev.start === current.start &&
        prev.end === current.end &&
        current.start === current.end
      ) {
        prev.replacement += current.replacement
        continue
      }
    }
    merged.push({ ...current })
  }

  // 3. Apply merged replacements in reverse order (descending by start offset)
  merged.sort((a, b) => {
    if (b.start !== a.start) return b.start - a.start
    return b.end - a.end
  })

  let output = html
  for (const rep of merged) {
    output = output.slice(0, rep.start) + rep.replacement + output.slice(rep.end)
  }
  return output
}

/**
 * Finds the offset right before the closing `>` or `/>` of a start tag,
 * skipping any trailing whitespace before the closing characters.
 */
function getTagCloseOffset(
  html: string,
  startTagLoc: { startOffset: number; endOffset: number },
): number {
  let idx = startTagLoc.endOffset - 1
  if (html[idx] === ">") {
    idx--
    if (html[idx] === "/") {
      idx--
    }
  }
  while (idx >= startTagLoc.startOffset && /\s/.test(html[idx])) {
    idx--
  }
  return idx + 1
}

/**
 * Rewrites the DOM using WHATWG HTML5 compliant AST parsing (parse5) with exact source offset replacements.
 * Guarantees 0% re-serialization of unaffected markup, leaving LaTeX, MathML, SVG, comments, and layout intact.
 */
export async function rewriteDom(
  html: string,
  options: RewriteDomOptions,
): Promise<RewriteDomResult> {
  const extractedMap = new Map<string, ExtractedDataUriAsset>()
  let modifiedCount = 0

  let doc: parse5.DefaultTreeAdapterMap["document"]
  try {
    doc = parse5.parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: false })
  } catch {
    return { html, extractedDataUris: [], modifiedCount: 0 }
  }

  const effectiveBaseUrl = getEffectiveBaseUrl(doc, options.pageUrl)

  const isHttpPage = /^https?:\/\//i.test(effectiveBaseUrl) || /^https?:\/\//i.test(options.pageUrl)
  const baseUrls: URL[] = []
  try {
    baseUrls.push(new URL(options.pageUrl))
  } catch {
    // ignore
  }
  if (effectiveBaseUrl !== options.pageUrl) {
    try {
      baseUrls.push(new URL(effectiveBaseUrl))
    } catch {
      // ignore
    }
  }

  const rawCanonical =
    options.canonicalUrl ||
    (typeof options.metadata?.canonicalUrl === "string"
      ? options.metadata.canonicalUrl
      : undefined) ||
    extractCanonicalUrlFromHtml(html)

  if (rawCanonical) {
    try {
      // Relative canonical URLs are resolved against effectiveBaseUrl
      const canonicalUrl = new URL(rawCanonical, effectiveBaseUrl)
      if (canonicalUrl.href !== options.pageUrl && canonicalUrl.href !== effectiveBaseUrl) {
        baseUrls.push(canonicalUrl)
      }
    } catch {
      // ignore
    }
  }

  const replacements: SliceReplacement[] = []

  const visitNode = async (node: parse5.DefaultTreeAdapterMap["node"]): Promise<void> => {
    if (!("tagName" in node) || !node.sourceCodeLocation) {
      if ("childNodes" in node && node.childNodes) {
        for (const child of node.childNodes) {
          await visitNode(child)
        }
      }
      return
    }

    const elem = node
    const startTagLoc = elem.sourceCodeLocation?.startTag
    if (!startTagLoc) {
      if (elem.childNodes) {
        for (const child of elem.childNodes) {
          await visitNode(child)
        }
      }
      return
    }

    const tagName = elem.tagName.toLowerCase()
    const tagAttrsMap = elem.sourceCodeLocation?.attrs ?? {}

    // Skip if already processed by HTDR
    if (elem.attrs.some((a) => a.name === "data-htdr-modified")) {
      if (elem.childNodes) {
        for (const child of elem.childNodes) {
          await visitNode(child)
        }
      }
      return
    }

    // 1. <style> tags
    if (isCssStyleElement(elem)) {
      if (elem.childNodes && elem.childNodes[0] && "value" in elem.childNodes[0]) {
        const textNode = elem.childNodes[0]
        const textLoc = textNode.sourceCodeLocation
        if (textLoc) {
          const styleText = html.slice(textLoc.startOffset, textLoc.endOffset)
          const res = rewriteCss(styleText, {
            cssSourceUrl: effectiveBaseUrl,
            isInline: true,
            context: "stylesheet",
            canUseWoff2: (url) =>
              Boolean(lookupAssetRelativePath(url, effectiveBaseUrl, options.assetMap)),
            resolveRelativePath: (resolvedUrl, rawUrl) => {
              return (
                lookupAssetRelativePath(resolvedUrl, effectiveBaseUrl, options.assetMap) ||
                lookupAssetRelativePath(resolvedUrl, options.pageUrl, options.assetMap) ||
                lookupAssetRelativePath(rawUrl, effectiveBaseUrl, options.assetMap) ||
                lookupAssetRelativePath(rawUrl, options.pageUrl, options.assetMap)
              )
            },
          })

          if (res.modified) {
            modifiedCount++
            replacements.push({
              start: textLoc.startOffset,
              end: textLoc.endOffset,
              replacement: res.css,
            })
            const closePos = getTagCloseOffset(html, startTagLoc)
            replacements.push({
              start: closePos,
              end: closePos,
              replacement: ' data-htdr-modified="true"',
            })
          }
        }
      }
      return
    }

    // 2. <script> tags
    if (tagName === "script") {
      const isInjected = elem.attrs.some(
        (a) => a.name === "data-htdr-injected" && a.value === "true",
      )
      if (isInjected) {
        return
      }

      const srcAttr = elem.attrs.find((a) => a.name === "src")
      const typeAttr = elem.attrs.find((a) => a.name === "type")
      const originalType = typeAttr ? typeAttr.value : ""
      const typeLoc = tagAttrsMap["type"]
      const srcLoc = tagAttrsMap["src"]

      if (!srcAttr) {
        // Inline script -> unconditionally neutralize
        modifiedCount++
        if (typeLoc) {
          replacements.push({
            start: typeLoc.startOffset,
            end: typeLoc.endOffset,
            replacement: `type="text/plain" data-htdr-modified="true" data-htdr-original-type="${escapeHtmlAttr(
              originalType,
            )}"`,
          })
        } else {
          const closePos = getTagCloseOffset(html, startTagLoc)
          replacements.push({
            start: closePos,
            end: closePos,
            replacement: ' type="text/plain" data-htdr-modified="true" data-htdr-original-type=""',
          })
        }
      } else {
        // External script -> check whitelist
        const rawSrc = srcAttr.value
        let absSrc = rawSrc
        try {
          absSrc = new URL(rawSrc, effectiveBaseUrl).href
        } catch {
          // ignore
        }

        const whitelisted =
          isScriptWhitelisted(absSrc, options.scriptWhitelist) ||
          isScriptWhitelisted(rawSrc, options.scriptWhitelist)

        const relPath =
          lookupAssetRelativePath(rawSrc, effectiveBaseUrl, options.assetMap) ||
          lookupAssetRelativePath(rawSrc, options.pageUrl, options.assetMap)

        if (whitelisted) {
          const targetSrc =
            relPath ||
            (!/^(?:https?:|\/\/|data:|blob:|\.\.?\/)/i.test(rawSrc) && absSrc !== rawSrc
              ? absSrc
              : null)
          if (targetSrc && srcLoc) {
            modifiedCount++
            replacements.push({
              start: srcLoc.startOffset,
              end: srcLoc.endOffset,
              replacement: `src="${escapeHtmlAttr(targetSrc)}" data-htdr-original-src="${escapeHtmlAttr(
                rawSrc,
              )}"`,
            })
            const closePos = getTagCloseOffset(html, startTagLoc)
            replacements.push({
              start: closePos,
              end: closePos,
              replacement: ' data-htdr-modified="true"',
            })
          }
        } else {
          // Neutralize author script
          modifiedCount++
          if (typeLoc) {
            replacements.push({
              start: typeLoc.startOffset,
              end: typeLoc.endOffset,
              replacement: `type="text/plain" data-htdr-original-type="${escapeHtmlAttr(
                originalType,
              )}"`,
            })
          }
          if (srcLoc && relPath && relPath !== rawSrc) {
            replacements.push({
              start: srcLoc.startOffset,
              end: srcLoc.endOffset,
              replacement: `src="${escapeHtmlAttr(relPath)}" data-htdr-original-src="${escapeHtmlAttr(
                rawSrc,
              )}"`,
            })
          }
          const closePos = getTagCloseOffset(html, startTagLoc)
          if (!typeLoc) {
            replacements.push({
              start: closePos,
              end: closePos,
              replacement:
                ' type="text/plain" data-htdr-original-type="" data-htdr-modified="true"',
            })
          } else {
            replacements.push({
              start: closePos,
              end: closePos,
              replacement: ' data-htdr-modified="true"',
            })
          }
        }
      }
      return
    }

    // 3. Subresource elements (<link>, <img>, <video>, <audio>, <source>, <object>, <embed>, inline style)
    let tagModified = false

    const rewriteAttr = (attrName: string) => {
      const attr = elem.attrs.find((a) => a.name === attrName)
      const loc = tagAttrsMap[attrName]
      if (!attr || !loc || !attr.value) return

      const origVal = attr.value
      const relPath =
        lookupAssetRelativePath(origVal, effectiveBaseUrl, options.assetMap) ||
        lookupAssetRelativePath(origVal, options.pageUrl, options.assetMap)
      if (relPath) {
        tagModified = true
        replacements.push({
          start: loc.startOffset,
          end: loc.endOffset,
          replacement: `${attrName}="${escapeHtmlAttr(relPath)}" data-htdr-original-${attrName}="${escapeHtmlAttr(
            origVal,
          )}"`,
        })
        return true
      }
      return false
    }

    const rewriteMediaSrcOrMarkExternal = (): boolean => {
      const attr = elem.attrs.find((a) => a.name === "src")
      const loc = tagAttrsMap["src"]
      if (!attr || !loc || !attr.value) return false

      const origVal = attr.value.trim()
      if (!origVal) return false

      if (origVal.toLowerCase().startsWith("blob:")) {
        tagModified = true
        replacements.push({
          start: loc.startOffset,
          end: loc.endOffset,
          replacement: `data-htdr-original-src="${escapeHtmlAttr(attr.value)}" data-htdr-blob-skipped="true"`,
        })
        return false
      }

      if (rewriteAttr("src")) {
        return false
      }

      if (origVal.startsWith("data:") || /^\.\.?\/(?:assets|shared_assets)\//i.test(origVal)) {
        return false
      }

      let externalUrl = attr.value
      if (isHttpPage && !/^(?:https?:|\/\/)/i.test(origVal)) {
        try {
          externalUrl = new URL(origVal, effectiveBaseUrl).href
        } catch {
          externalUrl = attr.value
        }
      }

      tagModified = true
      if (externalUrl !== attr.value) {
        replacements.push({
          start: loc.startOffset,
          end: loc.endOffset,
          replacement: `src="${escapeHtmlAttr(externalUrl)}" data-htdr-original-src="${escapeHtmlAttr(
            attr.value,
          )}"`,
        })
      }
      return true
    }

    const rewriteSrcset = () => {
      const srcsetAttr = elem.attrs.find((a) => a.name === "srcset")
      const loc = tagAttrsMap["srcset"]
      if (!srcsetAttr || !loc || !srcsetAttr.value) return

      const origVal = srcsetAttr.value
      const candidates = origVal.split(/,\s+/)
      let srcsetModified = false
      const rewrittenCandidates = candidates.map((cand) => {
        const parts = cand.trim().split(/\s+/)
        const candUrl = parts[0]
        const relPath =
          lookupAssetRelativePath(candUrl, effectiveBaseUrl, options.assetMap) ||
          lookupAssetRelativePath(candUrl, options.pageUrl, options.assetMap)
        if (relPath) {
          srcsetModified = true
          parts[0] = relPath
          return parts.join(" ")
        }
        return cand
      })

      if (srcsetModified) {
        tagModified = true
        const newSrcset = rewrittenCandidates.join(", ")
        replacements.push({
          start: loc.startOffset,
          end: loc.endOffset,
          replacement: `srcset="${escapeHtmlAttr(newSrcset)}" data-htdr-original-srcset="${escapeHtmlAttr(
            origVal,
          )}"`,
        })
      }
    }

    const rewriteStyleAttr = () => {
      const styleAttr = elem.attrs.find((a) => a.name === "style")
      const loc = tagAttrsMap["style"]
      if (!styleAttr || !loc || !styleAttr.value || !styleAttr.value.includes("url(")) return

      const origStyle = styleAttr.value
      const res = rewriteCss(origStyle, {
        cssSourceUrl: effectiveBaseUrl,
        isInline: true,
        context: "declarationList",
        resolveRelativePath: (resolvedUrl, rawUrl) => {
          return (
            lookupAssetRelativePath(resolvedUrl, effectiveBaseUrl, options.assetMap) ||
            lookupAssetRelativePath(resolvedUrl, options.pageUrl, options.assetMap) ||
            lookupAssetRelativePath(rawUrl, effectiveBaseUrl, options.assetMap) ||
            lookupAssetRelativePath(rawUrl, options.pageUrl, options.assetMap)
          )
        },
      })

      if (res.modified) {
        tagModified = true
        replacements.push({
          start: loc.startOffset,
          end: loc.endOffset,
          replacement: `style="${escapeHtmlAttr(res.css)}" data-htdr-original-style="${escapeHtmlAttr(
            origStyle,
          )}"`,
        })
      }
    }

    if (tagName === "base") {
      const hrefAttr = elem.attrs.find((a) => a.name.toLowerCase() === "href")
      const loc = tagAttrsMap["href"]
      if (hrefAttr && loc && hrefAttr.value) {
        tagModified = true
        replacements.push({
          start: loc.startOffset,
          end: loc.endOffset,
          replacement: `data-htdr-original-href="${escapeHtmlAttr(hrefAttr.value)}"`,
        })
      }
    } else if (tagName === "link") {
      const relAttr = elem.attrs.find((a) => a.name === "rel")
      const rel = relAttr ? relAttr.value.toLowerCase() : ""
      if (
        rel.includes("stylesheet") ||
        rel.includes("icon") ||
        rel.includes("preload") ||
        rel.includes("prefetch")
      ) {
        rewriteAttr("href")
      }
    } else if (tagName === "a") {
      const hrefAttr = elem.attrs.find((a) => a.name === "href")
      const loc = tagAttrsMap["href"]
      if (hrefAttr && loc && hrefAttr.value) {
        const origHref = hrefAttr.value.trim()
        if (
          origHref &&
          !origHref.startsWith("#") &&
          !/^(?:javascript:|mailto:|tel:|data:|blob:)/i.test(origHref)
        ) {
          const isAbsoluteHttp = /^(?:https?:|\/\/)/i.test(origHref)
          // Asset map lookup is reserved for relative subresources (e.g. ./figures/perf.png)
          const relPath = !isAbsoluteHttp
            ? lookupAssetRelativePath(origHref, effectiveBaseUrl, options.assetMap) ||
              lookupAssetRelativePath(origHref, options.pageUrl, options.assetMap)
            : null
          let targetHref = relPath
          if (!targetHref && baseUrls.length > 0) {
            try {
              const resolvedUrl = new URL(origHref, effectiveBaseUrl)
              if (isSameDocumentAnchor(resolvedUrl, baseUrls)) {
                targetHref = resolvedUrl.hash
              } else if (isHttpPage && !isAbsoluteHttp) {
                targetHref = resolvedUrl.href
              }
            } catch {
              targetHref = null
            }
          }
          if (targetHref && targetHref !== origHref) {
            tagModified = true
            replacements.push({
              start: loc.startOffset,
              end: loc.endOffset,
              replacement: `href="${escapeHtmlAttr(
                targetHref,
              )}" data-htdr-original-href="${escapeHtmlAttr(hrefAttr.value)}"`,
            })
          }
        }
      }
    } else if (tagName === "img") {
      const srcAttr = elem.attrs.find((a) => a.name === "src")
      const loc = tagAttrsMap["src"]
      if (srcAttr && loc && srcAttr.value) {
        const origSrc = srcAttr.value
        if (origSrc.startsWith("data:")) {
          const dataResult = await processDataUri(origSrc, extractedMap)
          if (dataResult) {
            tagModified = true
            replacements.push({
              start: loc.startOffset,
              end: loc.endOffset,
              replacement: `src="${escapeHtmlAttr(
                dataResult.relativePath,
              )}" data-htdr-original-src="${escapeHtmlAttr(origSrc)}"`,
            })
          }
        } else {
          rewriteAttr("src")
        }
      }
      rewriteSrcset()
    } else if (tagName === "source") {
      const isExternal = rewriteMediaSrcOrMarkExternal()
      if (isExternal && !elem.attrs.some((a) => a.name === "data-htdr-external")) {
        const closePos = getTagCloseOffset(html, startTagLoc)
        replacements.push({
          start: closePos,
          end: closePos,
          replacement: ' data-htdr-external="true"',
        })
      }
      rewriteSrcset()
    } else if (tagName === "video" || tagName === "audio") {
      if (tagName === "video") {
        const posterAttr = elem.attrs.find((a) => a.name === "poster")
        const posterLoc = tagAttrsMap["poster"]
        if (posterAttr && posterLoc && posterAttr.value) {
          if (posterAttr.value.startsWith("data:")) {
            const dataResult = await processDataUri(posterAttr.value, extractedMap)
            if (dataResult) {
              tagModified = true
              replacements.push({
                start: posterLoc.startOffset,
                end: posterLoc.endOffset,
                replacement: `poster="${escapeHtmlAttr(
                  dataResult.relativePath,
                )}" data-htdr-original-poster="${escapeHtmlAttr(posterAttr.value)}"`,
              })
            }
          } else {
            rewriteAttr("poster")
          }
        }
      }

      let isExternal = rewriteMediaSrcOrMarkExternal()
      const hasNonBlobSrc = elem.attrs.some(
        (a) =>
          a.name === "src" &&
          Boolean(a.value.trim()) &&
          !a.value.trim().toLowerCase().startsWith("blob:"),
      )
      if (!isExternal && !hasNonBlobSrc && elem.childNodes) {
        const childSources = elem.childNodes.filter(
          (c): c is parse5.DefaultTreeAdapterMap["element"] =>
            "tagName" in c && c.tagName.toLowerCase() === "source",
        )
        const mediaSources = childSources
          .map((s) => s.attrs.find((a) => a.name === "src")?.value?.trim())
          .filter((v): v is string => Boolean(v) && !v!.toLowerCase().startsWith("blob:"))
        if (mediaSources.length > 0) {
          const anyLocal = mediaSources.some(
            (src) =>
              Boolean(lookupAssetRelativePath(src, effectiveBaseUrl, options.assetMap)) ||
              Boolean(lookupAssetRelativePath(src, options.pageUrl, options.assetMap)),
          )
          if (!anyLocal) {
            isExternal = true
            tagModified = true
          }
        }
      }

      if (isExternal && !elem.attrs.some((a) => a.name === "data-htdr-external")) {
        const closePos = getTagCloseOffset(html, startTagLoc)
        replacements.push({
          start: closePos,
          end: closePos,
          replacement: ' data-htdr-external="true"',
        })
      }
    } else if (tagName === "embed") {
      rewriteAttr("src")
    } else if (tagName === "object") {
      rewriteAttr("data")
    }

    rewriteStyleAttr()

    if (tagModified) {
      modifiedCount++
      const closePos = getTagCloseOffset(html, startTagLoc)
      replacements.push({
        start: closePos,
        end: closePos,
        replacement: ' data-htdr-modified="true"',
      })
    }

    if (elem.childNodes) {
      for (const child of elem.childNodes) {
        await visitNode(child)
      }
    }
  }

  await visitNode(doc)

  let output = applySliceReplacements(html, replacements)

  // 4. Inject Highwire Press metadata into <head>
  output = injectHighwireMetadata(output, options.metadata)

  // 5. Inject portable scripts before </body>
  output = injectPortableScripts(output)

  return {
    html: output,
    extractedDataUris: Array.from(extractedMap.values()),
    modifiedCount,
  }
}
