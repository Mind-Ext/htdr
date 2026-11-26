/**
 * Per-host and generic fallback CSS layout overrides applied by the reader
 * after DOM pruning removes sidebars, headers, and floating panels.
 *
 * Hardcoded for now; intended to move into user settings later.
 */

export const LAYOUT_OVERRIDE_STYLE_ID = "htdr-layout-override"
export const DEFAULT_LAYOUT_WIDTH = "820px"

export const HOST_LAYOUT_CSS: Record<string, string> = {
  "nature.com": `
    .c-article-main { justify-content: center !important; }
    main.js-main-column {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "link.springer.com": `
    .c-article-main { justify-content: center !important; }
    main.js-main-column, .app-article-masthead {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "sciencedirect.com": `
    .inner-grid, #mathjax-container.main-content { display: block !important; }
    main#main, .body-area, .publication-details-area, .content-details-area {
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    main#main {
      box-sizing: border-box !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
    }
  `,
  "biorxiv.org": `
    .jcore-2col-layout {
      width: auto !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .main-content-wrapper {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "jneurosci.org": `
    .jcore-2col-layout {
      width: auto !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .main-content-wrapper, .top-wrapper {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "pnas.org": `
    .core-container {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "journals.plos.org": `
    main#main-content, .set-grid, header.title-block, section.article-body, div.article-content {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    @media (max-width: 768px) {
      main#main-content {
        padding-left: 16px !important;
        padding-right: 16px !important;
      }
      header.title-block .classifications,
      header.title-block .article-title-etc,
      header.title-block .title-authors,
      header.title-block #artTitle,
      header.title-block #author-list,
      header.title-block .date-doi,
      .article-content figshare-widget,
      .article-content .article-text {
        width: auto !important;
        max-width: 100% !important;
      }
      .carousel-wrapper, .slider {
        max-width: 100% !important;
        overflow-x: hidden !important;
      }
    }
  `,
  "cell.com": `
    .widget.axelPublicationContent article, .widget.axelPublicationContent article > div {
      display: block !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .widget.axelPublicationContent article .core-container, .core-content-inner {
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    @media (max-width: 768px) {
      .display-formula, .display-formula .inner {
        max-width: 100% !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
      }
    }
  `,
  "onlinelibrary.wiley.com": `
    .row.article-row { justify-content: center !important; }
    #article__content {
      float: none !important;
      flex: 0 1 var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "science.org": `
    main#main .article-container > article {
      box-sizing: border-box !important;
      display: block !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
    }
    main#main .article-container > article > header,
    main#main .article-container > article > div,
    main#main .article-container > article .core-container {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
}

const GENERIC_FALLBACK_CSS = `
  [data-htdr-layout-parent="true"] {
    display: block !important;
    max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
    width: 100% !important;
    margin-left: auto !important;
    margin-right: auto !important;
  }
  [data-htdr-layout-target="true"] {
    float: none !important;
    width: 100% !important;
    max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
    margin-left: auto !important;
    margin-right: auto !important;
  }
`

/** Mobile overflow protection appended alongside any active layout override. */
export const MOBILE_OVERFLOW_CSS = `
  @media (max-width: 768px) {
    html, body {
      max-width: 100% !important;
      overflow-x: clip !important;
    }
    [data-htdr-layout-target="true"],
    [data-htdr-layout-parent="true"],
    main,
    article {
      box-sizing: border-box !important;
      min-width: 0 !important;
      max-width: 100% !important;
      overflow-wrap: anywhere !important;
    }
    main :where(div, section, header, footer, aside, h1, h2, h3, h4, p, ul, ol, li, figure, figcaption, blockquote),
    article :where(div, section, header, footer, aside, h1, h2, h3, h4, p, ul, ol, li, figure, figcaption, blockquote) {
      box-sizing: border-box !important;
      min-width: 0;
      max-width: 100% !important;
    }
    img, video, canvas, iframe {
      max-width: 100% !important;
      height: auto !important;
    }
    table {
      display: block !important;
      max-width: 100% !important;
      overflow-x: auto !important;
    }
    pre {
      max-width: 100% !important;
      overflow-x: auto !important;
    }
    mjx-container, .MathJax, .MathJax_Display, .katex-display, .display-formula {
      max-width: 100% !important;
      overflow-x: auto !important;
      overflow-y: hidden !important;
    }
  }
`

const IGNORED_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE"])

export function extractHostname(sourceUrl?: string | null): string {
  if (!sourceUrl) return ""
  try {
    return new URL(sourceUrl).hostname.toLowerCase()
  } catch {
    return ""
  }
}

export function resolveHostLayoutCss(hostname: string): string | null {
  if (!hostname) return null
  const normalized = hostname.toLowerCase()
  let bestHost = ""
  let bestCss: string | null = null
  for (const [hostPattern, css] of Object.entries(HOST_LAYOUT_CSS)) {
    const pattern = hostPattern.toLowerCase()
    if (
      (normalized === pattern || normalized.endsWith("." + pattern)) &&
      pattern.length > bestHost.length
    ) {
      bestHost = pattern
      bestCss = css
    }
  }
  return bestCss
}

function isVisibleContentElement(el: Element, win: Window): el is HTMLElement {
  if (el.nodeType !== 1 || typeof (el as HTMLElement).getBoundingClientRect !== "function") {
    return false
  }
  if (IGNORED_TAGS.has(el.tagName.toUpperCase())) return false
  if (el.getAttribute("data-htdr-injected") === "true") return false
  const cs = win.getComputedStyle(el)
  if (cs.display === "none" || cs.visibility === "hidden") return false
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function isFlexOrGridDisplay(display: string): boolean {
  return (
    display === "flex" ||
    display === "inline-flex" ||
    display === "grid" ||
    display === "inline-grid"
  )
}

function isFloated(floatValue: string): boolean {
  return (
    floatValue === "left" ||
    floatValue === "right" ||
    floatValue === "inline-start" ||
    floatValue === "inline-end"
  )
}

function isOffCenter(rect: DOMRect, viewportWidth: number): boolean {
  const rightGap = viewportWidth - rect.right
  return Math.abs(rect.left - rightGap) > 64
}

function findSingleOffCenterChildColumn(
  root: HTMLElement,
  win: Window,
  viewportWidth: number,
  depth = 0,
): { target: HTMLElement; parent: HTMLElement | null } | null {
  if (depth > 2) return null
  const children = Array.from(root.children).filter((ch) => isVisibleContentElement(ch, win))
  if (children.length === 0) return null

  const rootStyle = win.getComputedStyle(root)
  const narrowChildren = children.filter((ch) => {
    const r = ch.getBoundingClientRect()
    return r.width < viewportWidth * 0.85
  })

  // Single visible narrow column inside a wider wrapper (e.g. leftover grid/flex track or float)
  if (children.length === 1 && narrowChildren.length === 1) {
    const child = narrowChildren[0]
    const childStyle = win.getComputedStyle(child)
    const rect = child.getBoundingClientRect()
    if (
      isFloated(childStyle.float) ||
      isFlexOrGridDisplay(rootStyle.display) ||
      isOffCenter(rect, viewportWidth)
    ) {
      return {
        target: child,
        parent: isFlexOrGridDisplay(rootStyle.display) ? root : null,
      }
    }
    return findSingleOffCenterChildColumn(child, win, viewportWidth, depth + 1)
  }

  // Multiple children: check if exactly one substantial floated/off-center column exists
  const substantial = children.filter((ch) => {
    const r = ch.getBoundingClientRect()
    return r.height >= 120 && r.width >= 200
  })
  if (substantial.length === 1) {
    const only = substantial[0]
    const r = only.getBoundingClientRect()
    const cs = win.getComputedStyle(only)
    if (r.width < viewportWidth * 0.85 && (isFloated(cs.float) || isOffCenter(r, viewportWidth))) {
      return {
        target: only,
        parent: isFlexOrGridDisplay(rootStyle.display) ? root : null,
      }
    }
  }

  return null
}

function applyGenericLayoutFallback(doc: Document, container: HTMLElement): string | null {
  const win = doc.defaultView
  if (!win) return null

  const vw = doc.documentElement?.clientWidth || win.innerWidth || 0
  if (vw <= 0) return null

  const rect = container.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null

  // 1. Container itself is readable-width or narrower, and off-center (or floated)
  if (rect.width <= 960 && rect.width < vw * 0.85) {
    const cs = win.getComputedStyle(container)
    if (isFloated(cs.float) || isOffCenter(rect, vw)) {
      container.setAttribute("data-htdr-layout-target", "true")
      const parent = container.parentElement
      if (parent && parent !== doc.body && parent !== doc.documentElement) {
        const parentCs = win.getComputedStyle(parent)
        const visibleSiblings = Array.from(parent.children).filter((ch) =>
          isVisibleContentElement(ch, win),
        )
        if (visibleSiblings.length === 1 && isFlexOrGridDisplay(parentCs.display)) {
          parent.setAttribute("data-htdr-layout-parent", "true")
        }
      }
      return GENERIC_FALLBACK_CSS
    }
    return null
  }

  // 2. Container spans full width, check for an off-center/floated inner column
  const inner = findSingleOffCenterChildColumn(container, win, vw)
  if (inner) {
    inner.target.setAttribute("data-htdr-layout-target", "true")
    if (inner.parent) {
      inner.parent.setAttribute("data-htdr-layout-parent", "true")
    }
    return GENERIC_FALLBACK_CSS
  }

  // 3. Container expanded overly wide (>960px on desktop) after sidebar pruning
  if (rect.width > 960 && vw > 1024 && container !== doc.body) {
    container.setAttribute("data-htdr-layout-target", "true")
    return GENERIC_FALLBACK_CSS
  }

  // 4. Narrow viewport horizontal overflow (e.g. wide tables or equations on mobile)
  if (vw <= 768 && doc.documentElement.scrollWidth > vw + 2) {
    container.setAttribute("data-htdr-layout-target", "true")
    return GENERIC_FALLBACK_CSS
  }

  return null
}

function ensureViewportMeta(doc: Document): void {
  if (doc.querySelector('meta[name="viewport"]')) {
    return
  }
  const head = doc.head || doc.documentElement
  if (!head) {
    return
  }
  const meta = doc.createElement("meta")
  meta.name = "viewport"
  meta.content = "width=device-width, initial-scale=1"
  meta.setAttribute("data-htdr-injected", "true")
  head.appendChild(meta)
}

/**
 * Injects layout normalization CSS and mobile overflow protection into the reader
 * document for the pruned article. Uses hardcoded per-host overrides first, falling
 * back to generic layout detection.
 */
export function applyLayoutOverride(
  doc: Document,
  container: HTMLElement,
  options?: { sourceUrl?: string | null },
): boolean {
  if (doc.getElementById(LAYOUT_OVERRIDE_STYLE_ID)) {
    return false
  }

  const hostname = extractHostname(options?.sourceUrl)
  const css = resolveHostLayoutCss(hostname) ?? applyGenericLayoutFallback(doc, container)
  if (!css) {
    return false
  }

  ensureViewportMeta(doc)

  const style = doc.createElement("style")
  style.id = LAYOUT_OVERRIDE_STYLE_ID
  style.setAttribute("data-htdr-injected", "true")
  style.textContent = `${css}\n${MOBILE_OVERFLOW_CSS}`
  ;(doc.head || doc.documentElement).appendChild(style)
  return true
}
