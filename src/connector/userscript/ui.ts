/**
 * Contextual academic page detection and non-intrusive Shadow DOM UI.
 */

import {
  ALERT_TRIANGLE_ICON_SVG,
  BOOK_OPEN_TEXT_ICON_SVG,
  DOWNLOAD_ICON_SVG,
} from "../../ui/icons.ts"
import { A11Y_BASELINE_CSS, DESIGN_TOKENS_CSS } from "../../ui/tokens.ts"
import type { ConnectorPosition, ConnectorUiHandle, MountUiOptions } from "../types.ts"

export const SCHOLARLY_DOMAINS = [
  "arxiv.org",
  "openreview.net",
  "biorxiv.org",
  "medrxiv.org",
  "nature.com",
  "sciencedirect.com",
  "ieeexplore.ieee.org",
  "dl.acm.org",
  "aclweb.org",
  "semanticscholar.org",
  "pnas.org",
  "springer.com",
  "cell.com",
  "mdpi.com",
  "frontiersin.org",
  "wiley.com",
  "tandfonline.com",
  "pubs.acs.org",
  "iopscience.iop.org",
  "jstor.org",
  "researchgate.net",
  "plos.org",
  "nejm.org",
  "thelancet.com",
]

/**
 * Checks if the page is an academic paper, research report, or scholarly article.
 */
export function isAcademicOrArticlePage(doc: Document, url?: string): boolean {
  // Never activate on an already-archived htdr reader page
  if (doc.querySelector('[data-htdr-injected="true"], meta[name="htdr-doc-id"]')) {
    return false
  }

  const currentUrl =
    url || (typeof globalThis !== "undefined" ? globalThis.location?.href || "" : "")
  try {
    const parsed = new URL(currentUrl)
    const hostname = parsed.hostname.toLowerCase()
    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]" ||
      hostname.endsWith(".localhost")
    ) {
      return false
    }
    for (const domain of SCHOLARLY_DOMAINS) {
      if (hostname === domain || hostname.endsWith("." + domain)) {
        return true
      }
    }
  } catch {
    // Ignore invalid url
  }

  // 1. Highwire Press citation tags (used by arXiv, Google Scholar, IEEE, Nature, etc.)
  if (doc.querySelector('meta[name^="citation_" i]')) {
    return true
  }

  // 2. Dublin Core metadata
  if (doc.querySelector('meta[name^="dc.title" i], meta[name^="dc.creator" i]')) {
    return true
  }

  // 3. OpenGraph article type
  const ogType = doc.querySelector('meta[property="og:type" i]')?.getAttribute("content")
  if (ogType && (ogType.toLowerCase() === "article" || ogType.toLowerCase().includes("paper"))) {
    return true
  }

  // 4. arXiv LaTeXML classes
  if (doc.querySelector(".ltx_document, .ltx_title, .ltx_authors")) {
    return true
  }

  return false
}

/**
 * Injects a detached, scoped Shadow DOM container for the capture button and status toast.
 */
