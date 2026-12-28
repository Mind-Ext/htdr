import type { Settings } from "../shared/settings.ts"
import { computed, signal } from "@preact/signals"
import type { HighlightStyle } from "@recogito/text-annotator"
import {
  DEFAULT_PORT as DEFAULT_DAEMON_PORT,
  PORT_SCAN_RANGE as DAEMON_PORT_ATTEMPTS,
  discoverActiveDaemon,
  isDaemonPort,
  probeDaemon,
} from "../shared/ports.ts"
import {
  HTDR_DATA_HEADER,
  type HtdrData,
  type HtdrMetadata,
  type W3CAnnotation,
} from "../shared/types.ts"
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_PALETTE,
  THEME_STORAGE_KEY,
  resolveHighlightColors,
  type HighlightColor,
  type HighlightMode,
  type HighlightStyleConfig,
  isValidThemeMode,
  type PaletteEntry,
  type ThemeMode,
} from "../ui/tokens.ts"

export {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_PALETTE,
  THEME_STORAGE_KEY,
  resolveHighlightColors,
  type HighlightColor,
  type HighlightMode,
  type HighlightStyleConfig,
  type PaletteEntry,
  type ThemeMode,
}

export type PopupMode = "toolbar" | "editor" | "viewer"

export interface PopupRect {
  top: number
  left: number
  width: number
  height: number
  bottom: number
}

export interface SelectionState {
  annotationId: string
  mode: PopupMode
  rect: PopupRect
  initialNote?: string
}

export interface MinimapTick {
  id: string
  topPercent: number
  color: HighlightColor
  quote: string
}

export interface OutlineNode {
  id: string
  level: 1 | 2 | 3 | 4
  text: string
  children: OutlineNode[]
}

export interface ParseOutlineOptions {
  pageTitle?: string | null
}

// --- Reactive Signals Store ---

export const DEFAULT_SIDEBAR_WIDTH = 300
export const MIN_SIDEBAR_WIDTH = 200
export const MAX_SIDEBAR_WIDTH = 600
export const SIDEBAR_WIDTH_STORAGE_KEY = "htdr_sidebar_width"
export const DEFAULT_OUTLINE_SIDEBAR_WIDTH = 200
export const MIN_OUTLINE_SIDEBAR_WIDTH = 120
export const MAX_OUTLINE_SIDEBAR_WIDTH = 320
export const OUTLINE_SIDEBAR_WIDTH_STORAGE_KEY = "htdr_outline_sidebar_width"
export const OUTLINE_SIDEBAR_OPEN_STORAGE_KEY = "htdr_outline_sidebar_open"
export const OUTLINE_EXPANDED_STORAGE_PREFIX = "htdr_outline_expanded_"

export function loadPersistedTheme(): ThemeMode {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
      if (isValidThemeMode(raw)) {
        return raw
      }
    }
  } catch {
    // ignore localStorage restrictions
  }
  return "system"
}

export const themeMode = signal<ThemeMode>("system")

export function setThemeMode(mode: ThemeMode): void {
  themeMode.value = mode
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode)
    }
  } catch {
    // ignore localStorage write errors
  }
}

export function clampSidebarWidth(width: number): number {
  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width)))
}

export function loadPersistedSidebarWidth(): number {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
      if (raw) {
        const parsed = Number.parseInt(raw, 10)
        if (!Number.isNaN(parsed)) {
          return clampSidebarWidth(parsed)
        }
      }
    }
  } catch {
    // ignore localStorage restrictions
  }
  return DEFAULT_SIDEBAR_WIDTH
}

export const annotations = signal<W3CAnnotation[]>([])
export const docMetadata = signal<HtdrMetadata>({})
export const currentDocId = signal<string | null>(null)
export const activeSelection = signal<SelectionState | null>(null)
export const isSidebarOpen = signal<boolean>(false)
export const sidebarWidth = signal<number>(DEFAULT_SIDEBAR_WIDTH)

export function setSidebarWidth(width: number): void {
  const clamped = clampSidebarWidth(width)
  sidebarWidth.value = clamped
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped))
    }
  } catch {
    // ignore localStorage write errors
  }
}

export function clampOutlineSidebarWidth(width: number): number {
  return Math.round(Math.max(MIN_OUTLINE_SIDEBAR_WIDTH, Math.min(MAX_OUTLINE_SIDEBAR_WIDTH, width)))
}

export function loadPersistedOutlineSidebarWidth(): number {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(OUTLINE_SIDEBAR_WIDTH_STORAGE_KEY)
      if (raw) {
        const parsed = Number.parseInt(raw, 10)
        if (!Number.isNaN(parsed)) {
          return clampOutlineSidebarWidth(parsed)
        }
      }
    }
  } catch {
    // ignore localStorage restrictions
  }
  return DEFAULT_OUTLINE_SIDEBAR_WIDTH
}

export function loadPersistedOutlineSidebarOpen(): boolean {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(OUTLINE_SIDEBAR_OPEN_STORAGE_KEY)
      if (raw === "true") return true
      if (raw === "false") return false
    }
  } catch {
    // ignore localStorage restrictions
  }
  return false
}

