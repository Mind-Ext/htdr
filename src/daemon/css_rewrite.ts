import * as csstree from "css-tree"

export interface DiscoveredCssAsset {
  rawUrl: string
  resolvedUrl: string
  type: "import" | "url"
}

export interface RewriteCssOptions {
  cssSourceUrl?: string
  resolveRelativePath: (resolvedUrl: string, rawUrl: string) => string | null
  isInline?: boolean
  context?: "stylesheet" | "declarationList"
}

export interface RewriteCssResult {
  css: string
  modified: boolean
  rewrittenCount: number
}

/**
 * Computes the relative path from a CSS file's directory to a target asset path.
 * In HTDR, assetMap paths are relative to the document root (e.g. "./shared_assets/font.woff2" or "./assets/bg.png").
 *
 * When CSS is in a subdirectory (e.g. "shared_assets" or "assets"), URLs inside that CSS file
 * are resolved by browsers relative to the CSS file's location, NOT the document root.
 *
 * @param docRelPath Path relative to document root (e.g. "./shared_assets/font.woff2" or "./assets/bg.png")
 * @param cssDir Directory of the CSS file relative to document root (e.g. "shared_assets", "assets", or "" for inline)
 */
export function computeCssRelativePath(docRelPath: string, cssDir: string): string {
  const cleanDocRel = docRelPath.replace(/^\.\//, "")
  if (!cssDir || cssDir === ".") {
    return `./${cleanDocRel}`
  }

  const cleanCssDir = cssDir.replace(/^\.\//, "").replace(/\/+$/, "")
  if (cleanDocRel.startsWith(`${cleanCssDir}/`)) {
    // Same directory: e.g. "shared_assets/font.woff2" from "shared_assets" -> "./font.woff2"
    return `./${cleanDocRel.slice(cleanCssDir.length + 1)}`
  }

  // Sibling directory: e.g. "assets/bg.png" from "shared_assets" -> "../assets/bg.png"
  return `../${cleanDocRel}`
}

/**
 * Resolves a raw asset URL against a base CSS source URL.
 * Leaves data: URIs and anchor links as-is.
 */
export function resolveCssUrl(rawUrl: string, baseCssUrl?: string): string {
  const trimmed = rawUrl.trim()
  if (trimmed.startsWith("data:") || trimmed.startsWith("#") || trimmed.startsWith("blob:")) {
    return trimmed
  }
  if (!baseCssUrl) {
    return trimmed
  }
  try {
    return new URL(trimmed, baseCssUrl).href
  } catch {
    return trimmed
  }
}

/**
 * Extracts all @import targets and url(...) declarations from CSS text using AST traversal.
 */
export function extractCssUrls(cssText: string, cssSourceUrl?: string): DiscoveredCssAsset[] {
  const results: DiscoveredCssAsset[] = []
  const seen = new Set<string>()

  let ast: csstree.CssNode
  try {
    ast = csstree.parse(cssText, { positions: true })
  } catch {
    return results
  }

  csstree.walk(ast, (node: csstree.CssNode) => {
    if (node.type === "Url") {
      let raw = ""
      if (typeof node.value === "string") {
        raw = node.value
      } else if (node.value && typeof (node.value as { value?: string }).value === "string") {
        raw = (node.value as { value: string }).value
      }

      const trimmed = raw.trim()
      if (trimmed && !trimmed.startsWith("data:") && !trimmed.startsWith("#")) {
        const resolved = resolveCssUrl(trimmed, cssSourceUrl)
        if (!seen.has(resolved)) {
          seen.add(resolved)
          results.push({ rawUrl: trimmed, resolvedUrl: resolved, type: "url" })
        }
      }
    } else if (node.type === "Atrule" && node.name === "import" && node.prelude) {
      csstree.walk(node.prelude, (child: csstree.CssNode) => {
        if (child.type === "String") {
          const trimmed = child.value.trim()
          if (trimmed && !trimmed.startsWith("data:") && !trimmed.startsWith("#")) {
            const resolved = resolveCssUrl(trimmed, cssSourceUrl)
            if (!seen.has(resolved)) {
              seen.add(resolved)
              results.push({ rawUrl: trimmed, resolvedUrl: resolved, type: "import" })
            }
          }
        }
      })
    }
  })

  return results
}

/**
 * Rewrites CSS text: replaces internal @import and url(...) references with local relative paths
 * and records provenance audit comments.
 */
export function rewriteCss(cssText: string, options: RewriteCssOptions): RewriteCssResult {
  let ast: csstree.CssNode
  try {
    ast = csstree.parse(cssText, {
      positions: true,
      context: options.context ?? "stylesheet",
    })
  } catch {
    // If CSS has invalid syntax, return unmodified
    return { css: cssText, modified: false, rewrittenCount: 0 }
  }

  interface SliceReplacement {
    start: number
    end: number
    replacement: string
  }

  const replacements: SliceReplacement[] = []
  const handledOffsets = new Set<number>()

  csstree.walk(ast, (node: csstree.CssNode) => {
    if (node.type === "Url" && node.loc) {
      let raw = ""
      if (typeof node.value === "string") {
        raw = node.value
      } else if (node.value && typeof (node.value as { value?: string }).value === "string") {
        raw = (node.value as { value: string }).value
      }

      const trimmed = raw.trim()
      if (trimmed.startsWith("data:") || trimmed.startsWith("#")) {
        return
      }

      const resolved = resolveCssUrl(trimmed, options.cssSourceUrl)
      const targetRelPath = options.resolveRelativePath(resolved, trimmed)
      if (targetRelPath) {
        handledOffsets.add(node.loc.start.offset)
        replacements.push({
          start: node.loc.start.offset,
          end: node.loc.end.offset,
          replacement: `url("${targetRelPath}") /* htdr-original: ${trimmed} */`,
        })
      }
    } else if (node.type === "Atrule" && node.name === "import" && node.prelude) {
      csstree.walk(node.prelude, (child: csstree.CssNode) => {
        if (child.type === "String" && child.loc && !handledOffsets.has(child.loc.start.offset)) {
          const trimmed = child.value.trim()
          if (trimmed.startsWith("data:") || trimmed.startsWith("#")) {
            return
          }

          const resolved = resolveCssUrl(trimmed, options.cssSourceUrl)
          const targetRelPath = options.resolveRelativePath(resolved, trimmed)
          if (targetRelPath) {
            handledOffsets.add(child.loc.start.offset)
            replacements.push({
              start: child.loc.start.offset,
              end: child.loc.end.offset,
              replacement: `url("${targetRelPath}") /* htdr-original: ${trimmed} */`,
            })
          }
        }
      })
    }
  })

  if (replacements.length === 0) {
    return { css: cssText, modified: false, rewrittenCount: 0 }
  }

  // Sort replacements in reverse order of start offset so indices don't shift
  replacements.sort((a, b) => b.start - a.start)

  let result = cssText
  for (const rep of replacements) {
    result = result.slice(0, rep.start) + rep.replacement + result.slice(rep.end)
  }

  // Prepend provenance header for standalone CSS files
  if (!options.isInline && options.cssSourceUrl) {
    result = `/* [htdr-modified] original-source: ${options.cssSourceUrl} */\n\n` + result
  }

  return {
    css: result,
    modified: true,
    rewrittenCount: replacements.length,
  }
}
