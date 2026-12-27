/**
 * htdr WebExtension (MV3) Background Worker / Event Page
 *
 * Tracks local htdr daemon connectivity (green icon when connected, orange when disconnected),
 * triggers on-demand page capture when the toolbar icon is clicked, and proxies privileged
 * cross-origin / localhost HTTP requests for the injected capture script.
 */

import { discoverActiveDaemon, probeDaemon } from "../../shared/ports.ts"
import { CONNECTOR_VERSION, CONNECTOR_VERSION_HEADER } from "../../shared/version.ts"
import {
  CHUNKED_HTTP_PORT_NAME,
  executeProxiedHttpRequest,
  handleChunkedHttpPort,
  type CaptureProgressMessage,
  type HttpProxyRequestMessage,
  type StartCaptureResponse,
} from "./protocol.ts"
import { getWebExtApi, type WebExtApi, type WebExtMessageSender, type WebExtTab } from "./webext.ts"

export type ExtensionIconState = "connected" | "disconnected" | "error"

export const HEALTH_ALARM_NAME = "htdr-health-check"
export const HEALTH_ALARM_PERIOD_MINUTES = 1

export const MENU_ID_LIBRARY = "htdr-open-library"
export const MENU_ID_SETTINGS = "htdr-open-settings"

const LOCAL_DAEMON_ORIGIN = "http://127.0.0.1/*"

export function getIconPaths(state: ExtensionIconState): Record<string, string> {
  return {
    "16": `/icons/${state}-16.png`,
    "32": `/icons/${state}-32.png`,
    "48": `/icons/${state}-48.png`,
    "128": `/icons/${state}-128.png`,
  }
}

export function isCapturableUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

export interface BackgroundControllerOptions {
  api: WebExtApi
  fetchFn?: typeof fetch
  probeTimeoutMs?: number
  statusResetDelayMs?: number
  focusCheckThrottleMs?: number
}

export interface BackgroundController {
  checkDaemonConnection(): Promise<string | null>
  handleActionClick(tab: WebExtTab): Promise<void>
  handleContextMenuClick(menuItemId: string | number, tab?: WebExtTab): Promise<void>
  getState(): { connected: boolean; daemonUrl: string | null; permissionMissing: boolean }
}

function isHttpProxyRequest(msg: unknown): msg is HttpProxyRequestMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    (msg as { type?: unknown }).type === "htdr:http-request"
  )
}

function isCaptureProgress(msg: unknown): msg is CaptureProgressMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    (msg as { type?: unknown }).type === "htdr:capture-progress"
  )
}