export function getOutlineExpandedStorageKey(docId: string | null): string | null {
  if (!docId) return null
  return `${OUTLINE_EXPANDED_STORAGE_PREFIX}${docId}`
}

export function loadPersistedOutlineExpandedIds(docId: string | null): string[] {
  const key = getOutlineExpandedStorageKey(docId)
  if (!key) return []
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(key)
      if (raw) {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          return parsed.filter((id): id is string => typeof id === "string" && id.length > 0)
        }
      }
    }
  } catch {
    // ignore localStorage restrictions or malformed JSON
  }
  return []
}

export const isOutlineSidebarOpen = signal<boolean>(false)
export const outlineSidebarWidth = signal<number>(DEFAULT_OUTLINE_SIDEBAR_WIDTH)
export const outlineTree = signal<OutlineNode[]>([])
export const outlineExpandedIds = signal<string[]>([])
export const outlineExpandedSet = computed(() => new Set(outlineExpandedIds.value))

export function setOutlineSidebarOpen(open: boolean): void {
  isOutlineSidebarOpen.value = open
  if (
    open &&
    isSidebarOpen.value &&
    typeof window !== "undefined" &&
    window.innerWidth > 0 &&
    outlineSidebarWidth.value + sidebarWidth.value + 48 > window.innerWidth
  ) {
    isSidebarOpen.value = false
  }
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(OUTLINE_SIDEBAR_OPEN_STORAGE_KEY, String(open))
    }
  } catch {
    // ignore localStorage write errors
  }
}

export function setOutlineSidebarWidth(width: number): void {
  const clamped = clampOutlineSidebarWidth(width)
  outlineSidebarWidth.value = clamped
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(OUTLINE_SIDEBAR_WIDTH_STORAGE_KEY, String(clamped))
    }
  } catch {
    // ignore localStorage write errors
  }
}

export function setOutlineExpandedIds(
  ids: string[],
  docId: string | null = currentDocId.value,
): void {
  const unique = Array.from(new Set(ids))
  outlineExpandedIds.value = unique
  const key = getOutlineExpandedStorageKey(docId)
  if (!key) return
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(key, JSON.stringify(unique))
    }
  } catch {
    // ignore localStorage write errors
  }
}

export function toggleOutlineNodeExpanded(
  nodeId: string,
  docId: string | null = currentDocId.value,
): void {
  const current = outlineExpandedIds.value
  if (current.includes(nodeId)) {
    setOutlineExpandedIds(
      current.filter((id) => id !== nodeId),
      docId,
    )
  } else {
    setOutlineExpandedIds([...current, nodeId], docId)
  }
}

export function collectOutlineExpandableIds(
  nodes: OutlineNode[],
  acc: Set<string> = new Set(),
): Set<string> {
  for (const node of nodes) {
    if (node.children.length > 0) {
      acc.add(node.id)
      collectOutlineExpandableIds(node.children, acc)
    }
  }
  return acc
}

export function countOutlineNodes(nodes: OutlineNode[]): number {
  let total = 0
  for (const node of nodes) {
    total += 1 + countOutlineNodes(node.children)
  }
  return total
}

export const outlineTotalCount = computed(() => countOutlineNodes(outlineTree.value))

const outlineHeadingElements = new Map<string, HTMLElement>()

export function getOutlineHeadingElement(id: string): HTMLElement | undefined {
  return outlineHeadingElements.get(id)
}

/**
 * Extracts clean human-readable label text from a heading element by stripping
 * MathML `<annotation>`/`<annotation-xml>` duplicates and inline footnotes.
 */
export function extractHeadingLabelText(heading: HTMLElement): string {
  const clone = heading.cloneNode(true) as HTMLElement
  const removable = clone.querySelectorAll(
    "annotation, annotation-xml, .ltx_note, .ltx_role_footnote, sup.ltx_note_mark, script, style",
  )
  for (const el of removable) {
    el.remove()
  }
  const mathEls = clone.querySelectorAll("math[alttext]")
  for (const mathEl of mathEls) {
    const alt = mathEl.getAttribute("alttext")?.trim()
    if (alt && !(mathEl.textContent ?? "").trim()) {
      mathEl.textContent = alt
    }
  }
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim()
}

function normalizeOutlineTitle(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().toLowerCase()
}

function addNormalizedTitle(titles: Set<string>, raw: string | null | undefined): void {
  const normalized = normalizeOutlineTitle(raw)
  if (normalized) {
    titles.add(normalized)
  }
}

function collectPageTitleCandidates(
  doc: Document | null,
  explicitPageTitle?: string | null,
): Set<string> {
  const titles = new Set<string>()
  addNormalizedTitle(titles, explicitPageTitle)

  if (doc) {
    const rawDocTitle = doc.title ?? ""
    addNormalizedTitle(titles, rawDocTitle)
    if (rawDocTitle) {
      const cleanedDocTitle = rawDocTitle
        .replace(/^\[[0-9]{4}\.[0-9]{4,5}(?:v[0-9]+)?\]\s*/i, "")
        .replace(/\s*(\||-)\s*(arXiv|Nature|ScienceDirect|SpringerLink|OpenReview).*$/i, "")
        .trim()
      addNormalizedTitle(titles, cleanedDocTitle)
    }

    const metaSelectors = [
      'meta[name="citation_title" i]',
      'meta[name="dc.title" i]',
      'meta[property="og:title" i]',
    ]
    for (const selector of metaSelectors) {
      const content = doc.querySelector(selector)?.getAttribute("content")
      addNormalizedTitle(titles, content)
    }
  }

  return titles
}

