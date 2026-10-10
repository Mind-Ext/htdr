/**
 * htdr Browser Connector Entry Point
 *
 * Runs in browser via Tampermonkey / Violentmonkey (compiled to dist/htdr-connector.user.js).
 * Captures live DOM, rasterizes canvas elements, extracts metadata,
 * performs preflight CAS deduplication, and submits to local daemon.
 */

import { captureAndIngest } from "./pipeline.ts"
import { isAcademicOrArticlePage, mountConnectorUi } from "./ui.ts"
import type { GMRegisterMenuCommandFunction, GMXmlHttpRequestFunction } from "./types.ts"

export const CONNECTOR_VERSION = "0.1.0"

declare const GM_xmlhttpRequest: GMXmlHttpRequestFunction | undefined
declare const GM_registerMenuCommand: GMRegisterMenuCommandFunction | undefined

/**
 * Initializes connector menu commands and smart contextual UI.
 */
export function initConnector(): void {
  // Prevent execution inside iframes
  if (typeof globalThis !== "undefined" && globalThis.top !== globalThis) {
    return
  }

  const gmXhr = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : undefined
  let ui: ReturnType<typeof mountConnectorUi> | undefined

  // 1. Smart Contextual Activation (Strategy 3)
  // Mount floating UI if the page contains academic metadata or is on a scholarly domain
  if (typeof document !== "undefined" && isAcademicOrArticlePage(document)) {
    ui = mountConnectorUi({
      doc: document,
      onSave: async () => {
        await captureAndIngest({
          gmXhr,
          onProgress: (msg) => ui?.updateStatus(msg),
        })
      },
    })
  }

  // 2. Always register Tampermonkey / Violentmonkey popup menu command (Strategy 2)
  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("📥 Save to htdr", () => {
      if (!ui && typeof document !== "undefined") {
        ui = mountConnectorUi({
          doc: document,
          onSave: () => Promise.resolve(),
        })
      }
      ui?.setSaving(true)
      captureAndIngest({
        gmXhr,
        onProgress: (msg) => ui?.updateStatus(msg),
      }).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        if (ui) {
          ui.showError(msg)
        } else {
          alert("[htdr] Failed to save paper: " + msg)
        }
      })
    })
  }
}

// Auto-boot if running in browser context
if (typeof globalThis !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initConnector())
  } else {
    initConnector()
  }
}

export * from "./types.ts"
export * from "./hash.ts"
export * from "./dom.ts"
export * from "./metadata.ts"
export * from "./assets.ts"
export * from "./ui.ts"
export * from "./pipeline.ts"