export function mountConnectorUi(options: MountUiOptions): ConnectorUiHandle {
  const doc = options.doc || document
  const existing = doc.getElementById("htdr-connector-host")
  if (existing) existing.remove()

  const host = doc.createElement("div")
  host.id = "htdr-connector-host"
  host.setAttribute("data-htdr-connector-ui", "true")

  const shadow = host.attachShadow({ mode: "closed" })

  const style = doc.createElement("style")
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      --htdr-connector-width: 144px;
      --htdr-connector-height: 36px;
      --htdr-connector-default-right: clamp(0px, 100% - var(--htdr-connector-width), 24px);
      bottom: clamp(0px, 100% - var(--htdr-connector-height), 24px);
      right: var(--htdr-connector-default-right);
      inline-size: max-content;
      max-inline-size: calc(100% - var(--htdr-connector-default-right));
      z-index: 2147483647;
      font-family: var(--htdr-font-sans);
      font-size: 13px;
      line-height: 1.4;
      color: var(--htdr-text-primary);
      user-select: none;
      -webkit-user-select: none;
    }

    :host([data-htdr-positioned]) {
      top: var(--htdr-connector-y);
      left: var(--htdr-connector-x);
      bottom: auto;
      right: auto;
      max-inline-size: 100%;
      /* Percentages in translate are relative to the control's own size. */
      translate: calc(-1 * var(--htdr-connector-x)) calc(-1 * var(--htdr-connector-y));
    }

    :host([data-htdr-dragging]) .htdr-pill {
      cursor: grabbing;
      transform: none;
    }

    ${DESIGN_TOKENS_CSS}
    ${A11Y_BASELINE_CSS}

    .htdr-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      box-sizing: border-box;
      max-inline-size: 100%;
      background: var(--htdr-bg-overlay);
      color: var(--htdr-text-primary);
      border: 1px solid var(--htdr-border);
      border-radius: var(--htdr-radius-pill);
      box-shadow: var(--htdr-shadow-sm);
      cursor: pointer;
      touch-action: none;
      backdrop-filter: blur(8px);
      transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s ease, background 0.15s ease, opacity 0.15s ease;
      opacity: 0.92;
    }

    .htdr-pill:hover {
      opacity: 1;
      transform: translateY(-1px);
      box-shadow: var(--htdr-shadow-md);
      background: var(--htdr-bg-surface-hover);
    }

    .htdr-pill:active {
      transform: translateY(0);
    }

    .htdr-pill[data-state="saving"] {
      cursor: wait;
      opacity: 0.96;
      background: var(--htdr-bg-surface);
    }

    .htdr-pill[data-state="error"] {
      background: var(--oc-red-9);
      color: var(--oc-red-0);
      border-color: var(--oc-red-7);
      cursor: pointer;
    }

    .htdr-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
    }

    .htdr-spinner {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 2px solid var(--htdr-border);
      border-top-color: var(--htdr-text-primary);
      border-radius: 50%;
      animation: htdr-spin 0.8s linear infinite;
    }

    @keyframes htdr-spin {
      to { transform: rotate(360deg); }
    }

    .htdr-text {
      font-weight: 500;
      letter-spacing: -0.01em;
      overflow-wrap: anywhere;
    }

    .htdr-pill[hidden] {
      display: none;
    }

    a.htdr-pill {
      text-decoration: none;
    }

    .htdr-pill[data-state="idle"], a.htdr-pill {
      inline-size: var(--htdr-connector-width);
      block-size: var(--htdr-connector-height);
      font: inherit;
    }
  `

  const pill = doc.createElement("button")
  pill.className = "htdr-pill"
  pill.setAttribute("type", "button")
  pill.setAttribute("data-state", "idle")
  pill.setAttribute("aria-live", "polite")

  const iconSpan = doc.createElement("span")
  iconSpan.className = "htdr-icon"
  iconSpan.setAttribute("aria-hidden", "true")
  iconSpan.innerHTML = DOWNLOAD_ICON_SVG

  const textSpan = doc.createElement("span")
  textSpan.className = "htdr-text"
  textSpan.textContent = "Save to htdr"

  pill.appendChild(iconSpan)
  pill.appendChild(textSpan)

  const readerLink = doc.createElement("a")
  readerLink.className = "htdr-pill"
  readerLink.hidden = true
  readerLink.innerHTML =
    `<span class="htdr-icon" aria-hidden="true">${BOOK_OPEN_TEXT_ICON_SVG}</span>` +
    '<span class="htdr-text">Open in htdr</span>'
  readerLink.addEventListener("click", (event) => {
    if (options.canOpen?.() === false) event.preventDefault()
  })

  shadow.appendChild(style)
  shadow.appendChild(pill)
  shadow.appendChild(readerLink)

  let position = options.position
  let drag:
    | { id: number; x: number; y: number; left: number; top: number; start?: ConnectorPosition }
    | undefined
  let moved = false

  function applyPosition() {
    host.toggleAttribute("data-htdr-positioned", position !== undefined)
    if (position) {
      host.style.setProperty("--htdr-connector-x", `${position.x * 100}%`)
      host.style.setProperty("--htdr-connector-y", `${position.y * 100}%`)
    }
  }

  function moveControl(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!moved && Math.hypot(dx, dy) < 5) return
    moved = true
    host.setAttribute("data-htdr-dragging", "")
    const viewport = doc.compatMode === "BackCompat" ? doc.body : doc.documentElement
    const { width, height } = host.getBoundingClientRect()
    const maxX = viewport.clientWidth - width
    const maxY = viewport.clientHeight - height
    position = {
      x: maxX > 0 ? Math.min(1, Math.max(0, (drag.left + dx) / maxX)) : (position?.x ?? 0),
      y: maxY > 0 ? Math.min(1, Math.max(0, (drag.top + dy) / maxY)) : (position?.y ?? 0),
    }
    applyPosition()
  }

  function finishDrag(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    if (moved) {
      if (event.type === "pointerup") {
        moveControl(event)
      } else {
        position = drag.start
        applyPosition()
        moved = false
      }
    }
    drag = undefined
    host.removeAttribute("data-htdr-dragging")
    if (moved && position && event.type === "pointerup") options.onPositionChange?.(position)
  }

  applyPosition()
  const controls: HTMLElement[] = [pill, readerLink]
  for (const control of controls) {
    control.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0 || drag) return
      moved = false
      try {
        control.setPointerCapture(event.pointerId)
      } catch {
        return
      }
      const { left, top } = host.getBoundingClientRect()
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top, start: position }
    })
    control.addEventListener("pointermove", moveControl)
    control.addEventListener("pointerup", finishDrag)
    control.addEventListener("pointercancel", finishDrag)
    control.addEventListener("lostpointercapture", finishDrag)
    control.addEventListener("dragstart", (event) => event.preventDefault())
    control.addEventListener(
      "click",
      (event) => {
        if (moved && event.detail > 0) {
          moved = false
          event.preventDefault()
          event.stopImmediatePropagation()
        }
      },
      true,
    )
  }

  let isSaving = false
  let errorTimer: ReturnType<typeof setTimeout> | undefined

  function showIdle() {
    pill.hidden = readerLink.hasAttribute("href")
    readerLink.hidden = !pill.hidden
    pill.setAttribute("data-state", "idle")
    iconSpan.innerHTML = DOWNLOAD_ICON_SVG
    textSpan.textContent = "Save to htdr"
  }

  async function save() {
    if (isSaving) return
    clearTimeout(errorTimer)
    isSaving = true
    readerLink.hidden = true
    pill.hidden = false
    pill.setAttribute("data-state", "saving")
    iconSpan.innerHTML = '<span class="htdr-spinner"></span>'
    textSpan.textContent = "Saving to htdr..."

    try {
      await options.onSave()
      showIdle()
    } catch (err) {
      pill.setAttribute("data-state", "error")
      iconSpan.innerHTML = ALERT_TRIANGLE_ICON_SVG
      textSpan.textContent = err instanceof Error ? err.message : String(err)
      errorTimer = setTimeout(showIdle, 4000)
    } finally {
      isSaving = false
    }
  }

  pill.addEventListener("click", () => {
    void save()
  })

  if (doc.body) {
    doc.body.appendChild(host)
  }

  return {
    save,
    updateStatus(message: string) {
      textSpan.textContent = message
    },
    setReaderUrl(url: string | null) {
      if (url) readerLink.href = url
      else readerLink.removeAttribute("href")
      if (pill.getAttribute("data-state") === "idle") showIdle()
    },
    remove() {
      clearTimeout(errorTimer)
      host.remove()
    },
  }
}