/**
 * Parses `h1`-`h4` headings inside `container` into a hierarchical outline tree,
 * ignoring `h1` headings that match the page title, promoting remaining heading levels
 * when no `h1` remains so the shallowest kept heading sits at level 1, and assigning
 * deterministic target IDs only to heading elements that have no ID and no parent section ID.
 */
export function parseDocumentOutline(
  container: ParentNode | null | undefined,
  options?: ParseOutlineOptions,
): OutlineNode[] {
  outlineHeadingElements.clear()
  if (!container || typeof container.querySelectorAll !== "function") {
    return []
  }

  const headings = Array.from(container.querySelectorAll<HTMLElement>("h1, h2, h3, h4"))
  const root: OutlineNode[] = []
  const stack: OutlineNode[] = []
  const usedIds = new Set<string>()
  const containerNode = container as Node
  const doc =
    containerNode.nodeType === 9
      ? (containerNode as Document)
      : (containerNode.ownerDocument ?? (typeof document !== "undefined" ? document : null))
  const explicitTitle =
    options && "pageTitle" in options ? options.pageTitle : docMetadata.value.title
  const pageTitles = collectPageTitleCandidates(doc, explicitTitle)

  const kept: Array<{ heading: HTMLElement; text: string; rawLevel: 1 | 2 | 3 | 4 }> = []
  let minLevel = 4

  for (const heading of headings) {
    if (heading.closest("#htdr-root, [data-htdr-injected], [data-htdr-auto-pruned]")) {
      continue
    }

    const rawText = extractHeadingLabelText(heading)
    if (!rawText) {
      continue
    }

    const tag = heading.tagName.toLowerCase()
    const rawLevel: 1 | 2 | 3 | 4 = tag === "h1" ? 1 : tag === "h2" ? 2 : tag === "h3" ? 3 : 4

    // Many papers render the document title as an h1; omit it so sections start at the top level.
    if (rawLevel === 1 && pageTitles.has(normalizeOutlineTitle(rawText))) {
      continue
    }

    if (rawLevel < minLevel) {
      minLevel = rawLevel
    }
    kept.push({ heading, text: rawText, rawLevel })
  }

  const levelShift = kept.length > 0 ? minLevel - 1 : 0
  let fallbackIndex = 0
  for (const { heading, text: rawText, rawLevel } of kept) {
    const level = (rawLevel - levelShift) as 1 | 2 | 3 | 4

    const ownId = heading.id.trim()
    let targetId = ownId
    let usedParentSectionId = false
    if (!targetId) {
      const parentSection = heading.parentElement
      if (
        parentSection &&
        parentSection.id.trim() &&
        /^(section|article|div)$/i.test(parentSection.tagName) &&
        parentSection.firstElementChild === heading &&
        !usedIds.has(parentSection.id.trim())
      ) {
        targetId = parentSection.id.trim()
        usedParentSectionId = true
      }
    }

    if (!targetId || usedIds.has(targetId)) {
      do {
        fallbackIndex += 1
        targetId = `htdr-heading-${fallbackIndex}`
      } while (usedIds.has(targetId) || (doc && doc.getElementById(targetId)))
      if (!ownId && !usedParentSectionId) {
        heading.id = targetId
      }
    }

    usedIds.add(targetId)
    outlineHeadingElements.set(targetId, heading)

    const node: OutlineNode = {
      id: targetId,
      level,
      text: rawText,
      children: [],
    }

    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop()
    }

    if (stack.length === 0) {
      root.push(node)
    } else {
      stack[stack.length - 1].children.push(node)
    }

    stack.push(node)
  }

  return root
}

export const isBannerCollapsed = signal<boolean>(false)
export const isReadOnlyMode = signal<boolean>(false)
export const isDaemonOnline = signal<boolean | null>(null)

export { DEFAULT_DAEMON_PORT, DAEMON_PORT_ATTEMPTS, isDaemonPort }
export const daemonBaseUrl = signal<string>(`http://127.0.0.1:${DEFAULT_DAEMON_PORT}`)
export const searchQuery = signal<string>("")
export const syncStatus = signal<{ text: string; color: string }>({
  text: "htdr: ready",
  color: "#51cf66",
})
export const highlightStyleConfig = signal<HighlightStyleConfig>({
  color: "yellow",
  mode: "fill-and-underline",
})
export const readerSettings = signal<Settings | null>(null)
export const settingsWarning = signal<string | null>(null)
export const paperSurfaceTheme = signal<"light" | "dark" | null>(null)

