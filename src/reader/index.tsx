import { render } from "preact"
import {
  createTextAnnotator,
  isRangeAnnotatable,
  isRangeWhitespaceOrEmpty,
  parseW3CTextAnnotation,
  rangeToSelector,
  type RevivedTextSelector,
  serializeW3CTextAnnotation,
  splitAnnotatableRanges,
  type TextAnnotation,
  type TextAnnotator,
  trimRangeToContainer,
  type W3CTextAnnotation,
} from "@recogito/text-annotator"
import type { W3CAnnotation } from "../shared/types.ts"
import {
  activeSelection,
  annotations,
  applyAnnotationBodies,
  checkDaemonHealth,
  computeRecogitoHighlightStyle,
  currentDocId,
  daemonBaseUrl,
  detectDocId,
  detectLiveDaemon,
  docMetadata,
  extractAnnotationColor,
  extractQuoteText,
  fetchInitialAnnotations,
  type HighlightColor,
  highlightStyleConfig,
  initBroadcastChannels,
  isDaemonOnline,
  isReadOnlyMode,
  loadPersistedSidebarWidth,
  type MinimapTick,
  minimapTicks,
  type PopupRect,
  saveAnnotationsToDaemon,
  sidebarWidth,
} from "./state.ts"
import { AnnotatorPopup } from "./annotator.tsx"
import { SidebarLayer } from "./sidebar.tsx"
import { ArchivalBanner } from "./banner.tsx"

export const READER_VERSION = "0.1.0"

const LIGHT_DOM_RECOGITO_CSS = `
#htdr-root {
  width: 100%;
  grid-column: 1 / -1;
}
.r6o-annotatable .r6o-span-highlight-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  mix-blend-mode: multiply;
  pointer-events: none;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
  z-index: 1;
}
.r6o-annotatable .r6o-span-highlight-layer.hidden {
  display: none;
}
.r6o-annotatable .r6o-span-highlight-layer .r6o-annotation {
  position: absolute;
  display: block;
  border-style: solid;
  border-width: 0;
  box-sizing: content-box;
  transition: box-shadow 0.25s ease, filter 0.25s ease;
}
.r6o-annotatable {
  position: relative;
  -webkit-tap-highlight-color: transparent;
}
.r6o-annotatable.no-focus-outline {
  outline: none;
}
.hovered * {
  cursor: pointer;
}
@keyframes htdrPulse {
  0% { filter: brightness(1.35); box-shadow: 0 0 0 3px rgba(250, 204, 21, 0.75); }
  100% { filter: brightness(1); box-shadow: 0 0 0 0 rgba(250, 204, 21, 0); }
}
.htdr-pulse {
  animation: htdrPulse 1.1s ease-out;
}
`

