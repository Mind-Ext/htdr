import {
  DEFAULT_SETTINGS,
  splitRuleHosts,
  type StyleOverrideRule,
  type StyleOverrideMode,
} from "../shared/settings.ts"
import { builtInStyleCss, DEFAULT_LAYOUT_WIDTH } from "../shared/site_layouts.ts"
import { computeReadabilityPrune } from "./readability.ts"

export const LAYOUT_OVERRIDE_STYLE_ID = "htdr-layout-override"
export const AUTO_PRUNED_ATTR = "data-htdr-auto-pruned"

const READABILITY_PRUNE_CSS = `
  [${AUTO_PRUNED_ATTR}="true"] {
    display: none !important;
  }
  [${AUTO_PRUNED_ATTR}="sprite"] {
    position: absolute !important;
    width: 0 !important;
    height: 0 !important;
    overflow: hidden !important;
    pointer-events: none !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
  }
  [data-htdr-layout-wrapper="true"] {
    display: block !important;
    float: none !important;
    width: 100% !important;
    max-width: none !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    padding-left: 0 !important;
    padding-right: 0 !important;
  }
  [data-htdr-layout-target="true"] {
    display: block !important;
    float: none !important;
    width: 100% !important;
    max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
    margin-left: auto !important;
    margin-right: auto !important;
    padding-left: 16px !important;
    padding-right: 16px !important;
    box-sizing: border-box !important;
  }
`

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

export function resolveHostLayoutCss(
  hostname: string,
  rules: StyleOverrideRule[] = DEFAULT_SETTINGS.pruneRules,
): string | null {
  if (!hostname) return null
  const normalized = hostname.toLowerCase()
  let bestHost = ""
  let bestCss: string | null = null
  let bestIsDefault = false
  for (const rule of rules) {
    if (rule.styleEnabled === false) continue
    const css = rule.isDefault ? builtInStyleCss(rule.host) : rule.styleCss
    if (!css) continue
    for (const pattern of splitRuleHosts(rule.host)) {
      if (
        (normalized === pattern || normalized.endsWith("." + pattern)) &&
        (pattern.length > bestHost.length ||
          (pattern.length === bestHost.length && (bestIsDefault || !rule.isDefault)))
      ) {
        bestHost = pattern
        bestCss = css
        bestIsDefault = rule.isDefault === true
      }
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

function findGenericLayoutTarget(
  doc: Document,
  container: HTMLElement,
): { target: HTMLElement; parent: HTMLElement | null } | null {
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
      const parent = container.parentElement
      if (parent && parent !== doc.body && parent !== doc.documentElement) {
        const parentCs = win.getComputedStyle(parent)
        const visibleSiblings = Array.from(parent.children).filter((ch) =>
          isVisibleContentElement(ch, win),
        )
        if (visibleSiblings.length === 1 && isFlexOrGridDisplay(parentCs.display)) {
          return { target: container, parent }
        }
      }
      return { target: container, parent: null }
    }
    return null
  }

  // 2. Container spans full width, check for an off-center/floated inner column
  const inner = findSingleOffCenterChildColumn(container, win, vw)
  if (inner) return inner

  // 3. Container expanded overly wide (>960px on desktop) after sidebar pruning
  if (rect.width > 960 && vw > 1024 && container !== doc.body) {
    return { target: container, parent: null }
  }

  // 4. Narrow viewport horizontal overflow (e.g. wide tables or equations on mobile)
  if (vw <= 768 && doc.documentElement.scrollWidth > vw + 2) {
    return { target: container, parent: null }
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

type LayoutOverrideConfig = {
  css: string | null
  automaticFallback: boolean
}

export function getLayoutOverrideConfig(
  sourceUrl: string | null | undefined,
  mode: StyleOverrideMode,
  rules: StyleOverrideRule[],
): LayoutOverrideConfig {
  const css = mode === "never" ? null : resolveHostLayoutCss(extractHostname(sourceUrl), rules)
  return { css, automaticFallback: !css && mode === "automatic-fallback" }
}

const undoOverrides = new WeakMap<Document, () => void>()

export function removeLayoutOverride(doc: Document): boolean {
  const undo = undoOverrides.get(doc)
  if (!undo) return false
  undo()
  undoOverrides.delete(doc)
  return true
}

/**
 * Injects layout normalization CSS and mobile overflow protection into the reader
 * document for the pruned article.
 */
export function applyLayoutOverride(
  doc: Document,
  container: HTMLElement,
  options?: { sourceUrl?: string | null; config?: LayoutOverrideConfig },
): boolean {
  if (doc.getElementById(LAYOUT_OVERRIDE_STYLE_ID)) {
    return false
  }

  const config =
    options?.config ??
    getLayoutOverrideConfig(
      options?.sourceUrl,
      DEFAULT_SETTINGS.styleOverrideMode,
      DEFAULT_SETTINGS.pruneRules,
    )
  const readability = config.automaticFallback ? computeReadabilityPrune(doc) : null
  const generic =
    config.automaticFallback && !readability ? findGenericLayoutTarget(doc, container) : null
  const css =
    config.css ?? (readability ? READABILITY_PRUNE_CSS : generic ? GENERIC_FALLBACK_CSS : null)
  if (!css) {
    return false
  }

  const restoreMarkers: Array<() => void> = []
  const mark = (element: Element, name: string, value = "true") => {
    const previous = element.getAttribute(name)
    element.setAttribute(name, value)
    restoreMarkers.push(() => {
      if (previous === null) element.removeAttribute(name)
      else element.setAttribute(name, previous)
    })
  }
  if (readability) {
    for (const el of readability.hiddenElements) mark(el, AUTO_PRUNED_ATTR, "true")
    for (const el of readability.visuallyHiddenSpriteHolders) mark(el, AUTO_PRUNED_ATTR, "sprite")
    if (readability.layoutTarget) mark(readability.layoutTarget, "data-htdr-layout-target")
    for (const el of readability.collapsedAncestors) mark(el, "data-htdr-layout-wrapper")
  } else if (generic) {
    mark(generic.target, "data-htdr-layout-target")
    if (generic.parent) mark(generic.parent, "data-htdr-layout-parent")
  }
  // Keep the mobile viewport stable when styles are replaced or disabled.
  ensureViewportMeta(doc)

  const style = doc.createElement("style")
  style.id = LAYOUT_OVERRIDE_STYLE_ID
  style.setAttribute("data-htdr-injected", "true")
  style.textContent = `${css}\n${MOBILE_OVERFLOW_CSS}`
  ;(doc.head || doc.documentElement).appendChild(style)
  undoOverrides.set(doc, () => {
    style.remove()
    for (const restore of restoreMarkers) restore()
  })
  return true
}