function parseCssRgba(value: string): { r: number; g: number; b: number; a: number } | null {
  const trimmed = value.trim().toLowerCase()
  if (!trimmed || trimmed === "transparent") return null
  const match = trimmed.match(/^rgba?\(\s*([^)]+)\s*\)$/)
  if (!match) return null
  const body = match[1].trim()
  let rgbPart = body
  let alphaStr: string | undefined
  if (body.includes("/")) {
    const parts = body.split("/")
    if (parts.length !== 2) return null
    rgbPart = parts[0].trim()
    alphaStr = parts[1].trim()
  }
  const channels = rgbPart.includes(",")
    ? rgbPart.split(",").map((s) => s.trim())
    : rgbPart.split(/\s+/).filter(Boolean)
  if (channels.length === 4 && alphaStr === undefined) {
    alphaStr = channels.pop()
  }
  if (channels.length !== 3) return null
  const nums = channels.map((c) => Number.parseFloat(c))
  if (nums.some((n) => !Number.isFinite(n))) return null
  let a = 1
  if (alphaStr !== undefined) {
    a = alphaStr.endsWith("%") ? Number.parseFloat(alphaStr) / 100 : Number.parseFloat(alphaStr)
    if (!Number.isFinite(a)) return null
    a = Math.max(0, Math.min(1, a))
  }
  return { r: nums[0], g: nums[1], b: nums[2], a }
}

/**
 * Detects whether the rendered paper surface behind `container` is dark or light
 * by inspecting computed background colors up to `document.documentElement`.
 * Returns `null` when computed styles are unavailable or indeterminate (e.g. unstyled test DOM).
 */
export function detectPaperSurfaceTheme(
  container: Element | null | undefined,
  doc: Document,
): "light" | "dark" | null {
  const win = doc.defaultView
  if (!win || typeof win.getComputedStyle !== "function") return null

  const ancestors: Element[] = []
  let cur: Element | null = container ?? doc.body ?? doc.documentElement
  while (cur) {
    ancestors.push(cur)
    cur = cur.parentElement
  }
  if (doc.body && !ancestors.includes(doc.body)) ancestors.push(doc.body)
  if (doc.documentElement && !ancestors.includes(doc.documentElement)) {
    ancestors.push(doc.documentElement)
  }

  const layers: Array<{ r: number; g: number; b: number; a: number }> = []
  let sawOpaque = false
  let sawAnyBgValue = false
  for (const el of ancestors) {
    const bg = win.getComputedStyle(el).backgroundColor
    if (bg && bg.trim().length > 0) sawAnyBgValue = true
    const parsed = parseCssRgba(bg)
    if (!parsed || parsed.a <= 0) continue
    layers.push(parsed)
    if (parsed.a >= 0.99) {
      sawOpaque = true
      break
    }
  }

  const rootScheme = (
    win.getComputedStyle(doc.documentElement).colorScheme ||
    (doc.body ? win.getComputedStyle(doc.body).colorScheme : "") ||
    ""
  )
    .trim()
    .toLowerCase()

  if (!sawOpaque && layers.length === 0 && !sawAnyBgValue && !rootScheme) {
    return null
  }

  const prefersDark =
    typeof win.matchMedia === "function" && win.matchMedia("(prefers-color-scheme: dark)").matches
  const tokens = rootScheme.split(/\s+/).filter(Boolean)
  const canvasIsDark = tokens.includes("dark") && (!tokens.includes("light") || prefersDark)

  let r = canvasIsDark ? 20 : 255
  let g = canvasIsDark ? 21 : 255
  let b = canvasIsDark ? 23 : 255
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]
    r = layer.r * layer.a + r * (1 - layer.a)
    g = layer.g * layer.a + g * (1 - layer.a)
    b = layer.b * layer.a + b * (1 - layer.a)
  }

  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return luminance < 0.5 ? "dark" : "light"
}
export function isDarkModeActive(): boolean {
  if (themeMode.value === "dark") return true
  if (
    themeMode.value === "system" &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return true
  }
  return false
}

export const readerPalette = computed(() => {
  const isDark = isDarkModeActive()
  const settings = readerSettings.value
  if (!settings) {
    if (!isDark) return HIGHLIGHT_PALETTE
    return Object.fromEntries(
      HIGHLIGHT_COLORS.map((key) => {
        const base = HIGHLIGHT_PALETTE[key]
        const resolved = resolveHighlightColors(base.fill, base.fillOpacity, "dark")
        return [
          key,
          {
            fill: resolved.fill,
            hex: resolved.underline,
            fillOpacity: resolved.fillOpacity,
            rgba: resolved.rgba,
            label: base.label,
          },
        ]
      }),
    ) as Record<HighlightColor, PaletteEntry>
  }
  if (!isDark) {
    return Object.fromEntries(
      HIGHLIGHT_COLORS.map((key) => {
        const style = settings.styles[key]
        return [
          key,
          {
            fill: style.color,
            hex: style.color,
            fillOpacity: style.opacity,
            rgba:
              style.color +
              Math.round(style.opacity * 255)
                .toString(16)
                .padStart(2, "0"),
            label: style.label,
          },
        ]
      }),
    ) as Record<HighlightColor, PaletteEntry>
  }
  return Object.fromEntries(
    HIGHLIGHT_COLORS.map((key) => {
      const style = settings.styles[key]
      const resolved = resolveHighlightColors(style.color, style.opacity, "dark")
      return [
        key,
        {
          fill: resolved.fill,
          hex: resolved.underline,
          fillOpacity: resolved.fillOpacity,
          rgba: resolved.rgba,
          label: style.label,
        },
      ]
    }),
  ) as Record<HighlightColor, PaletteEntry>
})
export function applyReaderSettings(settings: Settings): void {
  readerSettings.value = settings
  setThemeMode(settings.theme)
  const color = settings.defaultHighlightStyle
  highlightStyleConfig.value = { color, mode: settings.styles[color].mode }
}
export const minimapTicks = signal<MinimapTick[]>([])
export const OVERLAY_SCROLLBAR_SAFE_OFFSET = 10
export const minimapRightOffset = signal<number>(0)