export const SHADOW_DOM_CSS = `
:host {
  /* Neutral Dark Surfaces */
  --htdr-bg-overlay: rgba(24, 24, 27, 0.96);
  --htdr-bg-surface: #27272a;
  --htdr-bg-surface-hover: #3f3f46;
  --htdr-border: rgba(255, 255, 255, 0.12);

  /* Typography (Compact & High Contrast) */
  --htdr-font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --htdr-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --htdr-text-primary: #f4f4f5;
  --htdr-text-muted: #a1a1aa;
  --htdr-text-dim: #71717a;

  /* Configurable Highlight Palette */
  --htdr-color-yellow: #facc15;
  --htdr-color-green: #22c55e;
  --htdr-color-blue: #38bdf8;
  --htdr-color-orange: #fb923c;
  --htdr-color-purple: #c084fc;

  /* Active Highlight Style Tokens */
  --htdr-highlight-bg: rgba(250, 204, 21, 0.3);
  --htdr-highlight-border-bottom: 2px solid #facc15;

  /* Compact Spacing Scale (4px base) */
  --htdr-space-xs: 4px;
  --htdr-space-sm: 6px;
  --htdr-space-md: 10px;
  --htdr-space-lg: 14px;
  --htdr-radius: 6px;

  font-family: var(--htdr-font-sans);
  font-size: 13px;
  line-height: 1.45;
  color: var(--htdr-text-primary);
}

* {
  box-sizing: border-box;
}

/* Archival Top Banner */
.htdr-archival-banner {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  z-index: 1000;
  background: var(--htdr-bg-overlay);
  border-bottom: 1px solid var(--htdr-border);
  padding: 5px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  backdrop-filter: blur(8px);
}
.htdr-banner-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.htdr-banner-brand {
  font-weight: 600;
  color: var(--htdr-text-primary);
}
.htdr-banner-sep {
  color: var(--htdr-text-muted);
  user-select: none;
  opacity: 0.6;
}
.htdr-banner-meta {
  color: var(--htdr-text-muted);
}
.htdr-banner-link {
  color: var(--htdr-color-blue);
  text-decoration: none;
}
.htdr-banner-link:hover {
  text-decoration: underline;
}
.htdr-banner-notice {
  color: var(--htdr-text-dim);
}
.htdr-banner-offline-hint {
  color: var(--htdr-text-muted);
}

/* Selection & Note Popup */
.htdr-popup {
  position: absolute;
  z-index: 1000000;
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
  backdrop-filter: blur(8px);
}
.htdr-toolbar-pill {
  display: flex;
  align-items: center;
  padding: 3px 5px;
  gap: 3px;
}
.htdr-divider {
  width: 1px;
  height: 15px;
  background: var(--htdr-border);
  margin: 0 2px;
}
.htdr-icon-btn {
  background: transparent;
  border: none;
  padding: 5px;
  border-radius: 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--htdr-text-muted);
  transition: color 0.12s ease, background 0.12s ease;
}
.htdr-icon-btn:hover {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}
.htdr-edit-btn:hover {
  color: #60a5fa;
  background: rgba(96, 165, 250, 0.14);
}
.htdr-danger-btn:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.16);
}
.htdr-copy-btn:hover {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}
.htdr-copy-btn.copied {
  color: #10b981;
}
.htdr-color-swatches {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 2px;
}
.htdr-swatch {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.5px solid transparent;
  padding: 0;
  cursor: pointer;
  opacity: 0.78;
  transition: transform 0.1s ease, opacity 0.1s ease;
}
.htdr-swatch:hover,
.htdr-swatch.active {
  opacity: 1;
  transform: scale(1.15);
  border-color: #ffffff;
}
.htdr-note-card {
  width: 268px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.htdr-note-textarea {
  width: 100%;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
  font-family: var(--htdr-font-sans);
  font-size: 13px;
  padding: 6px 8px;
  resize: vertical;
  outline: none;
}
.htdr-note-textarea:focus {
  border-color: var(--htdr-color-blue);
}
.htdr-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.htdr-viewer-footer {
  border-top: 1px solid var(--htdr-border);
  padding-top: 4px;
}
.htdr-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.htdr-save-btn {
  background: #2563eb;
  color: #ffffff;
  border: none;
  border-radius: 4px;
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.htdr-save-btn:hover {
  background: #1d4ed8;
}
.htdr-text-btn {
  background: transparent;
  color: var(--htdr-text-muted);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
  padding: 3px 7px;
  font-size: 12px;
  cursor: pointer;
}
.htdr-text-btn:hover {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}
.htdr-viewer-note {
  font-size: 13px;
  line-height: 1.45;
  color: var(--htdr-text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}
.htdr-viewer-empty {
  font-size: 12px;
  color: var(--htdr-text-muted);
  font-style: italic;
}

/* Floating Sticky Note Toggle */
.htdr-sticky-toggle {
  position: fixed;
  top: 50%;
  right: 12px;
  transform: translateY(-50%);
  z-index: 999999;
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  padding: 6px 7px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  transition: right 0.2s ease, background 0.15s ease;
}
.htdr-sticky-toggle.resizing {
  transition: none;
}
.htdr-sticky-toggle:hover {
  background: var(--htdr-bg-surface-hover);
}
.htdr-badge-count {
  font-size: 11px;
  font-family: var(--htdr-font-mono);
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  padding: 1px 4px;
  border-radius: 4px;
}

/* Side Strip Minimap */
.htdr-minimap-strip {
  position: fixed;
  top: 0;
  right: 0;
  width: 10px;
  height: 100vh;
  z-index: 999998;
  pointer-events: none;
}
.htdr-minimap-tick {
  position: absolute;
  right: 1px;
  width: 8px;
  height: 4px;
  border-radius: 1px;
  pointer-events: auto;
  cursor: pointer;
  opacity: 0.85;
  transition: transform 0.1s ease, opacity 0.1s ease;
}
.htdr-minimap-tick:hover {
  opacity: 1;
  transform: scaleX(1.3) scaleY(1.4);
}
.htdr-minimap-tooltip {
  position: absolute;
  right: 14px;
  top: -6px;
  width: 220px;
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
  padding: 5px 8px;
  font-size: 12px;
  line-height: 1.4;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
  pointer-events: none;
  white-space: normal;
}

/* Retractable Sidebar Drawer */
.htdr-sidebar-drawer {
  position: fixed;
  top: 0;
  right: 0;
  width: 300px;
  max-width: 92vw;
  height: 100vh;
  z-index: 999999;
  background: var(--htdr-bg-overlay);
  border-left: 1px solid var(--htdr-border);
  box-shadow: none;
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform 0.2s ease, box-shadow 0.2s ease;
  backdrop-filter: blur(10px);
}
.htdr-sidebar-drawer.open {
  transform: translateX(0);
  box-shadow: -2px 0 8px rgba(0, 0, 0, 0.16);
}
.htdr-sidebar-drawer.resizing {
  transition: none;
  user-select: none;
}
.htdr-sidebar-resizer {
  position: absolute;
  top: 0;
  left: -3px;
  width: 6px;
  height: 100%;
  cursor: ew-resize;
  z-index: 10;
  transition: background 0.15s ease;
}
.htdr-sidebar-resizer:hover,
.htdr-sidebar-resizer.active {
  background: rgba(56, 189, 248, 0.45);
}
.htdr-sidebar-header {
  padding: 12px;
  border-bottom: 1px solid var(--htdr-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.htdr-sidebar-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.htdr-sidebar-title {
  font-weight: 600;
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.htdr-count-pill {
  font-size: 12px;
  font-family: var(--htdr-font-mono);
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-muted);
  padding: 1px 7px;
  border-radius: 9999px;
}
.htdr-sidebar-header-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}
.htdr-search-input {
  width: 100%;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
  padding: 6px 9px;
  font-size: 13px;
  outline: none;
}
.htdr-search-input:focus {
  border-color: var(--htdr-color-blue);
}
.htdr-sidebar-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.htdr-sidebar-empty {
  padding: 28px 14px;
  text-align: center;
  color: var(--htdr-text-muted);
  font-size: 13px;
}
.htdr-sidebar-card {
  background: var(--htdr-bg-surface);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  cursor: pointer;
  transition: background 0.12s ease;
}
.htdr-sidebar-card:hover {
  background: var(--htdr-bg-surface-hover);
}
.htdr-card-quote {
  margin: 0;
  padding-left: 9px;
  border-left: 3px solid var(--htdr-color-yellow);
  color: var(--htdr-text-muted);
  font-size: 13px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.htdr-card-note {
  color: var(--htdr-text-primary);
  font-size: 13.5px;
  line-height: 1.48;
  white-space: pre-wrap;
  word-break: break-word;
}
.htdr-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--htdr-text-dim);
}
.htdr-sidebar-edit-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.htdr-sidebar-edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
`