export function createBackgroundController(
  options: BackgroundControllerOptions,
): BackgroundController {
  const { api } = options
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis)
  const probeTimeoutMs = options.probeTimeoutMs ?? 300
  const statusResetDelayMs = options.statusResetDelayMs ?? 4000
  const focusCheckThrottleMs = options.focusCheckThrottleMs ?? 5000

  let cachedDaemonUrl: string | null = null
  let connected = false
  let permissionMissing = false
  let lastCheckAt = 0
  let inflightCheck: Promise<string | null> | null = null
  const savingTabs = new Set<number>()
  const tabResetTimers = new Map<number, ReturnType<typeof setTimeout>>()
  // Tracks tabs where a per-tab icon/title override was applied so future global status updates propagate to them.
  const overriddenTabs = new Set<number>()

  function getGlobalTitle(): string {
    if (permissionMissing) return "htdr needs site permission — click to grant"
    return connected ? "Save to htdr" : "htdr daemon not running (click to retry)"
  }

  function isAuthorizedCaptureSender(sender: WebExtMessageSender | undefined): boolean {
    if (!sender) return false
    if (api.runtime.id && sender.id && sender.id !== api.runtime.id) return false
    const tabId = sender.tab?.id
    return tabId !== undefined && savingTabs.has(tabId)
  }

  async function hasLocalHostPermission(): Promise<boolean> {
    if (!api.permissions) return true
    try {
      return await api.permissions.contains({ origins: [LOCAL_DAEMON_ORIGIN] })
    } catch {
      return true
    }
  }

  async function applyGlobalStatus(
    isConnected: boolean,
    daemonUrl: string | null,
    isPermissionMissing = false,
  ): Promise<void> {
    connected = isConnected
    cachedDaemonUrl = daemonUrl
    permissionMissing = isPermissionMissing
    const state: ExtensionIconState = isConnected ? "connected" : "disconnected"
    const title = getGlobalTitle()
    try {
      await api.action.setIcon({ path: getIconPaths(state) })
      await api.action.setTitle({ title })
    } catch {
      // Ignore transient action update errors during browser startup/shutdown.
    }

    for (const tabId of Array.from(overriddenTabs)) {
      if (savingTabs.has(tabId) || tabResetTimers.has(tabId)) continue
      try {
        await api.action.setIcon({ tabId, path: getIconPaths(state) })
        await api.action.setTitle({ tabId, title })
      } catch {
        overriddenTabs.delete(tabId)
      }
    }
  }

  async function clearTabFeedback(tabId: number, resetIcon: boolean): Promise<void> {
    const existing = tabResetTimers.get(tabId)
    if (existing !== undefined) {
      clearTimeout(existing)
      tabResetTimers.delete(tabId)
    }
    const state: ExtensionIconState = connected ? "connected" : "disconnected"
    const title = getGlobalTitle()
    try {
      if (resetIcon || overriddenTabs.has(tabId)) {
        overriddenTabs.add(tabId)
        await api.action.setIcon({ tabId, path: getIconPaths(state) })
      }
      await api.action.setBadgeText({ tabId, text: "" })
      await api.action.setTitle({ tabId, title })
    } catch {
      overriddenTabs.delete(tabId)
    }
  }

  async function showTabError(
    tabId: number,
    message: string,
    iconState: ExtensionIconState = "error",
  ): Promise<void> {
    const existing = tabResetTimers.get(tabId)
    if (existing !== undefined) clearTimeout(existing)

    overriddenTabs.add(tabId)
    try {
      await api.action.setIcon({ tabId, path: getIconPaths(iconState) })
      await api.action.setBadgeText({ tabId, text: "" })
      await api.action.setTitle({ tabId, title: message })
    } catch {
      overriddenTabs.delete(tabId)
      return
    }

    const timer = setTimeout(() => {
      tabResetTimers.delete(tabId)
      void clearTabFeedback(tabId, true)
    }, statusResetDelayMs)
    tabResetTimers.set(tabId, timer)
  }

  async function checkDaemonConnection(): Promise<string | null> {
    if (inflightCheck) return inflightCheck

    inflightCheck = (async () => {
      try {
        if (!(await hasLocalHostPermission())) {
          await applyGlobalStatus(false, null, true)
          return null
        }

        if (cachedDaemonUrl) {
          try {
            const parsed = new URL(cachedDaemonUrl)
            const port = parsed.port
              ? Number.parseInt(parsed.port, 10)
              : parsed.protocol === "https:"
                ? 443
                : 80
            const probed = await probeDaemon(parsed.hostname, port, {
              fetchFn,
              timeoutMs: probeTimeoutMs,
              headers: { [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION },
            })
            if (probed) {
              await applyGlobalStatus(true, probed.url, false)
              return probed.url
            }
          } catch {
            // Fall through to full discovery.
          }
        }

        const discovered = await discoverActiveDaemon({
          fetchFn,
          timeoutMs: probeTimeoutMs,
          headers: { [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION },
        })
        if (discovered) {
          await applyGlobalStatus(true, discovered.url, false)
          return discovered.url
        }

        await applyGlobalStatus(false, null, false)
        return null
      } finally {
        lastCheckAt = Date.now()
        inflightCheck = null
      }
    })()

    return inflightCheck
  }

  async function handleActionClick(tab: WebExtTab): Promise<void> {
    const tabId = tab.id
    if (tabId === undefined) return
    if (savingTabs.has(tabId)) return

    // Call permissions.request synchronously (before any await) to preserve Firefox's user-gesture requirement.
    if (api.permissions && permissionMissing) {
      let granted = false
      try {
        granted = await api.permissions.request({
          origins: ["http://127.0.0.1/*", "http://localhost/*", "<all_urls>"],
        })
      } catch (error) {
        console.warn("[htdr] Could not request host permissions", error)
        granted = false
      }
      if (!granted) {
        await applyGlobalStatus(false, null, true)
        await showTabError(tabId, "Site permission is required to connect to htdr", "disconnected")
        return
      }
      permissionMissing = false
    }

    if (!isCapturableUrl(tab.url)) {
      await showTabError(
        tabId,
        "Cannot save this page to htdr",
        connected ? "connected" : "disconnected",
      )
      return
    }

    const daemonUrl = await checkDaemonConnection()
    if (!daemonUrl) {
      await showTabError(
        tabId,
        permissionMissing
          ? "Site permission is required to connect to htdr"
          : "htdr daemon is not running — start htdr and click again",
        "disconnected",
      )
      return
    }

    savingTabs.add(tabId)
    const existingTimer = tabResetTimers.get(tabId)
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer)
      tabResetTimers.delete(tabId)
    }

    try {
      await api.action.setBadgeBackgroundColor({ tabId, color: "#74b816" })
      await api.action.setBadgeText({ tabId, text: "..." })
      await api.action.setTitle({ tabId, title: "Saving to htdr..." })

      await api.scripting.executeScript({
        target: { tabId },
        files: ["capture.js"],
      })

      const result = await api.tabs.sendMessage<StartCaptureResponse>(tabId, {
        type: "htdr:start-capture",
        daemonUrl,
      })

      if (!result || !result.ok) {
        await showTabError(tabId, result?.error || "Failed to save page to htdr", "error")
        return
      }

      await clearTabFeedback(tabId, false)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      await showTabError(tabId, `Save failed: ${msg}`, "error")
    } finally {
      savingTabs.delete(tabId)
    }
  }

  async function handleContextMenuClick(
    menuItemId: string | number,
    tab?: WebExtTab,
  ): Promise<void> {
    if (menuItemId !== MENU_ID_LIBRARY && menuItemId !== MENU_ID_SETTINGS) return
    const daemonUrl = await checkDaemonConnection()
    if (!daemonUrl) {
      if (tab?.id !== undefined) {
        await showTabError(
          tab.id,
          permissionMissing
            ? "Site permission is required to connect to htdr"
            : "htdr daemon is not running — start htdr and try again",
          "disconnected",
        )
      }
      return
    }
    const targetUrl = menuItemId === MENU_ID_SETTINGS ? `${daemonUrl}/settings` : `${daemonUrl}/`
    try {
      await api.tabs.create?.({ url: targetUrl })
    } catch (error) {
      console.warn("[htdr] Could not open htdr tab:", targetUrl, error)
    }
  }

  function registerContextMenus(): void {
    const menus = api.contextMenus
    if (!menus) return
    for (const item of [
      { id: MENU_ID_LIBRARY, title: "Library" },
      { id: MENU_ID_SETTINGS, title: "Settings" },
    ]) {
      try {
        menus.create({ id: item.id, title: item.title, contexts: ["action"] })
      } catch {
        // Ignore duplicate ID if menu item was already registered.
      }
    }
  }

  // Register listeners synchronously at top level (required for MV3 service workers)
  api.action.onClicked.addListener((tab) => {
    void handleActionClick(tab)
  })

  api.contextMenus?.onClicked.addListener((info, tab) => {
    void handleContextMenuClick(info.menuItemId, tab)
  })

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (isHttpProxyRequest(message)) {
      if (!isAuthorizedCaptureSender(sender)) {
        sendResponse({ ok: false, error: "Unauthorized HTTP proxy request" })
        return false
      }
      void executeProxiedHttpRequest(message, fetchFn).then((resp) => {
        if (!resp.ok) {
          console.warn(
            "[htdr] Proxied HTTP request failed:",
            message.method,
            message.url,
            resp.error,
          )
        }
        sendResponse(resp)
      })
      return true
    }

    if (isCaptureProgress(message)) {
      const tabId = sender.tab?.id
      if (tabId !== undefined && savingTabs.has(tabId)) {
        void Promise.resolve(api.action.setTitle({ tabId, title: message.status })).catch(() => {})
      }
      return false
    }

    return false
  })

  api.runtime.onConnect?.addListener((port) => {
    if (port.name !== CHUNKED_HTTP_PORT_NAME) return
    if (!isAuthorizedCaptureSender(port.sender)) {
      try {
        port.postMessage({ ok: false, error: "Unauthorized HTTP proxy request" })
        port.disconnect()
      } catch {
        // Ignore already-closed port.
      }
      return
    }
    handleChunkedHttpPort(port, fetchFn)
  })

  const ensureAlarm = () => {
    const alarms = api.alarms
    if (!alarms) return
    if (alarms.get) {
      void alarms
        .get(HEALTH_ALARM_NAME)
        .then((existing) => {
          if (!existing) {
            alarms.create(HEALTH_ALARM_NAME, { periodInMinutes: HEALTH_ALARM_PERIOD_MINUTES })
          }
        })
        .catch(() => {})
    } else {
      alarms.create(HEALTH_ALARM_NAME, { periodInMinutes: HEALTH_ALARM_PERIOD_MINUTES })
    }
  }

  api.runtime.onInstalled?.addListener(() => {
    registerContextMenus()
    ensureAlarm()
    void checkDaemonConnection()
  })

  api.runtime.onStartup?.addListener(() => {
    ensureAlarm()
    void checkDaemonConnection()
  })

  api.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === HEALTH_ALARM_NAME) {
      void checkDaemonConnection()
    }
  })

  api.windows?.onFocusChanged.addListener((windowId) => {
    if (windowId === api.windows?.WINDOW_ID_NONE) return
    if (Date.now() - lastCheckAt >= focusCheckThrottleMs) {
      void checkDaemonConnection()
    }
  })

  // Initial check when the service worker / event page boots
  ensureAlarm()
  void checkDaemonConnection()

  return {
    checkDaemonConnection,
    handleActionClick,
    handleContextMenuClick,
    getState: () => ({ connected, daemonUrl: cachedDaemonUrl, permissionMissing }),
  }
}

// Auto-boot inside extension runtime
const runtimeApi = getWebExtApi()
if (runtimeApi?.action && runtimeApi.runtime?.id) {
  createBackgroundController({ api: runtimeApi })
}