/**
 * Computes the right-edge offset (in px) needed for the minimap strip so it does
 * not overlap with native overlay scrollbars (such as Firefox on Linux/macOS/Windows 11).
 *
 * When a browser uses a classic non-overlay scrollbar, `window.innerWidth - documentElement.clientWidth > 0`,
 * meaning `right: 0` on a `position: fixed` element is already positioned to the left of the scrollbar.
 * When a browser uses an overlay scrollbar (`innerWidth === clientWidth`), the native scrollbar floats
 * over the rightmost ~10px of the viewport and intercepts pointer hover/click events.
 */
export function resolveMinimapScrollbarOffset(win?: Window, doc?: Document): number {
  const w = win ?? (typeof window !== "undefined" ? window : undefined)
  const d = doc ?? (typeof document !== "undefined" ? document : undefined)
  if (!w || !d?.documentElement) return 0

  const clientWidth = d.documentElement.clientWidth
  const innerWidth = w.innerWidth
  if (clientWidth > 0 && innerWidth >= clientWidth) {
    const classicGutter = innerWidth - clientWidth
    if (classicGutter > 0) {
      return 0
    }
    return OVERLAY_SCROLLBAR_SAFE_OFFSET
  }

  if (typeof w.navigator?.userAgent === "string" && /firefox/i.test(w.navigator.userAgent)) {
    return OVERLAY_SCROLLBAR_SAFE_OFFSET
  }
  return 0
}

// Computed filtered annotations for sidebar search
export const filteredAnnotations = computed(() => {
  const query = searchQuery.value.toLowerCase().trim()
  if (!query) return annotations.value
  return annotations.value.filter((a) => {
    const text = extractQuoteText(a).toLowerCase()
    const note = extractNoteText(a).toLowerCase()
    return text.includes(query) || note.includes(query)
  })
})

// --- Environment & Metadata Detection ---

declare global {
  interface Window {
    __HTDR_DATA__?: HtdrData
    __HTDR_READER_ACTIVE__?: boolean
  }
}

export function detectLiveDaemon(loc?: Location): boolean {
  const locationObj = loc ?? (typeof window !== "undefined" ? window.location : undefined)
  if (!locationObj) return false
  if (!locationObj.protocol.startsWith("http")) return false

  return locationObj.pathname.startsWith("/read/") || isDaemonPort(locationObj.port)
}

/**
 * Probes a candidate daemon health endpoint via probeDaemon.
 */
export async function probeDaemonHealth(url: string, timeoutMs = 600): Promise<boolean> {
  try {
    const parsed = new URL(url)
    const port = parsed.port
      ? Number.parseInt(parsed.port, 10)
      : parsed.protocol === "https:"
        ? 443
        : 80
    const discovered = await probeDaemon(parsed.hostname, port, { timeoutMs })
    return discovered !== null
  } catch {
    return false
  }
}

/**
 * Probes the local htdr daemon health endpoint via fetch.
 * Probes the default port first, and falls back to scanning alternative daemon
 * ports in the scan range in case the daemon shifted due to port collisions.
 * Sets isDaemonOnline to true if reachable, and updates daemonBaseUrl with the active port.
 */
export async function checkDaemonHealth(
  daemonUrl = `http://127.0.0.1:${DEFAULT_DAEMON_PORT}`,
): Promise<boolean> {
  // If an explicit non-default daemonUrl was provided
  if (daemonUrl !== `http://127.0.0.1:${DEFAULT_DAEMON_PORT}`) {
    const ok = await probeDaemonHealth(daemonUrl, 800)
    isDaemonOnline.value = ok
    if (ok) {
      daemonBaseUrl.value = daemonUrl
    }
    return ok
  }

  const discovered = await discoverActiveDaemon({
    startPort: DEFAULT_DAEMON_PORT,
    scanRange: DAEMON_PORT_ATTEMPTS,
    timeoutMs: 600,
  })

  if (discovered) {
    daemonBaseUrl.value = discovered.url
    isDaemonOnline.value = true
    return true
  }

  isDaemonOnline.value = false
  return false
}

/**
 * Resolves the document ID from DOM meta tags, attributes, URL path, or window.__HTDR_DATA__.
 */
