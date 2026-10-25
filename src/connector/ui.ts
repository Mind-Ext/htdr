/**
 * Contextual academic page detection and non-intrusive Shadow DOM UI.
 */

import type { ConnectorUiHandle, MountUiOptions } from "./types.ts"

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

  const shadow = host.attachShadow({ mode: "open" })

  const style = doc.createElement("style")
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      bottom: 24px;
      right: 24px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.4;
      color: #18181b;
      user-select: none;
      -webkit-user-select: none;
    }

    .htdr-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      background: #18181b;
      color: #f4f4f5;
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 9999px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15), 0 2px 4px rgba(0, 0, 0, 0.1);
      cursor: pointer;
      transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
      opacity: 0.88;
    }

    .htdr-pill:hover {
      opacity: 1;
      transform: translateY(-1px);
      box-shadow: 0 6px 16px rgba(0, 0, 0, 0.22), 0 2px 6px rgba(0, 0, 0, 0.12);
      background: #09090b;
    }

    .htdr-pill:active {
      transform: translateY(0);
    }

    .htdr-pill[data-state="saving"] {
      cursor: wait;
      opacity: 0.95;
      background: #27272a;
    }

    .htdr-pill[data-state="error"] {
      background: #7f1d1d;
      color: #fef2f2;
      border-color: #991b1b;
      cursor: pointer;
    }

    .htdr-icon {
      font-size: 14px;
      display: inline-block;
      line-height: 1;
    }

    .htdr-spinner {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 2px solid rgba(255, 255, 255, 0.3);
      border-top-color: #ffffff;
      border-radius: 50%;
      animation: htdr-spin 0.8s linear infinite;
    }

    @keyframes htdr-spin {
      to { transform: rotate(360deg); }
    }

    .htdr-text {
      font-weight: 500;
      letter-spacing: -0.01em;
    }
  `

  const pill = doc.createElement("button")
  pill.className = "htdr-pill"
  pill.setAttribute("type", "button")
  pill.setAttribute("data-state", "idle")

  const iconSpan = doc.createElement("span")
  iconSpan.className = "htdr-icon"
  iconSpan.textContent = "📥"

  const textSpan = doc.createElement("span")
  textSpan.className = "htdr-text"
  textSpan.textContent = "Save to htdr"

  pill.appendChild(iconSpan)
  pill.appendChild(textSpan)

  shadow.appendChild(style)
  shadow.appendChild(pill)

  let isSaving = false

  async function handleClick() {
    if (isSaving) return
    isSaving = true
    pill.setAttribute("data-state", "saving")
    iconSpan.innerHTML = '<span class="htdr-spinner"></span>'
    textSpan.textContent = "Saving to htdr..."

    try {
      await options.onSave()
    } catch (err) {
      isSaving = false
      pill.setAttribute("data-state", "error")
      iconSpan.textContent = "⚠️"
      const msg = err instanceof Error ? err.message : "Failed to save"
      textSpan.textContent = msg
      setTimeout(() => {
        if (!isSaving) {
          pill.setAttribute("data-state", "idle")
          iconSpan.textContent = "📥"
          textSpan.textContent = "Save to htdr"
        }
      }, 4000)
    }
  }

  pill.addEventListener("click", () => {
    void handleClick()
  })

  if (doc.body) {
    doc.body.appendChild(host)
  }

  return {
    updateStatus(message: string) {
      if (textSpan) textSpan.textContent = message
    },
    showError(message: string) {
      isSaving = false
      pill.setAttribute("data-state", "error")
      iconSpan.textContent = "⚠️"
      textSpan.textContent = message
      setTimeout(() => {
        if (!isSaving) {
          pill.setAttribute("data-state", "idle")
          iconSpan.textContent = "📥"
          textSpan.textContent = "Save to htdr"
        }
      }, 5000)
    },
    setSaving(saving: boolean) {
      isSaving = saving
      if (saving) {
        pill.setAttribute("data-state", "saving")
        iconSpan.innerHTML = '<span class="htdr-spinner"></span>'
      } else {
        pill.setAttribute("data-state", "idle")
        iconSpan.textContent = "📥"
        textSpan.textContent = "Save to htdr"
      }
    },
    remove() {
      host.remove()
    },
  }
}