interface ReaderWorkspaceProps {
  onConfirmHighlight: (annotationId: string, color: HighlightColor) => void
  onSaveNote: (annotationId: string, noteText: string, color: HighlightColor) => void
  onDeleteAnnotation: (annotationId: string) => void
  onCancelSelection: () => void
  onJumpToAnnotation: (annotationId: string) => void
}

function ReaderWorkspace({
  onConfirmHighlight,
  onSaveNote,
  onDeleteAnnotation,
  onCancelSelection,
  onJumpToAnnotation,
}: ReaderWorkspaceProps) {
  return (
    <div id="htdr-workspace">
      <ArchivalBanner />
      <AnnotatorPopup
        onConfirmHighlight={onConfirmHighlight}
        onSaveNote={onSaveNote}
        onDeleteAnnotation={onDeleteAnnotation}
        onCancelSelection={onCancelSelection}
      />
      <SidebarLayer
        onJumpToAnnotation={onJumpToAnnotation}
        onSaveNote={onSaveNote}
        onDeleteAnnotation={onDeleteAnnotation}
      />
    </div>
  )
}

function ensureLightDomStyles(doc: Document): void {
  if (doc.getElementById("htdr-recogito-styles")) return
  const style = doc.createElement("style")
  style.id = "htdr-recogito-styles"
  style.setAttribute("data-htdr-injected", "true")
  style.textContent = LIGHT_DOM_RECOGITO_CSS
  ;(doc.head || doc.documentElement).appendChild(style)
}