export function detectDocId(doc?: Document, loc?: Location, winData?: HtdrData): string | null {
  const documentObj = doc ?? (typeof document !== "undefined" ? document : undefined)
  const locationObj = loc ?? (typeof window !== "undefined" ? window.location : undefined)
  const dataObj = winData ?? (typeof window !== "undefined" ? window.__HTDR_DATA__ : undefined)

  if (documentObj) {
    const metaTag = documentObj.querySelector('meta[name="htdr-doc-id"]')
    const metaContent = metaTag?.getAttribute("content")
    if (metaContent) return metaContent

    const docAttr = documentObj.documentElement?.dataset?.docId || documentObj.body?.dataset?.docId
    if (docAttr) return docAttr
  }

  if (locationObj) {
    const match = locationObj.pathname.match(/\/read\/([^/]+)/)
    if (match && match[1]) return decodeURIComponent(match[1])
  }

  if (dataObj?.metadata?.id && typeof dataObj.metadata.id === "string") {
    return dataObj.metadata.id
  }

  return null
}

// --- W3C Annotation Extraction & Manipulation Helpers ---

interface BodyLike {
  type?: string
  purpose?: string
  value?: string
  [key: string]: unknown
}

function getBodiesArray(annotation: W3CAnnotation | Record<string, unknown>): BodyLike[] {
  const rawBody = annotation.body ?? annotation.bodies
  if (!rawBody) return []
  if (Array.isArray(rawBody)) {
    return rawBody.filter((b): b is BodyLike => typeof b === "object" && b !== null)
  }
  if (typeof rawBody === "object") {
    return [rawBody as BodyLike]
  }
  return []
}

/**
 * Returns true if the annotation's target includes at least one text selector.
 */
export function hasTextSelector(annotation: W3CAnnotation | Record<string, unknown>): boolean {
  const target = annotation.target
  if (!target) return false

  const targets = Array.isArray(target) ? target : [target]
  for (const t of targets) {
    if (!t || typeof t !== "object") continue
    const rawSelectors = (t as Record<string, unknown>).selector
    const selectors = Array.isArray(rawSelectors)
      ? rawSelectors
      : rawSelectors
        ? [rawSelectors]
        : []

    for (const sel of selectors) {
      if (!sel || typeof sel !== "object") continue
      const s = sel as Record<string, unknown>
      if (
        s.type === "TextQuoteSelector" ||
        s.type === "TextPositionSelector" ||
        typeof s.exact === "string" ||
        typeof s.quote === "string" ||
        (typeof s.start === "number" && typeof s.end === "number")
      ) {
        return true
      }
    }
  }

  return false
}

/**
 * Returns true for document-level free notes not anchored to a specific text span.
 */
export function isFreeNoteAnnotation(annotation: W3CAnnotation | Record<string, unknown>): boolean {
  return !hasTextSelector(annotation)
}

/**
 * Creates a W3C Web Annotation representing an unanchored document-level free note.
 */
export function createFreeNoteAnnotation(params: {
  id: string
  note: string
  target: string
  now?: string
}): W3CAnnotation {
  const timestamp = params.now ?? new Date().toISOString()
  return {
    "@context": "http://www.w3.org/ns/anno.jsonld",
    id: params.id,
    type: "Annotation",
    motivation: "commenting",
    created: timestamp,
    modified: timestamp,
    target: params.target,
    body: [
      {
        id: `${params.id}-comment`,
        annotation: params.id,
        type: "TextualBody",
        value: params.note.trim(),
        purpose: "commenting",
      },
    ],
  }
}

/**
 * Extracts the highlighted quote text from a W3C or Recogito annotation.
 */
export function extractQuoteText(annotation: W3CAnnotation | Record<string, unknown>): string {
  const target = annotation.target as
    { selector?: unknown } | Array<{ selector?: unknown }> | undefined
  if (!target) return ""

  const targets = Array.isArray(target) ? target : [target]
  for (const t of targets) {
    if (!t || typeof t !== "object") continue
    const rawSelectors = t.selector
    const selectors = Array.isArray(rawSelectors)
      ? rawSelectors
      : rawSelectors
        ? [rawSelectors]
        : []

    for (const sel of selectors) {
      if (!sel || typeof sel !== "object") continue
      const s = sel as Record<string, unknown>
      if (typeof s.exact === "string" && s.exact.length > 0) {
        return s.exact
      }
      if (typeof s.quote === "string" && s.quote.length > 0) {
        return s.quote
      }
    }
  }

  return ""
}

/**
 * Extracts the user note/commentary text from a W3C or Recogito annotation.
 */
export function extractNoteText(annotation: W3CAnnotation | Record<string, unknown>): string {
  const bodies = getBodiesArray(annotation)
  for (const b of bodies) {
    if (b.purpose === "commenting" && typeof b.value === "string") {
      return b.value
    }
  }
  for (const b of bodies) {
    if (!b.purpose && b.type === "TextualBody" && typeof b.value === "string") {
      return b.value
    }
  }
  return ""
}

/**
 * Extracts the highlight color assigned to an annotation, falling back to active config color.
 */
export function extractAnnotationColor(
  annotation: W3CAnnotation | Record<string, unknown>,
  fallback: HighlightColor = highlightStyleConfig.value.color,
): HighlightColor {
  const bodies = getBodiesArray(annotation)
  for (const b of bodies) {
    if (b.purpose === "highlighting" && typeof b.value === "string") {
      if (b.value in HIGHLIGHT_PALETTE) {
        return b.value as HighlightColor
      }
    }
  }
  return fallback
}

