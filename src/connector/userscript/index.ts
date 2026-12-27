/**
 * htdr Browser Connector Entry Point
 *
 * Runs in browser via Tampermonkey / Violentmonkey (compiled to dist/htdr-connector.user.js).
 * Captures live DOM, rasterizes canvas elements, extracts metadata,
 * performs preflight CAS deduplication, and submits to local daemon.
 */

import { applyThemeToElement } from "../../ui/tokens.ts"
import { discoverActiveDaemon } from "../../shared/ports.ts"
import { CONNECTOR_VERSION, CONNECTOR_VERSION_HEADER } from "../../shared/version.ts"
import { extractCanonicalUrlFromHtml, stripUrlHash } from "../../shared/canonical_url.ts"
import type { SettingsSnapshot } from "../../shared/settings.ts"
import {
  captureAndIngest,
  DaemonTransportError,
  getCachedDaemonUrl,
  setCachedDaemonUrl,
  sendDaemonPost,
} from "../pipeline.ts"
import { isAcademicOrArticlePage, mountConnectorUi } from "./ui.ts"
import type {
  ConnectorPosition,
  GMRegisterMenuCommandFunction,
  GMXmlHttpRequestFunction,
} from "../types.ts"

export { CONNECTOR_VERSION } from "../../shared/version.ts"

declare const GM_xmlhttpRequest: GMXmlHttpRequestFunction | undefined
declare const GM_registerMenuCommand: GMRegisterMenuCommandFunction | undefined
declare const GM_getValue: ((key: string) => unknown) | undefined
declare const GM_setValue: ((key: string, value: ConnectorPosition) => void) | undefined

const POSITION_KEY = "connectorPosition"

function readConnectorPosition(): ConnectorPosition | undefined {
  try {
    if (typeof GM_getValue !== "function") return
    const position = GM_getValue(POSITION_KEY) as Partial<ConnectorPosition> | undefined
    const { x, y } = position ?? {}
    if (typeof x === "number" && typeof y === "number" && x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      return { x, y }
    }
  } catch (error) {
    console.debug("[htdr] Connector position unavailable", error)
  }
}

function writeConnectorPosition(position: ConnectorPosition): void {
  try {
    if (typeof GM_setValue === "function") GM_setValue(POSITION_KEY, position)
  } catch (error) {
    console.debug("[htdr] Could not store connector position", error)
  }
}

function getLookupCanonical(doc: Document): string | undefined {
  const links = Array.from(
    doc.querySelectorAll('link[rel="canonical" i][href]'),
    (link) => link.outerHTML,
  )
  const canonicalUrl = extractCanonicalUrlFromHtml(links.join("\n"))
  // Legacy ingest can interpret a relative canonical as another site's host.
  return canonicalUrl && /^https?:\/\//i.test(canonicalUrl) ? canonicalUrl : undefined
}

