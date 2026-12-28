/**
 * htdr WebExtension (MV3) Background Worker / Event Page
 *
 * Tracks htdr server connectivity (green icon when connected, orange when disconnected,
 * red on auth/capture error), triggers on-demand page capture when the toolbar icon is clicked,
 * and proxies privileged cross-origin / localhost HTTP requests for the injected capture script.
 */

import { discoverActiveDaemon, probeDaemon, probeServerUrl } from "../../shared/ports.ts"
import { CONNECTOR_VERSION, CONNECTOR_VERSION_HEADER } from "../../shared/version.ts"
import {
  buildAuthHeaders,
  DEFAULT_EXTENSION_CONFIG,
  EXTENSION_CONFIG_STORAGE_KEY,
  getRequiredOriginPattern,
  loadExtensionConfig,
  normalizeServerUrl,
  sanitizeExtensionConfig,
  type ExtensionConnectionConfig,
} from "./config.ts"
import {
  CHUNKED_HTTP_PORT_NAME,
  executeProxiedHttpRequest,
  handleChunkedHttpPort,
  isLocalLoopbackUrl,
  type CaptureProgressMessage,
  type ConfigUpdatedMessage,
  type GetStatusMessage,
  type HttpProxyRequestMessage,
  type ServerAuthContext,
  type StartCaptureResponse,
  type TestConnectionMessage,
  type TestConnectionResponse,
} from "./protocol.ts"
import { getWebExtApi, type WebExtApi, type WebExtMessageSender, type WebExtTab } from "./webext.ts"

export type ExtensionIconState = "connected" | "disconnected" | "error"

export const HEALTH_ALARM_NAME = "htdr-health-check"
export const HEALTH_ALARM_PERIOD_MINUTES = 1

export const MENU_ID_LIBRARY = "htdr-open-library"
export const MENU_ID_SETTINGS = "htdr-open-settings"
export const MENU_ID_CONNECTION = "htdr-connection-settings"
export const MENU_ID_SAVE_PAGE = "htdr-save-page"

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
  remoteProbeTimeoutMs?: number
  statusResetDelayMs?: number
  focusCheckThrottleMs?: number
}

export interface BackgroundController {
  checkDaemonConnection(): Promise<string | null>
  handleActionClick(tab: WebExtTab): Promise<void>
  handleContextMenuClick(menuItemId: string | number, tab?: WebExtTab): Promise<void>
  getState(): {
    connected: boolean
    daemonUrl: string | null
    permissionMissing: boolean
    authFailed: boolean
  }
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

function isTestConnectionMessage(msg: unknown): msg is TestConnectionMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    (msg as { type?: unknown }).type === "htdr:test-connection"
  )
}

function isConfigUpdatedMessage(msg: unknown): msg is ConfigUpdatedMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    (msg as { type?: unknown }).type === "htdr:config-updated"
  )
}

function isGetStatusMessage(msg: unknown): msg is GetStatusMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    (msg as { type?: unknown }).type === "htdr:get-status"
  )
}

export function formatServerLabel(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname.replace(/\/+$/, "")
    return `${parsed.host}${path}`
  } catch {
    return url
  }
}