/**
 * Builds and applies updated bodies for commentary and highlight color on a Recogito/W3C annotation.
 */
export function applyAnnotationBodies(
  annotation: Record<string, unknown>,
  options: { note?: string; color?: HighlightColor; includeHighlight?: boolean },
): BodyLike[] {
  const existing = getBodiesArray(annotation)
  const currentNote = options.note !== undefined ? options.note.trim() : extractNoteText(annotation)
  const currentColor = options.color ?? extractAnnotationColor(annotation)
  const annoId = typeof annotation.id === "string" ? annotation.id : "anno"
  const includeHighlight = options.includeHighlight !== false

  const preserved = existing.filter(
    (b) =>
      b.purpose !== "commenting" &&
      b.purpose !== "highlighting" &&
      !(options.note !== undefined && !b.purpose && b.type === "TextualBody"),
  )

  const nextBodies: BodyLike[] = [...preserved]

  if (includeHighlight) {
    nextBodies.push({
      id: `${annoId}-highlight`,
      annotation: annoId,
      type: "TextualBody",
      value: currentColor,
      purpose: "highlighting",
    })
  }

  if (currentNote.length > 0) {
    nextBodies.push({
      id: `${annoId}-comment`,
      annotation: annoId,
      type: "TextualBody",
      value: currentNote,
      purpose: "commenting",
    })
  }

  if ("bodies" in annotation || !("body" in annotation)) {
    annotation.bodies = nextBodies
  }
  if ("body" in annotation) {
    annotation.body = nextBodies
  }
  return nextBodies
}

/**
 * Formats an annotation as Markdown for clipboard export.
 */
export function formatAnnotationMarkdown(annotation: W3CAnnotation): string {
  const quote = extractQuoteText(annotation).trim()
  const note = extractNoteText(annotation).trim()
  const lines: string[] = []
  if (quote) {
    lines.push(`> ${quote.replace(/\n/g, "\n> ")}`)
  }
  if (note) {
    if (lines.length > 0) lines.push("")
    lines.push(note)
  }
  return lines.join("\n")
}

/**
 * Computes the Recogito HighlightStyle for a given annotation and style config.
 */
export function computeRecogitoHighlightStyle(
  annotation: W3CAnnotation | Record<string, unknown>,
  config: HighlightStyleConfig = highlightStyleConfig.value,
): HighlightStyle {
  const colorKey = extractAnnotationColor(annotation, config.color)
  const isDark =
    paperSurfaceTheme.value !== null ? paperSurfaceTheme.value === "dark" : isDarkModeActive()
  const settings = readerSettings.value
  const style = settings?.styles[colorKey]
  const mode = style?.mode ?? config.mode

  const rawColor = style?.color ?? HIGHLIGHT_PALETTE[colorKey].fill
  const rawOpacity = style?.opacity ?? HIGHLIGHT_PALETTE[colorKey].fillOpacity
  const resolved = isDark
    ? resolveHighlightColors(rawColor, rawOpacity, "dark")
    : style
      ? resolveHighlightColors(style.color, style.opacity, "light")
      : {
          fill: HIGHLIGHT_PALETTE[colorKey].fill,
          fillOpacity: HIGHLIGHT_PALETTE[colorKey].fillOpacity,
          underline: HIGHLIGHT_PALETTE[colorKey].hex,
        }
  const fill = resolved.fill
  const fillOpacity = resolved.fillOpacity
  const underlineColor = resolved.underline

  if (mode === "fill") {
    return {
      fill,
      fillOpacity,
    }
  }

  if (mode === "underline") {
    return {
      fillOpacity: 0,
      underlineStyle: "solid",
      underlineColor,
      underlineThickness: 2,
      underlineOffset: 1,
    }
  }

  // Default: "fill-and-underline"
  return {
    fill,
    fillOpacity,
    underlineStyle: "solid",
    underlineColor,
    underlineThickness: 2,
    underlineOffset: 1,
  }
}

// --- Network & Cross-Tab Synchronization ---