function toPopupRect(domRect: DOMRect): PopupRect {
  return {
    top: domRect.top,
    left: domRect.left,
    width: domRect.width,
    height: domRect.height,
    bottom: domRect.bottom,
  }
}

function resolveAnnotationRect(
  annotation: Record<string, unknown>,
  container: HTMLElement,
  originalEvent?: unknown,
): PopupRect | null {
  const clickPt =
    originalEvent &&
    typeof originalEvent === "object" &&
    "clientX" in originalEvent &&
    "clientY" in originalEvent &&
    typeof (originalEvent as { clientX: unknown }).clientX === "number" &&
    typeof (originalEvent as { clientY: unknown }).clientY === "number"
      ? (originalEvent as { clientX: number; clientY: number })
      : null

  // 1. Prefer the annotation's revived DOM Range (picking the line rect nearest click if multiline)
  const target = annotation.target as { selector?: Array<{ range?: Range }> } | undefined
  const firstRange = target?.selector?.[0]?.range
  if (firstRange && typeof firstRange.getBoundingClientRect === "function") {
    if (clickPt && typeof firstRange.getClientRects === "function") {
      const clientRects = Array.from(firstRange.getClientRects()).filter(
        (cr) => cr.width > 0 || cr.height > 0,
      )
      for (const cr of clientRects) {
        if (
          clickPt.clientX >= cr.left - 4 &&
          clickPt.clientX <= cr.right + 4 &&
          clickPt.clientY >= cr.top - 4 &&
          clickPt.clientY <= cr.bottom + 4
        ) {
          return toPopupRect(cr)
        }
      }
      if (clientRects.length > 0) {
        return toPopupRect(clientRects[0])
      }
    }
    const r = firstRange.getBoundingClientRect()
    if (r.width > 0 || r.height > 0) return toPopupRect(r)
  }

  // 2. Fall back to rendered Recogito span with data-annotation="<id>"
  const id = typeof annotation.id === "string" ? annotation.id : ""
  if (id) {
    const spanEl = container.querySelector(`.r6o-annotation[data-annotation="${CSS.escape(id)}"]`)
    if (spanEl) {
      const r = spanEl.getBoundingClientRect()
      if (r.width > 0 || r.height > 0) return toPopupRect(r)
    }
  }

  // 3. Fall back to active browser selection
  if (typeof window !== "undefined" && typeof window.getSelection === "function") {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0).getBoundingClientRect()
      if (r.width > 0 || r.height > 0) return toPopupRect(r)
    }
  }

  // 4. Last resort: originalEvent.target
  const fallbackEl =
    originalEvent && typeof originalEvent === "object" && "target" in originalEvent
      ? ((originalEvent as { target?: unknown }).target as Element | null)
      : null
  if (fallbackEl && typeof fallbackEl.getBoundingClientRect === "function") {
    const r = fallbackEl.getBoundingClientRect()
    if (r.width > 0 || r.height > 0) return toPopupRect(r)
  }

  return null
}

