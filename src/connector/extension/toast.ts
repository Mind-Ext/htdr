/**
 * Transient, scoped Shadow DOM status toast shown in the active tab only while
 * capturing a page via the MV3 extension toolbar button.
 */

import { ALERT_TRIANGLE_ICON_SVG, CHECK_ICON_SVG } from "../../ui/icons.ts"
import { A11Y_BASELINE_CSS, DESIGN_TOKENS_CSS } from "../../ui/tokens.ts"

export const CAPTURE_TOAST_ID = "htdr-extension-toast"

function setSvgIcon(container: HTMLElement, doc: Document, svgMarkup: string): void {
  const parserCtor = doc.defaultView?.DOMParser ?? globalThis.DOMParser
  if (typeof parserCtor === "function") {
    const parsed = new parserCtor().parseFromString(svgMarkup, "image/svg+xml")
    const root = parsed.documentElement
    if (root && root.nodeName.toLowerCase() === "svg") {
      container.replaceChildren(doc.importNode(root, true))
      return
    }
  }
  container.replaceChildren()
}

export interface CaptureToastHandle {
  host: HTMLElement
  update(message: string, percent?: number): void
  showSuccess(message: string, autoRemoveMs?: number): void
  showError(message: string, autoRemoveMs?: number): void
  remove(): void
}

export function mountCaptureToast(
  doc: Document = document,
  initialMessage = "Saving to htdr...",
): CaptureToastHandle {
  const existing = doc.getElementById(CAPTURE_TOAST_ID)
  if (existing) existing.remove()

  const host = doc.createElement("div")
  host.id = CAPTURE_TOAST_ID
  // Marked with data-htdr-connector-ui so cloneAndPrepareDom always excludes it from archives.
  host.setAttribute("data-htdr-connector-ui", "true")

  const shadow = host.attachShadow({ mode: "closed" })

  const style = doc.createElement("style")
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      top: 16px;
      right: 16px;
      z-index: 2147483647;
      max-inline-size: min(360px, calc(100vw - 32px));
      font-family: var(--htdr-font-sans);
      font-size: 13px;
      line-height: 1.4;
      color: var(--htdr-text-primary);
      pointer-events: none;
      user-select: none;
      -webkit-user-select: none;
    }

    ${DESIGN_TOKENS_CSS}
    ${A11Y_BASELINE_CSS}

    .htdr-toast {
      position: relative;
      overflow: hidden;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 14px;
      box-sizing: border-box;
      background: var(--htdr-bg-overlay);
      color: var(--htdr-text-primary);
      border: 1px solid var(--htdr-border);
      border-radius: var(--htdr-radius-md, 8px);
      box-shadow: var(--htdr-shadow-md);
      backdrop-filter: blur(8px);
    }

    .htdr-toast[data-state="error"] {
      background: var(--oc-red-9);
      color: var(--oc-red-0);
      border-color: var(--oc-red-7);
    }

    .htdr-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      line-height: 1;
    }

    .htdr-toast[data-state="success"] .htdr-icon {
      color: #74b816;
    }

    .htdr-spinner {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 2px solid var(--htdr-border);
      border-top-color: var(--htdr-text-primary);
      border-radius: 50%;
      animation: htdr-toast-spin 0.8s linear infinite;
    }

    @keyframes htdr-toast-spin {
      to { transform: rotate(360deg); }
    }

    .htdr-text {
      font-weight: 500;
      letter-spacing: -0.01em;
      overflow-wrap: anywhere;
    }

    .htdr-progress {
      position: absolute;
      left: 0;
      bottom: 0;
      height: 2px;
      width: 0%;
      background: #74b816;
      transition: width 0.18s ease-out;
    }

    .htdr-toast[data-state="error"] .htdr-progress {
      display: none;
    }
  `

  const toast = doc.createElement("div")
  toast.className = "htdr-toast"
  toast.setAttribute("role", "status")
  toast.setAttribute("aria-live", "polite")
  toast.setAttribute("data-state", "saving")

  const iconSpan = doc.createElement("span")
  iconSpan.className = "htdr-icon"
  iconSpan.setAttribute("aria-hidden", "true")
  const spinner = doc.createElement("span")
  spinner.className = "htdr-spinner"
  iconSpan.appendChild(spinner)

  const textSpan = doc.createElement("span")
  textSpan.className = "htdr-text"
  textSpan.textContent = initialMessage

  const progressBar = doc.createElement("div")
  progressBar.className = "htdr-progress"

  toast.appendChild(iconSpan)
  toast.appendChild(textSpan)
  toast.appendChild(progressBar)

  shadow.appendChild(style)
  shadow.appendChild(toast)

  const mountTarget = doc.body ?? doc.documentElement
  mountTarget?.appendChild(host)

  let removeTimer: ReturnType<typeof setTimeout> | undefined

  function clearTimer() {
    if (removeTimer !== undefined) {
      clearTimeout(removeTimer)
      removeTimer = undefined
    }
  }

  function remove() {
    clearTimer()
    host.remove()
  }

  return {
    host,
    update(message: string, percent?: number) {
      clearTimer()
      toast.setAttribute("data-state", "saving")
      textSpan.textContent = message
      if (typeof percent === "number" && Number.isFinite(percent)) {
        const clamped = Math.max(0, Math.min(100, percent))
        progressBar.style.width = `${clamped}%`
      }
    },
    showSuccess(message: string, autoRemoveMs = 2500) {
      clearTimer()
      toast.setAttribute("data-state", "success")
      setSvgIcon(iconSpan, doc, CHECK_ICON_SVG)
      textSpan.textContent = message
      progressBar.style.width = "100%"
      removeTimer = setTimeout(remove, autoRemoveMs)
    },
    showError(message: string, autoRemoveMs = 4000) {
      clearTimer()
      toast.setAttribute("data-state", "error")
      setSvgIcon(iconSpan, doc, ALERT_TRIANGLE_ICON_SVG)
      textSpan.textContent = message
      removeTimer = setTimeout(remove, autoRemoveMs)
    },
    remove,
  }
}