const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab_${Math.random().toString(36).slice(2)}`

let annotationsChannel: BroadcastChannel | null = null
let settingsChannel: BroadcastChannel | null = null

export interface AnnotationsBroadcastMessage {
  docId: string
  annotations: W3CAnnotation[]
  tabId: string
}

export interface SettingsBroadcastMessage {
  highlightStyle?: Partial<HighlightStyleConfig>
  theme?: ThemeMode
}

export function initBroadcastChannels(
  docId: string | null,
  onRemoteAnnotations: (incoming: W3CAnnotation[]) => void,
  onStyleUpdate: (cfg: HighlightStyleConfig) => void,
  onThemeUpdate?: (mode: ThemeMode) => void,
): () => void {
  if (typeof BroadcastChannel === "undefined" || isReadOnlyMode.value) {
    return () => {}
  }

  try {
    annotationsChannel = new BroadcastChannel("htdr_annotations_sync")
    annotationsChannel.onmessage = (ev: MessageEvent<AnnotationsBroadcastMessage>) => {
      const data = ev.data
      if (
        data &&
        data.docId === docId &&
        data.tabId !== TAB_ID &&
        Array.isArray(data.annotations)
      ) {
        annotations.value = data.annotations
        onRemoteAnnotations(data.annotations)
        const count = data.annotations.length
        syncStatus.value = {
          text: `htdr: ${count} annotation${count === 1 ? "" : "s"} synced`,
          color: "#51cf66",
        }
      }
    }

    settingsChannel = new BroadcastChannel("htdr_settings_sync")
    settingsChannel.onmessage = (ev: MessageEvent<SettingsBroadcastMessage>) => {
      const data = ev.data
      if (data?.highlightStyle) {
        const next: HighlightStyleConfig = {
          color: data.highlightStyle.color ?? highlightStyleConfig.value.color,
          mode: data.highlightStyle.mode ?? highlightStyleConfig.value.mode,
        }
        highlightStyleConfig.value = next
        onStyleUpdate(next)
      }
      if (isValidThemeMode(data?.theme)) {
        setThemeMode(data.theme)
        onThemeUpdate?.(data.theme)
      }
    }
  } catch {
    // BroadcastChannel might be blocked in restricted contexts
  }

  return () => {
    annotationsChannel?.close()
    settingsChannel?.close()
    annotationsChannel = null
    settingsChannel = null
  }
}

export async function saveAnnotationsToDaemon(
  docId: string,
  w3cPayload: W3CAnnotation[],
): Promise<boolean> {
  if (isReadOnlyMode.value || !docId) return false

  syncStatus.value = { text: "Saving...", color: "#f59e0b" }
  try {
    const res = await fetch(`/api/annotations/${encodeURIComponent(docId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(w3cPayload),
      keepalive: true,
    })

    if (!res.ok) {
      throw new Error(`HTTP error ${res.status}`)
    }

    const data = (await res.json()) as { count?: number }
    const count = data.count ?? w3cPayload.length
    syncStatus.value = {
      text: `htdr: ${count} annotation${count === 1 ? "" : "s"} synced`,
      color: "#51cf66",
    }

    annotationsChannel?.postMessage({
      docId,
      annotations: w3cPayload,
      tabId: TAB_ID,
    } satisfies AnnotationsBroadcastMessage)

    return true
  } catch (err) {
    console.error("[htdr] Failed to save annotations:", err)
    syncStatus.value = { text: "htdr: save failed", color: "#ef4444" }
    return false
  }
}

export async function fetchInitialAnnotations(docId: string | null): Promise<W3CAnnotation[]> {
  const winData = typeof window !== "undefined" ? window.__HTDR_DATA__ : undefined
  if (winData?.metadata) {
    docMetadata.value = winData.metadata
  }

  if (!isReadOnlyMode.value && docId) {
    syncStatus.value = { text: "Loading...", color: "#60a5fa" }
    try {
      const res = await fetch(`/api/annotations/${encodeURIComponent(docId)}`)
      if (res.ok) {
        const list = (await res.json()) as W3CAnnotation[]
        if (Array.isArray(list)) {
          annotations.value = list
          syncStatus.value = {
            text: `htdr: ${list.length} annotation${list.length === 1 ? "" : "s"} synced`,
            color: "#51cf66",
          }
          return list
        }
      } else {
        // Non-OK response (e.g. 404 on static server) -> switch to offline read-only mode
        isReadOnlyMode.value = true
      }
    } catch {
      // Daemon unreachable -> fall back to offline read-only mode
      isReadOnlyMode.value = true
    }
  }

  // Offline / static fallback from window.__HTDR_DATA__ or ./htdr-data.js
  if (winData && Array.isArray(winData.annotations)) {
    const list = winData.annotations
    annotations.value = list
    syncStatus.value = {
      text: `htdr: ${list.length} annotation${list.length === 1 ? "" : "s"} (offline)`,
      color: "#9ca3af",
    }
    return list
  }

  try {
    const res = await fetch("./htdr-data.js")
    if (res.ok) {
      const text = await res.text()
      let trimmed = text.trim()
      if (trimmed.startsWith(HTDR_DATA_HEADER)) {
        trimmed = trimmed.slice(HTDR_DATA_HEADER.length).trim()
      }
      trimmed = trimmed.replace(/;\s*$/, "").trim()
      const parsed = JSON.parse(trimmed) as HtdrData
      if (parsed.metadata) {
        docMetadata.value = parsed.metadata
      }
      if (Array.isArray(parsed.annotations)) {
        annotations.value = parsed.annotations
        syncStatus.value = {
          text: `htdr: ${parsed.annotations.length} annotation${parsed.annotations.length === 1 ? "" : "s"} (offline)`,
          color: "#9ca3af",
        }
        return parsed.annotations
      }
    }
  } catch {
    // file:// fetch restriction is normal when htdr-data.js already loaded via <script>
  }

  syncStatus.value = {
    text: isReadOnlyMode.value ? "htdr: offline" : "htdr: ready",
    color: isReadOnlyMode.value ? "#adb5bd" : "#51cf66",
  }
  return []
}