interface PendingSelectionCandidate {
  id: string
  selectors: RevivedTextSelector[]
  created: Date
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `anno_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

/**
 * Initializes the htdr reader workspace inside an isolated Shadow DOM root
 * and binds Recogito text annotation events to the reactive Signals store.
 */
export async function initReader(): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return
  }
  if (window.__HTDR_READER_ACTIVE__) {
    return
  }
  window.__HTDR_READER_ACTIVE__ = true

  // 1. Detect environment & document identity
  const docId = detectDocId(document, window.location, window.__HTDR_DATA__)
  currentDocId.value = docId
  const live = detectLiveDaemon(window.location)
  isReadOnlyMode.value = !live
  if (live) {
    isDaemonOnline.value = true
    if (
      typeof window !== "undefined" &&
      window.location?.origin &&
      window.location.origin !== "null"
    ) {
      daemonBaseUrl.value = window.location.origin
    }
  } else {
    checkDaemonHealth().catch(() => {})
  }
  sidebarWidth.value = loadPersistedSidebarWidth()

  if (window.__HTDR_DATA__?.metadata) {
    docMetadata.value = window.__HTDR_DATA__.metadata
  }

  // 2. Inject light-DOM Recogito highlight styles
  ensureLightDomStyles(document)

  // 3. Locate paper content container
  const container =
    document.querySelector<HTMLElement>("article") ||
    document.querySelector<HTMLElement>(".ltx_document") ||
    document.querySelector<HTMLElement>(".arxiv-article") ||
    document.querySelector<HTMLElement>("main") ||
    document.body

  // 4. Create isolated Shadow DOM host
  let hostEl = document.getElementById("htdr-root")
  if (!hostEl) {
    hostEl = document.createElement("div")
    hostEl.id = "htdr-root"
    hostEl.className = "not-annotatable"
    hostEl.setAttribute("data-htdr-injected", "true")
    hostEl.style.width = "100%"
    hostEl.style.gridColumn = "1 / -1"
    if (document.body.firstChild) {
      document.body.insertBefore(hostEl, document.body.firstChild)
    } else {
      document.body.appendChild(hostEl)
    }
  }

  const shadowRoot = hostEl.shadowRoot ?? hostEl.attachShadow({ mode: "open" })
  shadowRoot.innerHTML = ""

  const shadowStyle = document.createElement("style")
  shadowStyle.id = "htdr-shadow-styles"
  shadowStyle.textContent = SHADOW_DOM_CSS
  shadowRoot.appendChild(shadowStyle)

  const mountNode = document.createElement("div")
  mountNode.id = "htdr-mount"
  shadowRoot.appendChild(mountNode)

  // 5. Initialize Recogito TextAnnotator with annotatingEnabled: false
  // so selecting text does NOT auto-create a highlight until the user clicks Highlight or Save Note.
  let anno: TextAnnotator<TextAnnotation, TextAnnotation> | null = null
  try {
    anno = createTextAnnotator(container, {
      annotatingEnabled: false,
      style: (a) =>
        computeRecogitoHighlightStyle(
          a as unknown as Record<string, unknown>,
          highlightStyleConfig.value,
        ),
    })
  } catch (err) {
    console.warn("[htdr] Could not initialize Recogito TextAnnotator:", err)
  }

  let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null
  let pendingCandidate: PendingSelectionCandidate | null = null

  const serializeCurrentAnnotations = (): W3CAnnotation[] => {
    if (!anno) return annotations.value
    const rawList = anno.getAnnotations()
    const source = docMetadata.value.sourceUrl || window.location.href
    return rawList.map((a) => {
      try {
        return serializeW3CTextAnnotation(a, source, container)
      } catch {
        return a as unknown as W3CAnnotation
      }
    })
  }

  const recomputeMinimap = () => {
    if (typeof document === "undefined") return
    const docHeight = Math.max(
      1,
      document.documentElement.scrollHeight || document.body.scrollHeight || 1,
    )
    const scrollY = window.scrollY || window.pageYOffset || 0
    const rawList = anno ? anno.getAnnotations() : []
    const rawById = new Map<string, TextAnnotation>()
    for (const r of rawList) {
      if (r.id) rawById.set(r.id, r)
    }

    const ticks: MinimapTick[] = []
    for (const w3c of annotations.value) {
      const id = String(w3c.id ?? "")
      if (!id) continue
      const revived = rawById.get(id)
      const range = revived?.target?.selector?.[0]
      let topPercent: number | null = null
      if (range && "range" in range && range.range instanceof Range && !range.range.collapsed) {
        const rect = range.range.getBoundingClientRect()
        if (rect.width > 0 || rect.height > 0 || rect.top !== 0) {
          topPercent = ((rect.top + scrollY) / docHeight) * 100
        }
      }
      if (topPercent === null) {
        const spanEl = container.querySelector(
          `.r6o-annotation[data-annotation="${CSS.escape(id)}"]`,
        )
        if (spanEl) {
          const rect = spanEl.getBoundingClientRect()
          topPercent = ((rect.top + scrollY) / docHeight) * 100
        }
      }

      if (topPercent === null) continue

      ticks.push({
        id,
        topPercent: Math.max(0.5, Math.min(99, topPercent)),
        color: extractAnnotationColor(w3c),
        quote: extractQuoteText(w3c),
      })
    }
    minimapTicks.value = ticks
  }

  const flushPendingSync = () => {
    if (!syncDebounceTimer) return
    clearTimeout(syncDebounceTimer)
    syncDebounceTimer = null
    if (!isReadOnlyMode.value && currentDocId.value) {
      void saveAnnotationsToDaemon(currentDocId.value, annotations.value)
    }
  }

  const refreshStateAndQueueSync = () => {
    const serialized = serializeCurrentAnnotations()
    annotations.value = serialized
    recomputeMinimap()

    if (isReadOnlyMode.value || !currentDocId.value) return
    if (syncDebounceTimer) clearTimeout(syncDebounceTimer)
    syncDebounceTimer = setTimeout(() => {
      syncDebounceTimer = null
      if (currentDocId.value) {
        void saveAnnotationsToDaemon(currentDocId.value, annotations.value)
      }
    }, 250)
  }

  const loadW3CListIntoRecogito = (list: W3CAnnotation[]) => {
    if (!anno) return
    try {
      anno.clearAnnotations()
    } catch {
      // ignore
    }
    for (const item of list) {
      try {
        if (item["@context"]) {
          const parsed = parseW3CTextAnnotation(item as unknown as W3CTextAnnotation)
          if (parsed.parsed) {
            anno.addAnnotation(parsed.parsed as TextAnnotation)
            continue
          }
        }
        anno.addAnnotation(item as unknown as TextAnnotation)
      } catch (err) {
        console.warn("[htdr] Could not parse annotation:", err)
      }
    }
    recomputeMinimap()
  }

  const applyUpdatedHighlightStyles = () => {
    if (!anno) return
    anno.setStyle((a) =>
      computeRecogitoHighlightStyle(
        a as unknown as Record<string, unknown>,
        highlightStyleConfig.value,
      ),
    )
    recomputeMinimap()
  }

  // 6. Wire Recogito click/update/delete events
  if (anno) {
    anno.on("clickAnnotation", (annotation, originalEvent) => {
      if (isReadOnlyMode.value) return
      pendingCandidate = null
      const rec = annotation as unknown as Record<string, unknown>
      const rect = resolveAnnotationRect(rec, container, originalEvent)
      if (rect && annotation.id) {
        activeSelection.value = {
          annotationId: annotation.id,
          mode: "viewer",
          rect,
        }
      }
    })

    anno.on("updateAnnotation", () => refreshStateAndQueueSync())
    anno.on("deleteAnnotation", () => refreshStateAndQueueSync())
  }

  // Handle text selection -> show toolbar pill WITHOUT creating a highlight until user clicks Highlight/Save
  const handleCheckSelection = (targetNode?: EventTarget | null) => {
    if (isReadOnlyMode.value) return
    if (hostEl && targetNode instanceof Node && hostEl.contains(targetNode)) {
      return
    }
    if (activeSelection.value?.mode === "editor") {
      return
    }

    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return
    }

    const validSelectors: RevivedTextSelector[] = []
    let firstValidRange: Range | null = null

    for (let i = 0; i < sel.rangeCount; i++) {
      const rawRange = sel.getRangeAt(i)
      if (!rawRange.intersectsNode(container)) continue
      try {
        const trimmed = trimRangeToContainer(rawRange, container)
        if (isRangeWhitespaceOrEmpty(trimmed) || !isRangeAnnotatable(container, trimmed)) {
          continue
        }
        const splitRanges = splitAnnotatableRanges(container, trimmed)
        for (const subRange of splitRanges) {
          if (!isRangeWhitespaceOrEmpty(subRange)) {
            validSelectors.push(rangeToSelector(subRange, container))
            if (!firstValidRange) {
              firstValidRange = subRange
            }
          }
        }
      } catch {
        // ignore un-annotatable range
      }
    }

    if (validSelectors.length === 0 || !firstValidRange) {
      return
    }

    let domRect = firstValidRange.getBoundingClientRect()
    if (domRect.width === 0 && domRect.height === 0) {
      domRect = sel.getRangeAt(0).getBoundingClientRect()
    }
    if (domRect.width === 0 && domRect.height === 0) {
      return
    }

    const candidateId = createId()
    pendingCandidate = {
      id: candidateId,
      selectors: validSelectors,
      created: new Date(),
    }

    activeSelection.value = {
      annotationId: candidateId,
      mode: "toolbar",
      rect: toPopupRect(domRect),
    }
  }

  document.addEventListener("mouseup", (e) => {
    setTimeout(() => handleCheckSelection(e.target), 10)
  })

  document.addEventListener("keyup", (e) => {
    if (e.key === "Escape" && activeSelection.value && activeSelection.value.mode !== "editor") {
      pendingCandidate = null
      activeSelection.value = null
      return
    }
    if (e.key === "Shift" || e.key.startsWith("Arrow")) {
      setTimeout(() => handleCheckSelection(e.target), 10)
    }
  })

  // Dismiss toolbar/viewer when clicking outside in the document
  document.addEventListener("mousedown", (e) => {
    if (hostEl && e.target instanceof Node && hostEl.contains(e.target)) {
      return
    }
    if (activeSelection.value && activeSelection.value.mode !== "editor") {
      pendingCandidate = null
      activeSelection.value = null
    }
  })

  window.addEventListener("resize", () => recomputeMinimap())
  window.addEventListener("pagehide", () => flushPendingSync())
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingSync()
    }
  })

  if (typeof ResizeObserver !== "undefined") {
    try {
      const ro = new ResizeObserver(() => recomputeMinimap())
      ro.observe(container)
    } catch {
      // ignore ResizeObserver errors
    }
  }
  if (document.fonts && "ready" in document.fonts) {
    document.fonts.ready.then(() => recomputeMinimap()).catch(() => {})
  }

  // Materializes a pending selection into a persisted Recogito TextAnnotation
  const commitPendingCandidate = (
    annotationId: string,
    options: { note?: string; color: HighlightColor },
  ): boolean => {
    if (!anno || !pendingCandidate || pendingCandidate.id !== annotationId) {
      return false
    }

    const newAnnotation: TextAnnotation = {
      id: pendingCandidate.id,
      bodies: [],
      target: {
        annotation: pendingCandidate.id,
        selector: pendingCandidate.selectors,
        created: pendingCandidate.created,
        updated: new Date(),
      },
    }

    applyAnnotationBodies(newAnnotation as unknown as Record<string, unknown>, options)
    anno.addAnnotation(newAnnotation)
    pendingCandidate = null
    try {
      window.getSelection()?.removeAllRanges()
    } catch {
      // ignore
    }
    applyUpdatedHighlightStyles()
    refreshStateAndQueueSync()
    return true
  }

  // 7. Action handlers passed to Preact components
  const updateExistingAnnotation = (
    annotationId: string,
    options: { note?: string; color: HighlightColor },
  ) => {
    if (!anno) return
    const existing = anno.getAnnotations().find((a) => a.id === annotationId)
    if (!existing) return

    const nextBodies = applyAnnotationBodies(
      { ...existing, bodies: Array.isArray(existing.bodies) ? [...existing.bodies] : [] },
      options,
    )
    const cloned: TextAnnotation = {
      ...existing,
      bodies: nextBodies as unknown as TextAnnotation["bodies"],
      target: {
        ...existing.target,
        updated: new Date(),
      },
    }

    try {
      anno.updateAnnotation(cloned)
    } catch {
      try {
        anno.state.store.updateAnnotation(cloned)
      } catch {
        // ignore
      }
    }
    applyUpdatedHighlightStyles()
    refreshStateAndQueueSync()
  }

  const handleConfirmHighlight = (annotationId: string, color: HighlightColor) => {
    if (commitPendingCandidate(annotationId, { color })) {
      return
    }
    updateExistingAnnotation(annotationId, { color })
  }

  const handleSaveNote = (annotationId: string, noteText: string, color: HighlightColor) => {
    if (commitPendingCandidate(annotationId, { note: noteText, color })) {
      return
    }
    updateExistingAnnotation(annotationId, { note: noteText, color })
  }

  const handleCancelSelection = () => {
    pendingCandidate = null
  }

  const handleDeleteAnnotation = (annotationId: string) => {
    if (pendingCandidate?.id === annotationId) {
      pendingCandidate = null
    }
    if (!anno) return
    try {
      if (anno.state?.store?.deleteAnnotation) {
        anno.state.store.deleteAnnotation(annotationId)
      } else {
        anno.removeAnnotation(annotationId)
      }
    } catch (err) {
      console.warn("[htdr] Delete annotation failed:", err)
    }
    refreshStateAndQueueSync()
  }

  const triggerAnnotationPulse = (annotationId: string) => {
    const spans = container.querySelectorAll(
      `.r6o-annotation[data-annotation="${CSS.escape(annotationId)}"]`,
    )
    spans.forEach((el) => {
      el.classList.remove("htdr-pulse")
      void (el as HTMLElement).offsetWidth
      el.classList.add("htdr-pulse")
    })
  }

  const handleJumpToAnnotation = (annotationId: string) => {
    let scrolled = false
    if (anno && typeof anno.scrollIntoView === "function") {
      try {
        scrolled = anno.scrollIntoView(annotationId)
      } catch {
        scrolled = false
      }
    }
    if (!scrolled) {
      const existing = anno?.getAnnotations().find((a) => a.id === annotationId)
      const range = existing?.target?.selector?.[0]
      if (range && "range" in range && range.range instanceof Range) {
        const rect = range.range.getBoundingClientRect()
        const targetY = rect.top + window.scrollY - window.innerHeight * 0.3
        window.scrollTo({ top: Math.max(0, targetY), behavior: "smooth" })
      }
    }

    triggerAnnotationPulse(annotationId)
    setTimeout(() => triggerAnnotationPulse(annotationId), 150)
  }

  // 8. Mount Preact UI inside Shadow DOM
  render(
    <ReaderWorkspace
      onConfirmHighlight={handleConfirmHighlight}
      onSaveNote={handleSaveNote}
      onDeleteAnnotation={handleDeleteAnnotation}
      onCancelSelection={handleCancelSelection}
      onJumpToAnnotation={handleJumpToAnnotation}
    />,
    mountNode,
  )

  // 9. Load initial annotations and start cross-tab BroadcastChannel sync
  const initialList = await fetchInitialAnnotations(docId)
  loadW3CListIntoRecogito(initialList)

  initBroadcastChannels(
    docId,
    (remoteList) => {
      loadW3CListIntoRecogito(remoteList)
    },
    () => {
      applyUpdatedHighlightStyles()
    },
  )
}

// Auto-initialize in browser when loaded as a script tag
if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  !(window as unknown as Record<string, unknown>).__HTDR_DISABLE_AUTO_INIT__
) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initReader()
    })
  } else {
    void initReader()
  }
}