interface LookupPage {
  pageUrl: string
  canonicalUrl?: string
  sourceUrl: string
}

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
  let saveRevision = 0
  let lookupPage: LookupPage | undefined
  let lastLookupPage: LookupPage | undefined
  const getLookupPage = () => {
    const pageUrl = stripUrlHash(document.location.href)
    const canonicalUrl = getLookupCanonical(document)
    if (lookupPage?.pageUrl !== pageUrl || lookupPage.canonicalUrl !== canonicalUrl) {
      // A client-side navigation can leave the previous paper's canonical link behind.
      const staleCanonical =
        lookupPage?.pageUrl !== pageUrl && lookupPage?.canonicalUrl === canonicalUrl
      lookupPage = {
        pageUrl,
        canonicalUrl,
        sourceUrl: (!staleCanonical && canonicalUrl) || pageUrl,
      }
    }
    return lookupPage
  }
  const mountUi = () =>
    mountConnectorUi({
      doc: document,
      position: readConnectorPosition(),
      onPositionChange: writeConnectorPosition,
      canOpen: () => {
        if (getLookupPage() === lastLookupPage) return true
        void refreshSavedDocument(true)
        return false
      },
      onSave: async () => {
        const page = getLookupPage()
        const saved = await captureAndIngest({
          gmXhr,
          omitCanonical: !!page.canonicalUrl && page.sourceUrl !== page.canonicalUrl,
          onProgress: (msg) => ui?.updateStatus(msg),
        })
        saveRevision++
        if (getLookupPage() === page) {
          lastLookupPage = page
          ui?.setReaderUrl(saved.readerUrl)
        }
      },
    })

  // 1. Smart Contextual Activation (Strategy 3)
  // Mount floating UI if the page contains academic metadata or is on a scholarly domain
  if (typeof document !== "undefined" && isAcademicOrArticlePage(document)) {
    ui = mountUi()
  }

  let daemonDiscovery: Promise<string | null> | undefined
  const findDaemon = () => {
    daemonDiscovery ??= discoverActiveDaemon({
      gmXhr,
      headers: { [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION },
    })
      .then((daemon) => {
        if (daemon) setCachedDaemonUrl(daemon.url)
        return daemon?.url ?? null
      })
      .finally(() => {
        daemonDiscovery = undefined
      })
    return daemonDiscovery
  }

  const lookupReaderUrl = async (daemonUrl: string, sourceUrl: string) => {
    const lookup = new URL("/api/documents/lookup", daemonUrl)
    lookup.searchParams.set("url", sourceUrl)
    const result = await sendDaemonPost<{ readerPath: string | null }>(lookup.href, "", null, {
      gmXhr,
      method: "GET",
      timeoutMs: 3000,
    })
    return result?.readerPath && /^\/read\/[^/?#\\]+\/$/.test(result.readerPath)
      ? new URL(result.readerPath, daemonUrl).href
      : null
  }

  let pendingLookup: LookupPage | undefined
  const refreshSavedDocument = async (onlyOnPageChange = false) => {
    if (!ui || !gmXhr || document.visibilityState === "hidden") return

    const page = getLookupPage()
    const pageChanged = page !== lastLookupPage
    if ((onlyOnPageChange && !pageChanged) || pendingLookup === page) return
    if (pageChanged) ui.setReaderUrl(null)
    lastLookupPage = page
    pendingLookup = page
    const revision = saveRevision
    let readerUrl: string | null = null
    try {
      const cached = getCachedDaemonUrl()
      if (cached) {
        try {
          readerUrl = await lookupReaderUrl(cached, page.sourceUrl)
        } catch (error) {
          if (!(error instanceof DaemonTransportError)) throw error
          if (getCachedDaemonUrl() === cached) setCachedDaemonUrl(null)
          const daemonUrl = getCachedDaemonUrl() || (await findDaemon())
          if (daemonUrl) readerUrl = await lookupReaderUrl(daemonUrl, page.sourceUrl)
        }
      } else {
        const daemonUrl = await findDaemon()
        if (daemonUrl) readerUrl = await lookupReaderUrl(daemonUrl, page.sourceUrl)
      }
    } catch (error) {
      console.debug("[htdr] Saved document lookup unavailable", error)
    }
    if (pendingLookup !== page) return
    pendingLookup = undefined
    if (revision === saveRevision && getLookupPage() === page) {
      ui.setReaderUrl(readerUrl)
    }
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
      const daemonUrl = getCachedDaemonUrl() || (await findDaemon())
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
    void refreshSavedDocument()
  }
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) onFocus()
  }
  if (ui) {
    onFocus()
    const themeTimer = window.setInterval(() => void refreshTheme(), 30000)
    const lookupTimer = gmXhr
      ? window.setInterval(() => void refreshSavedDocument(true), 1000)
      : undefined
    window.addEventListener("focus", onFocus)
    window.addEventListener("pageshow", onPageShow)
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) {
        window.clearInterval(themeTimer)
        window.clearInterval(lookupTimer)
        window.removeEventListener("focus", onFocus)
        window.removeEventListener("pageshow", onPageShow)
      }
    })
  }

  // 2. Always register Tampermonkey / Violentmonkey popup menu command (Strategy 2)
  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("📥 Save to htdr", () => {
      if (typeof document === "undefined") return
      ui ??= mountUi()
      void refreshTheme()
      void ui.save()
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

export * from "../types.ts"
export * from "../hash.ts"
export * from "../dom.ts"
export * from "../metadata.ts"
export * from "../assets.ts"
export * from "./ui.ts"
export * from "../pipeline.ts"
