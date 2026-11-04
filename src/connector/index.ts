/**
 * htdr Browser Connector Entry Point
 *
 * Runs in browser via Tampermonkey / Violentmonkey (compiled to dist/htdr-connector.user.js).
 * Captures live DOM, rasterizes canvas elements, extracts metadata,
 * performs preflight CAS deduplication, and submits to local daemon.
 */

import { applyThemeToElement } from "../ui/tokens.ts"
import { discoverActiveDaemon } from "../shared/ports.ts"
import type { SettingsSnapshot } from "../shared/settings.ts"
import {
  captureAndIngest,
  getCachedDaemonUrl,
  setCachedDaemonUrl,
  sendDaemonPost,
} from "./pipeline.ts"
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
  if (typeof window !== "undefined" && window.top !== window.self) {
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

  // Userscripts run on publishers' origins, so use their privileged HTTP transport.
  let themeRequestPending = false
  let nextThemeRetry = 0
  let themeRetryDelay = 30000
  const refreshTheme = async () => {
    if (
      !ui ||
      themeRequestPending ||
      document.visibilityState === "hidden" ||
      Date.now() < nextThemeRetry
    )
      return
    themeRequestPending = true
    try {
      let daemonUrl = getCachedDaemonUrl()
      if (!daemonUrl) {
        const daemon = await discoverActiveDaemon({ gmXhr })
        daemonUrl = daemon?.url ?? null
        if (daemonUrl) setCachedDaemonUrl(daemonUrl)
      }
      if (!daemonUrl) throw new Error("Daemon unavailable")
      const snapshot = await sendDaemonPost<SettingsSnapshot>(
        daemonUrl + "/api/settings",
        "",
        null,
        { gmXhr, method: "GET", timeoutMs: 3000 },
      )
      applyThemeToElement(document.getElementById("htdr-connector-host"), snapshot.settings.theme)
      nextThemeRetry = 0
      themeRetryDelay = 30000
    } catch {
      // Cosmetic refresh failures must not invalidate capture's daemon cache.
      nextThemeRetry = Date.now() + themeRetryDelay
      themeRetryDelay = Math.min(themeRetryDelay * 2, 300000)
    } finally {
      themeRequestPending = false
    }
  }
  const onFocus = () => {
    void refreshTheme()
  }
  if (ui) {
    void refreshTheme()
    const timer = window.setInterval(onFocus, 30000)
    window.addEventListener("focus", onFocus)
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) {
        window.clearInterval(timer)
        window.removeEventListener("focus", onFocus)
      }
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
      void refreshTheme()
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