export function createBackgroundController(
  options: BackgroundControllerOptions,
): BackgroundController {
  const { api } = options
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis)
  const probeTimeoutMs = options.probeTimeoutMs ?? 300
  const remoteProbeTimeoutMs = options.remoteProbeTimeoutMs ?? 2500
  const statusResetDelayMs = options.statusResetDelayMs ?? 4000
  const focusCheckThrottleMs = options.focusCheckThrottleMs ?? 5000

  let config: ExtensionConnectionConfig = { ...DEFAULT_EXTENSION_CONFIG }
  let configLoaded = false
  let configGeneration = 0
  let cachedDaemonUrl: string | null = null
  let connected = false
  let permissionMissing = false
  let authFailed = false
  let lastCheckAt = 0
  let inflightCheck: Promise<string | null> | null = null
  let inflightGeneration = -1
  const savingTabs = new Set<number>()
  const tabResetTimers = new Map<number, ReturnType<typeof setTimeout>>()
  // Tracks tabs where a per-tab icon/title override was applied so future global status updates propagate to them.
  const overriddenTabs = new Set<number>()

  async function ensureConfigLoaded(): Promise<ExtensionConnectionConfig> {
    if (!configLoaded) {
      config = await loadExtensionConfig(api)
      configLoaded = true
    }
    return config
  }

  function getServerAuthContext(): ServerAuthContext {
    return {
      serverBaseUrl: cachedDaemonUrl ?? (config.serverUrl || undefined),
      authToken: config.authToken || undefined,
    }
  }

  function getGlobalIconState(): ExtensionIconState {
    if (connected) return "connected"
    if (authFailed) return "error"
    return "disconnected"
  }

  function getGlobalTitle(): string {
    if (permissionMissing) return "htdr needs site permission — click to grant"
    if (authFailed) return "htdr authentication failed — check Connection settings"
    if (connected) return "Save to htdr"
    return config.serverUrl
      ? "htdr server unreachable (click to retry)"
      : "htdr daemon not running (click to retry)"
  }

  function getConnectionMenuTitle(): string {
    if (permissionMissing) return "Permission needed — Connection..."
    if (connected && cachedDaemonUrl) {
      return `Connected: ${formatServerLabel(cachedDaemonUrl)}`
    }
    if (authFailed) return "Auth failed — Connection..."
    return "Disconnected — Connection..."
  }

  function isAuthorizedCaptureSender(sender: WebExtMessageSender | undefined): boolean {
    if (!sender) return false
    if (api.runtime.id && sender.id && sender.id !== api.runtime.id) return false
    const tabId = sender.tab?.id
    return tabId !== undefined && savingTabs.has(tabId)
  }

  function isExtensionPageSender(sender: WebExtMessageSender | undefined): boolean {
    if (!sender) return false
    if (api.runtime.id && sender.id && sender.id !== api.runtime.id) return false
    if (api.runtime.getURL && typeof sender.url === "string") {
      return sender.url.startsWith(api.runtime.getURL(""))
    }
    return sender.tab === undefined
  }

  async function hasServerHostPermission(serverUrl: string): Promise<boolean> {
    if (!api.permissions) return true
    const origin = getRequiredOriginPattern(serverUrl)
    try {
      return await api.permissions.contains({ origins: [origin] })
    } catch {
      return false
    }
  }

  async function applyGlobalStatus(
    isConnected: boolean,
    daemonUrl: string | null,
    isPermissionMissing = false,
    isAuthFailed = false,
  ): Promise<void> {
    connected = isConnected
    cachedDaemonUrl = daemonUrl
    permissionMissing = isPermissionMissing
    authFailed = isAuthFailed
    const state = getGlobalIconState()
    const title = getGlobalTitle()
    try {
      await api.action.setIcon({ path: getIconPaths(state) })
      await api.action.setTitle({ title })
    } catch {
      // Ignore transient action update errors during browser startup/shutdown.
    }

    try {
      await api.contextMenus?.update?.(MENU_ID_CONNECTION, { title: getConnectionMenuTitle() })
    } catch {
      // Ignore if context menu item is not yet registered.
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
    const state = getGlobalIconState()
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
    if (inflightCheck && inflightGeneration === configGeneration) return inflightCheck

    const myGeneration = configGeneration
    const runCheck = (async () => {
      try {
        const currentConfig = await ensureConfigLoaded()
        if (myGeneration !== configGeneration) return null

        if (!(await hasServerHostPermission(currentConfig.serverUrl))) {
          if (myGeneration === configGeneration) {
            await applyGlobalStatus(false, null, true, false)
          }
          return null
        }

        const headers: Record<string, string> = {
          [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION,
          ...buildAuthHeaders(currentConfig.authToken),
        }

        if (currentConfig.serverUrl) {
          const result = await probeServerUrl(currentConfig.serverUrl, {
            fetchFn,
            timeoutMs: remoteProbeTimeoutMs,
            headers,
            credentials: isLocalLoopbackUrl(currentConfig.serverUrl) ? "omit" : "include",
          })
          if (myGeneration !== configGeneration) return null
          if (result.ok) {
            await applyGlobalStatus(true, result.daemon.url, false, false)
            return result.daemon.url
          }
          await applyGlobalStatus(false, null, false, result.unauthorized)
          return null
        }

        if (cachedDaemonUrl && isLocalLoopbackUrl(cachedDaemonUrl)) {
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
              headers,
            })
            if (myGeneration !== configGeneration) return null
            if (probed) {
              await applyGlobalStatus(true, probed.url, false, false)
              return probed.url
            }
          } catch {
            // Fall through to full discovery.
          }
        }

        const discovered = await discoverActiveDaemon({
          fetchFn,
          timeoutMs: probeTimeoutMs,
          headers,
        })
        if (myGeneration !== configGeneration) return null
        if (discovered) {
          await applyGlobalStatus(true, discovered.url, false, false)
          return discovered.url
        }

        await applyGlobalStatus(false, null, false, false)
        return null
      } finally {
        if (inflightGeneration === myGeneration) {
          lastCheckAt = Date.now()
          inflightCheck = null
          inflightGeneration = -1
        }
      }
    })()

    inflightCheck = runCheck
    inflightGeneration = myGeneration
    return runCheck
  }

  async function testConnection(
    rawServerUrl: string,
    rawAuthToken: string,
  ): Promise<TestConnectionResponse> {
    const normalized = normalizeServerUrl(rawServerUrl)
    if (!normalized.ok) {
      return { ok: false, error: normalized.error }
    }

    const headers: Record<string, string> = {
      [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION,
      ...buildAuthHeaders(rawAuthToken),
    }

    if (normalized.url) {
      const result = await probeServerUrl(normalized.url, {
        fetchFn,
        timeoutMs: remoteProbeTimeoutMs,
        headers,
        credentials: isLocalLoopbackUrl(normalized.url) ? "omit" : "include",
      })
      if (result.ok) {
        return {
          ok: true,
          daemonUrl: result.daemon.url,
          version: result.daemon.version,
        }
      }
      return {
        ok: false,
        unauthorized: result.unauthorized,
        error: result.error ?? "Could not connect to htdr server",
      }
    }

    const discovered = await discoverActiveDaemon({
      fetchFn,
      timeoutMs: probeTimeoutMs,
      headers,
    })
    if (discovered) {
      return {
        ok: true,
        daemonUrl: discovered.url,
        version: discovered.version,
      }
    }
    return {
      ok: false,
      error: "No local htdr daemon found on 127.0.0.1",
    }
  }

  async function handleActionClick(tab: WebExtTab): Promise<void> {
    const tabId = tab.id
    if (tabId === undefined) return
    if (savingTabs.has(tabId)) return

    // Call permissions.request synchronously (before any await) to preserve Firefox's user-gesture requirement.
    if (api.permissions && permissionMissing) {
      const origins = Array.from(
        new Set([
          getRequiredOriginPattern(config.serverUrl),
          "http://127.0.0.1/*",
          "http://localhost/*",
          "<all_urls>",
        ]),
      )
      let granted = false
      try {
        granted = await api.permissions.request({ origins })
      } catch (error) {
        console.warn("[htdr] Could not request host permissions", error)
        granted = false
      }
      if (!granted) {
        await applyGlobalStatus(false, null, true, false)
        await showTabError(tabId, "Site permission is required to connect to htdr", "disconnected")
        return
      }
      permissionMissing = false
    }

    if (!isCapturableUrl(tab.url)) {
      await showTabError(tabId, "Cannot save this page to htdr", getGlobalIconState())
      return
    }

    const daemonUrl = await checkDaemonConnection()
    if (!daemonUrl) {
      await showTabError(
        tabId,
        permissionMissing
          ? "Site permission is required to connect to htdr"
          : authFailed
            ? "Authentication failed — check htdr Connection settings"
            : config.serverUrl
              ? "htdr server is unreachable — check Connection settings"
              : "htdr daemon is not running — start htdr and click again",
        authFailed ? "error" : "disconnected",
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
    if (menuItemId === MENU_ID_SAVE_PAGE) {
      if (tab) {
        await handleActionClick(tab)
      }
      return
    }
    if (menuItemId === MENU_ID_CONNECTION) {
      try {
        await api.runtime.openOptionsPage?.()
      } catch (error) {
        console.warn("[htdr] Could not open extension options page", error)
      }
      return
    }
    if (menuItemId !== MENU_ID_LIBRARY && menuItemId !== MENU_ID_SETTINGS) return
    const daemonUrl = await checkDaemonConnection()
    if (!daemonUrl) {
      if (tab?.id !== undefined) {
        await showTabError(
          tab.id,
          permissionMissing
            ? "Site permission is required to connect to htdr"
            : authFailed
              ? "Authentication failed — check htdr Connection settings"
              : config.serverUrl
                ? "htdr server is unreachable — check Connection settings"
                : "htdr daemon is not running — start htdr and try again",
          authFailed ? "error" : "disconnected",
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

  async function registerContextMenus(): Promise<void> {
    const menus = api.contextMenus
    if (!menus) return
    try {
      await menus.removeAll?.()
    } catch {
      // Ignore cleanup errors and proceed with menu registration.
    }
    for (const item of [
      { id: MENU_ID_LIBRARY, title: "Library", contexts: ["action"] },
      { id: MENU_ID_SETTINGS, title: "Settings", contexts: ["action"] },
      { id: MENU_ID_CONNECTION, title: getConnectionMenuTitle(), contexts: ["action"] },
      { id: MENU_ID_SAVE_PAGE, title: "Save to htdr", contexts: ["page"] },
    ]) {
      try {
        menus.create(item)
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

  api.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return
    const change = changes[EXTENSION_CONFIG_STORAGE_KEY]
    if (!change) return
    config = sanitizeExtensionConfig(change.newValue)
    configLoaded = true
    configGeneration++
    cachedDaemonUrl = null
    void checkDaemonConnection()
  })

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (isHttpProxyRequest(message)) {
      if (!isAuthorizedCaptureSender(sender)) {
        sendResponse({ ok: false, error: "Unauthorized HTTP proxy request" })
        return false
      }
      void executeProxiedHttpRequest(message, fetchFn, getServerAuthContext()).then((resp) => {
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

    if (isTestConnectionMessage(message)) {
      if (!isExtensionPageSender(sender)) {
        sendResponse({ ok: false, error: "Unauthorized connection test request" })
        return false
      }
      void testConnection(message.serverUrl, message.authToken).then((resp) => {
        sendResponse(resp)
      })
      return true
    }

    if (isConfigUpdatedMessage(message)) {
      if (!isExtensionPageSender(sender)) {
        sendResponse({ ok: false, error: "Unauthorized config update request" })
        return false
      }
      void (async () => {
        const latest = await loadExtensionConfig(api)
        const changed =
          !configLoaded ||
          latest.serverUrl !== config.serverUrl ||
          latest.authToken !== config.authToken
        if (changed) {
          config = latest
          configLoaded = true
          configGeneration++
          cachedDaemonUrl = null
        }
        const daemonUrl = await checkDaemonConnection()
        sendResponse({ ok: true, connected: Boolean(daemonUrl), daemonUrl, authFailed })
      })()
      return true
    }

    if (isGetStatusMessage(message)) {
      if (!isExtensionPageSender(sender)) {
        sendResponse({ ok: false, error: "Unauthorized status request" })
        return false
      }
      void (async () => {
        if (!connected && !cachedDaemonUrl) {
          await checkDaemonConnection()
        }
        sendResponse({ connected, daemonUrl: cachedDaemonUrl, authFailed })
      })()
      return true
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
    handleChunkedHttpPort(port, fetchFn, getServerAuthContext())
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
    void registerContextMenus()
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
    getState: () => ({ connected, daemonUrl: cachedDaemonUrl, permissionMissing, authFailed }),
  }
}

// Auto-boot inside extension runtime
const runtimeApi = getWebExtApi()
if (runtimeApi?.action && runtimeApi.runtime?.id) {
  createBackgroundController({ api: runtimeApi })
}
