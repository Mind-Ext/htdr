import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { Window } from "happy-dom"
import { cloneAndPrepareDom } from "../../src/connector/dom.ts"
import type { captureAndIngest } from "../../src/connector/pipeline.ts"
import {
  CHUNKED_HTTP_PORT_NAME,
  createExtensionGmXhr,
  deserializeRequestBody,
  executeProxiedHttpRequest,
  handleChunkedHttpPort,
  serializeRequestBody,
  type HttpProxyRequestMessage,
  type StartCaptureResponse,
} from "../../src/connector/extension/protocol.ts"
import {
  createBackgroundController,
  getIconPaths,
  HEALTH_ALARM_NAME,
  isCapturableUrl,
  MENU_ID_CONNECTION,
  MENU_ID_LIBRARY,
  MENU_ID_SAVE_PAGE,
  MENU_ID_SETTINGS,
} from "../../src/connector/extension/background.ts"
import {
  EXTENSION_CONFIG_STORAGE_KEY,
  getRequiredOriginPattern,
  isRequestToServer,
  loadExtensionConfig,
  normalizeServerUrl,
  saveExtensionConfig,
} from "../../src/connector/extension/config.ts"
import { initOptionsPage } from "../../src/connector/extension/options.ts"
import { probeServerUrl } from "../../src/shared/ports.ts"
import {
  isAlreadyArchivedReaderPage,
  registerCaptureListener,
} from "../../src/connector/extension/capture.ts"
import { CAPTURE_TOAST_ID, mountCaptureToast } from "../../src/connector/extension/toast.ts"
import type {
  WebExtAlarm,
  WebExtApi,
  WebExtMessageSender,
  WebExtPort,
  WebExtTab,
} from "../../src/connector/extension/webext.ts"
import {
  buildManifest,
  encodeZip,
  EXTENSION_ICON_SIZES,
  EXTENSION_ICON_VARIANTS,
} from "../../scripts/build_extension.ts"

function createMockPortPair(name: string, sender?: WebExtMessageSender) {
  const clientListeners: Array<(msg: unknown) => void> = []
  const serverListeners: Array<(msg: unknown) => void> = []
  const clientDisconnects: Array<() => void> = []
  const serverDisconnects: Array<() => void> = []
  let disconnected = false

  const clientPort: WebExtPort = {
    name,
    postMessage(msg) {
      if (disconnected) return
      for (const cb of serverListeners) cb(msg)
    },
    disconnect() {
      if (disconnected) return
      disconnected = true
      for (const cb of serverDisconnects) cb()
    },
    onMessage: {
      addListener(cb) {
        clientListeners.push(cb)
      },
    },
    onDisconnect: {
      addListener(cb) {
        clientDisconnects.push(cb)
      },
    },
  }

  const serverPort: WebExtPort = {
    name,
    sender,
    postMessage(msg) {
      if (disconnected) return
      for (const cb of clientListeners) cb(msg)
    },
    disconnect() {
      if (disconnected) return
      disconnected = true
      for (const cb of clientDisconnects) cb()
    },
    onMessage: {
      addListener(cb) {
        serverListeners.push(cb)
      },
    },
    onDisconnect: {
      addListener(cb) {
        serverDisconnects.push(cb)
      },
    },
  }

  return { clientPort, serverPort }
}

function createMockWebExtApi(options?: {
  hasPermission?: boolean
  requestPermissionResult?: boolean
  existingAlarm?: WebExtAlarm
  initialStorage?: Record<string, unknown>
}) {
  const iconCalls: Array<{ path: Record<string, string>; tabId?: number }> = []
  const titleCalls: Array<{ title: string; tabId?: number }> = []
  const badgeCalls: Array<{ text: string; tabId?: number }> = []
  const badgeColorCalls: Array<{ color: string; tabId?: number }> = []
  const executedScripts: Array<{ target: { tabId: number }; files: string[] }> = []
  const createdAlarms: Array<{ name: string; periodInMinutes: number }> = []
  const createdTabs: Array<{ url: string }> = []
  const createdMenus: Array<{ id: string; title: string; contexts: string[] }> = []
  const updatedMenus: Array<{ id: string | number; title?: string; enabled?: boolean }> = []
  let removedAllMenusCount = 0
  let openOptionsCalls = 0
  const storageData: Record<string, unknown> = { ...(options?.initialStorage ?? {}) }
  const storageListeners: Array<
    (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void
  > = []

  let hasPermission = options?.hasPermission ?? true
  const requestPermissionResult = options?.requestPermissionResult ?? true
  const permissionRequests: Array<{ origins?: string[]; permissions?: string[] }> = []

  let installedListener: (() => void) | undefined
  let clickListener: ((tab: WebExtTab) => void) | undefined
  let messageListener:
    | ((
        message: unknown,
        sender: WebExtMessageSender,
        sendResponse: (response?: unknown) => void,
      ) => boolean | void)
    | undefined
  let alarmListener: ((alarm: WebExtAlarm) => void) | undefined
  let tabMessageHandler: (tabId: number, msg: unknown) => Promise<unknown> = async () => ({
    ok: true,
    readerUrl: "http://127.0.0.1:23742/read/abc/",
  })

  const api: WebExtApi = {
    runtime: {
      id: "test-ext-id",
      getURL(path: string) {
        return `chrome-extension://test-ext-id/${path.replace(/^\/+/, "")}`
      },
      openOptionsPage() {
        openOptionsCalls++
      },
      onInstalled: {
        addListener(cb) {
          installedListener = cb
        },
      },
      onStartup: { addListener: vi.fn() },
      onMessage: {
        addListener(cb) {
          messageListener = cb
        },
      },
      sendMessage: vi.fn(async () => ({}) as never),
      onConnect: { addListener: vi.fn() },
    },
    storage: {
      local: {
        async get(keys) {
          if (keys === undefined || keys === null) return { ...storageData }
          if (typeof keys === "string") {
            return keys in storageData ? { [keys]: storageData[keys] } : {}
          }
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {}
            for (const k of keys) {
              if (k in storageData) out[k] = storageData[k]
            }
            return out
          }
          const out: Record<string, unknown> = { ...keys }
          for (const k of Object.keys(keys)) {
            if (k in storageData) out[k] = storageData[k]
          }
          return out
        },
        async set(items) {
          const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: storageData[k], newValue: v }
            storageData[k] = v
          }
          for (const cb of storageListeners) cb(changes, "local")
        },
      },
      onChanged: {
        addListener(cb) {
          storageListeners.push(cb)
        },
      },
    },
    action: {
      onClicked: {
        addListener(cb) {
          clickListener = cb
        },
      },
      setIcon(details) {
        iconCalls.push(details)
      },
      setTitle(details) {
        titleCalls.push(details)
      },
      setBadgeText(details) {
        badgeCalls.push(details)
      },
      setBadgeBackgroundColor(details) {
        badgeColorCalls.push(details)
      },
    },
    tabs: {
      async sendMessage<T>(tabId: number, msg: unknown): Promise<T> {
        return (await tabMessageHandler(tabId, msg)) as T
      },
      create(props) {
        createdTabs.push(props)
      },
    },
    contextMenus: {
      create(props) {
        createdMenus.push(props)
      },
      update(id, props) {
        updatedMenus.push({ id, ...props })
      },
      removeAll() {
        removedAllMenusCount++
        createdMenus.length = 0
      },
      onClicked: { addListener: vi.fn() },
    },
    scripting: {
      async executeScript(details) {
        executedScripts.push(details)
      },
    },
    alarms: {
      async get(name) {
        return options?.existingAlarm?.name === name ? options.existingAlarm : undefined
      },
      create(name, info) {
        createdAlarms.push({ name, periodInMinutes: info.periodInMinutes })
      },
      onAlarm: {
        addListener(cb) {
          alarmListener = cb
        },
      },
    },
    permissions: {
      async contains() {
        return hasPermission
      },
      async request(perms) {
        permissionRequests.push(perms)
        if (requestPermissionResult) {
          hasPermission = true
        }
        return requestPermissionResult
      },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      onFocusChanged: { addListener: vi.fn() },
    },
  }

  return {
    api,
    iconCalls,
    titleCalls,
    badgeCalls,
    badgeColorCalls,
    executedScripts,
    createdAlarms,
    createdTabs,
    createdMenus,
    updatedMenus,
    getRemovedAllMenusCount: () => removedAllMenusCount,
    permissionRequests,
    storageData,
    getOpenOptionsCalls: () => openOptionsCalls,
    setHasPermission(val: boolean) {
      hasPermission = val
    },
    getInstalledListener: () => installedListener,
    getClickListener: () => clickListener,
    getMessageListener: () => messageListener,
    getAlarmListener: () => alarmListener,
    setTabMessageHandler(fn: (tabId: number, msg: unknown) => Promise<unknown>) {
      tabMessageHandler = fn
    },
  }
}

describe("MV3 extension protocol & GM transport", () => {
  it("round-trips FormData containing JSON string and binary Blob", async () => {
    const form = new FormData()
    form.append("metadata", JSON.stringify({ url: "https://arxiv.org/html/1234.5678" }))
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    form.append("asset_deadbeef", new Blob([bytes], { type: "image/png" }), "fig1.png")

    const serialized = await serializeRequestBody(form)
    expect(serialized?.kind).toBe("formdata")

    const deserialized = deserializeRequestBody(serialized)
    expect(deserialized).toBeInstanceOf(FormData)
    const outForm = deserialized as FormData
    expect(outForm.get("metadata")).toBe('{"url":"https://arxiv.org/html/1234.5678"}')
    const outBlob = outForm.get("asset_deadbeef") as File
    expect(outBlob).toBeInstanceOf(Blob)
    expect(outBlob.type).toBe("image/png")
    expect(new Uint8Array(await outBlob.arrayBuffer())).toEqual(bytes)
  })

  it("proxies binary, blob, text, and JSON requests with proper credentials policy", async () => {
    const seenCredentials: Array<{ url: string; credentials?: RequestCredentials }> = []
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      seenCredentials.push({ url, credentials: init?.credentials })
      if (url.endsWith("/image.png")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "image/png", "content-length": "4" },
        })
      }
      if (url.endsWith("/plain.txt")) {
        return new Response("hello world", {
          status: 200,
          headers: { "content-type": "text/plain" },
        })
      }
      expect(init?.method).toBe("POST")
      return new Response(
        JSON.stringify({ ok: true, received: await new Response(init?.body).text() }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      )
    })

    const gmXhr = createExtensionGmXhr((req: HttpProxyRequestMessage) =>
      executeProxiedHttpRequest(req, mockFetch),
    )

    const binaryResp = await new Promise<{ status: number; bytes: Uint8Array; headers?: string }>(
      (resolve, reject) => {
        gmXhr({
          method: "GET",
          url: "https://cdn.example.com/image.png",
          responseType: "arraybuffer",
          onload: (resp) =>
            resolve({
              status: resp.status,
              bytes: new Uint8Array(resp.response as ArrayBuffer),
              headers: resp.responseHeaders,
            }),
          onerror: reject,
        })
      },
    )

    expect(binaryResp.status).toBe(200)
    expect(binaryResp.bytes).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(binaryResp.headers).toContain("content-type: image/png")

    const blobResp = await new Promise<Blob>((resolve, reject) => {
      gmXhr({
        method: "GET",
        url: "https://cdn.example.com/image.png",
        responseType: "blob",
        onload: (resp) => resolve(resp.response as Blob),
        onerror: reject,
      })
    })
    expect(blobResp).toBeInstanceOf(Blob)
    expect(new Uint8Array(await blobResp.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]))

    const textResp = await new Promise<string | undefined>((resolve, reject) => {
      gmXhr({
        method: "GET",
        url: "https://cdn.example.com/plain.txt",
        onload: (resp) => resolve(resp.responseText),
        onerror: reject,
      })
    })
    expect(textResp).toBe("hello world")

    const jsonResp = await new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      gmXhr({
        method: "POST",
        url: "http://127.0.0.1:23742/api/preflight",
        headers: { "Content-Type": "application/json" },
        data: JSON.stringify({ manifest: [] }),
        responseType: "json",
        onload: (resp) => resolve({ status: resp.status, body: resp.response }),
        onerror: reject,
      })
    })

    expect(jsonResp.status).toBe(200)
    expect(jsonResp.body).toEqual({ ok: true, received: '{"manifest":[]}' })

    expect(seenCredentials).toEqual([
      { url: "https://cdn.example.com/image.png", credentials: "include" },
      { url: "https://cdn.example.com/image.png", credentials: "include" },
      { url: "https://cdn.example.com/plain.txt", credentials: "include" },
      { url: "http://127.0.0.1:23742/api/preflight", credentials: "omit" },
    ])
  })

  it("streams large payloads over a chunked runtime Port when exceeding threshold", async () => {
    const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
      const form = init?.body as FormData
      const meta = form.get("metadata")
      return new Response(
        JSON.stringify({ receivedLen: typeof meta === "string" ? meta.length : 0 }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      )
    })

    const sendMessageSpy = vi.fn(async () => ({ ok: true }))
    const connect = ({ name }: { name: string }) => {
      expect(name).toBe(CHUNKED_HTTP_PORT_NAME)
      const { clientPort, serverPort } = createMockPortPair(name)
      handleChunkedHttpPort(serverPort, mockFetch)
      return clientPort
    }

    const gmXhr = createExtensionGmXhr(sendMessageSpy, {
      connect,
      chunkThresholdChars: 100,
      chunkSizeChars: 40,
    })

    const form = new FormData()
    const payload = "x".repeat(250)
    form.append("metadata", payload)

    const result = await new Promise<{ receivedLen: number }>((resolve, reject) => {
      gmXhr({
        method: "POST",
        url: "http://127.0.0.1:23742/api/ingest",
        data: form,
        responseType: "json",
        onload: (resp) => resolve(resp.response as { receivedLen: number }),
        onerror: reject,
      })
    })

    expect(sendMessageSpy).not.toHaveBeenCalled()
    expect(result).toEqual({ receivedLen: 250 })
  })

  it("maps timeout and rejected sendMessage to ontimeout and onerror", async () => {
    const timeoutXhr = createExtensionGmXhr(async () => ({ ok: false, timedOut: true }))
    const timedOut = await new Promise<boolean>((resolve) => {
      timeoutXhr({
        method: "GET",
        url: "http://127.0.0.1:23742/api/health",
        ontimeout: () => resolve(true),
        onerror: () => resolve(false),
      })
    })
    expect(timedOut).toBe(true)

    const rejectXhr = createExtensionGmXhr(async () => {
      throw new Error("Message length exceeded maximum allowed length")
    })
    const err = await new Promise<unknown>((resolve) => {
      rejectXhr({
        method: "POST",
        url: "http://127.0.0.1:23742/api/ingest",
        onerror: (e) => resolve(e),
      })
    })
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toContain("Message length exceeded")
  })
})

describe("MV3 extension background controller", () => {
  it("validates capturable URLs", () => {
    expect(isCapturableUrl("https://arxiv.org/html/2401.00001")).toBe(true)
    expect(isCapturableUrl("http://example.com/paper")).toBe(true)
    expect(isCapturableUrl("chrome://extensions")).toBe(false)
    expect(isCapturableUrl("about:debugging")).toBe(false)
    expect(isCapturableUrl(undefined)).toBe(false)
  })

  it("shows orange icon when disconnected and green icon when daemon is reachable", async () => {
    let daemonUp = false
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (daemonUp && url === "http://127.0.0.1:23742/api/health") {
        return new Response(JSON.stringify({ status: "ok", service: "htdr", version: "0.1.0" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error("ECONNREFUSED")
    })

    const mock = createMockWebExtApi()
    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      probeTimeoutMs: 50,
    })

    const offlineUrl = await controller.checkDaemonConnection()
    expect(offlineUrl).toBeNull()
    expect(controller.getState()).toEqual({
      connected: false,
      daemonUrl: null,
      permissionMissing: false,
      authFailed: false,
    })
    expect(mock.iconCalls.at(-1)?.path).toEqual(getIconPaths("disconnected"))

    daemonUp = true
    const onlineUrl = await controller.checkDaemonConnection()
    expect(onlineUrl).toBe("http://127.0.0.1:23742")
    expect(controller.getState()).toEqual({
      connected: true,
      daemonUrl: "http://127.0.0.1:23742",
      permissionMissing: false,
      authFailed: false,
    })
    expect(mock.iconCalls.at(-1)?.path).toEqual(getIconPaths("connected"))
  })

  it("detects missing site permission and requests it on toolbar click", async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === "http://127.0.0.1:23742/api/health") {
        return new Response(JSON.stringify({ status: "ok", service: "htdr" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error("ECONNREFUSED")
    })

    const mock = createMockWebExtApi({ hasPermission: false, requestPermissionResult: true })
    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      probeTimeoutMs: 50,
    })

    await controller.checkDaemonConnection()
    expect(controller.getState().permissionMissing).toBe(true)
    expect(mock.titleCalls.at(-1)?.title).toContain("permission")

    await controller.handleActionClick({ id: 12, url: "https://arxiv.org/html/2401.00001" })
    expect(mock.permissionRequests).toEqual([
      { origins: ["http://127.0.0.1/*", "http://localhost/*", "<all_urls>"] },
    ])
    expect(mock.executedScripts).toEqual([{ target: { tabId: 12 }, files: ["capture.js"] }])
  })

  it("does not recreate health alarm if it already exists", async () => {
    const mockFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("ECONNREFUSED")
    })
    const mock = createMockWebExtApi({ existingAlarm: { name: HEALTH_ALARM_NAME } })
    createBackgroundController({ api: mock.api, fetchFn: mockFetch, probeTimeoutMs: 20 })
    await Promise.resolve()
    expect(mock.createdAlarms).toHaveLength(0)
  })

  it("rejects unauthorized HTTP proxy requests from tabs not actively saving", () => {
    const mockFetch = vi.fn<typeof fetch>(async () => new Response("ok"))
    const mock = createMockWebExtApi()
    createBackgroundController({ api: mock.api, fetchFn: mockFetch, probeTimeoutMs: 20 })

    const listener = mock.getMessageListener()
    expect(listener).toBeDefined()
    const sendResponse = vi.fn()
    const keepOpen = listener?.(
      { type: "htdr:http-request", method: "GET", url: "http://127.0.0.1:23742/api/health" },
      { id: "test-ext-id", tab: { id: 99 } },
      sendResponse,
    )

    expect(keepOpen).toBe(false)
    expect(sendResponse).toHaveBeenCalledWith({
      ok: false,
      error: "Unauthorized HTTP proxy request",
    })
  })

  it("does not inject capture script when daemon is disconnected", async () => {
    const mockFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("ECONNREFUSED")
    })
    const mock = createMockWebExtApi()
    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      probeTimeoutMs: 50,
      statusResetDelayMs: 50,
    })

    await controller.handleActionClick({ id: 7, url: "https://arxiv.org/html/2401.00001" })

    expect(mock.executedScripts).toHaveLength(0)
    expect(mock.badgeCalls.every((b) => b.text === "")).toBe(true)
    expect(
      mock.iconCalls.some((i) => i.tabId === 7 && i.path["16"] === "/icons/disconnected-16.png"),
    ).toBe(true)
  })

  it("injects capture.js and triggers capture when connected", async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === "http://127.0.0.1:23742/api/health") {
        return new Response(JSON.stringify({ status: "ok", service: "htdr" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error("ECONNREFUSED")
    })

    const mock = createMockWebExtApi()
    const sentMessages: Array<{ tabId: number; msg: unknown }> = []
    mock.setTabMessageHandler(async (tabId, msg) => {
      sentMessages.push({ tabId, msg })
      return { ok: true, readerUrl: "http://127.0.0.1:23742/read/doc123/" }
    })

    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      probeTimeoutMs: 50,
    })

    await controller.handleActionClick({ id: 42, url: "https://nature.com/articles/test" })

    expect(mock.executedScripts).toEqual([{ target: { tabId: 42 }, files: ["capture.js"] }])
    expect(sentMessages).toEqual([
      {
        tabId: 42,
        msg: { type: "htdr:start-capture", daemonUrl: "http://127.0.0.1:23742" },
      },
    ])
    expect(mock.badgeCalls.at(-1)).toEqual({ tabId: 42, text: "" })
  })

  it("registers Library and Settings action context menu items and opens daemon pages", async () => {
    let daemonUp = true
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (daemonUp && url === "http://127.0.0.1:23742/api/health") {
        return new Response(JSON.stringify({ status: "ok", service: "htdr" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error("ECONNREFUSED")
    })

    const mock = createMockWebExtApi()
    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      probeTimeoutMs: 50,
    })

    mock.getInstalledListener()?.()
    await Promise.resolve()
    expect(mock.getRemovedAllMenusCount()).toBe(1)
    expect(mock.createdMenus).toEqual([
      { id: MENU_ID_LIBRARY, title: "Library", contexts: ["action"] },
      { id: MENU_ID_SETTINGS, title: "Settings", contexts: ["action"] },
      { id: MENU_ID_CONNECTION, title: "Disconnected — Connection...", contexts: ["action"] },
      { id: MENU_ID_SAVE_PAGE, title: "Save to htdr", contexts: ["page"] },
    ])

    await controller.handleContextMenuClick(MENU_ID_SAVE_PAGE, {
      id: 17,
      url: "https://arxiv.org/html/2401.00001",
    })
    expect(mock.executedScripts).toEqual([{ target: { tabId: 17 }, files: ["capture.js"] }])

    await controller.handleContextMenuClick(MENU_ID_CONNECTION, { id: 5 })
    expect(mock.getOpenOptionsCalls()).toBe(1)

    await controller.handleContextMenuClick(MENU_ID_LIBRARY, { id: 5 })
    expect(mock.updatedMenus.at(-1)).toEqual({
      id: MENU_ID_CONNECTION,
      title: "Connected: 127.0.0.1:23742",
    })
    await controller.handleContextMenuClick(MENU_ID_SETTINGS, { id: 5 })
    expect(mock.createdTabs).toEqual([
      { url: "http://127.0.0.1:23742/" },
      { url: "http://127.0.0.1:23742/settings" },
    ])

    daemonUp = false
    await controller.handleContextMenuClick(MENU_ID_LIBRARY, { id: 5 })
    expect(mock.createdTabs).toHaveLength(2)
    expect(
      mock.iconCalls.some((i) => i.tabId === 5 && i.path["16"] === "/icons/disconnected-16.png"),
    ).toBe(true)
  })

  it("propagates later global status changes to tabs that previously had an error reset", async () => {
    vi.useFakeTimers()
    try {
      let daemonUp = true
      const mockFetch = vi.fn<typeof fetch>(async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (daemonUp && url === "http://127.0.0.1:23742/api/health") {
          return new Response(JSON.stringify({ status: "ok", service: "htdr" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        }
        throw new Error("ECONNREFUSED")
      })

      const mock = createMockWebExtApi()
      mock.setTabMessageHandler(async () => ({ ok: false, error: "Already an htdr reader page" }))

      const controller = createBackgroundController({
        api: mock.api,
        fetchFn: mockFetch,
        probeTimeoutMs: 50,
        statusResetDelayMs: 100,
      })

      await controller.handleActionClick({ id: 9, url: "https://example.com/article" })
      expect(mock.iconCalls.at(-1)).toEqual({ tabId: 9, path: getIconPaths("error") })

      await vi.advanceTimersByTimeAsync(150)
      expect(mock.iconCalls.at(-1)).toEqual({ tabId: 9, path: getIconPaths("connected") })

      // Now daemon stops: tab 9 should receive the updated orange disconnected icon.
      daemonUp = false
      await controller.checkDaemonConnection()
      expect(
        mock.iconCalls.some((c) => c.tabId === 9 && c.path["16"] === "/icons/disconnected-16.png"),
      ).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("MV3 extension capture listener & toast", () => {
  it("detects already-archived htdr reader pages", () => {
    const win = new Window()
    const doc = win.document as unknown as Document
    expect(isAlreadyArchivedReaderPage(doc)).toBe(false)

    const meta = doc.createElement("meta")
    meta.setAttribute("name", "htdr-doc-id")
    meta.setAttribute("content", "abc123")
    doc.head.appendChild(meta)
    expect(isAlreadyArchivedReaderPage(doc)).toBe(true)
  })

  it("handles start-capture success, already-archived rejection, and errors via registerCaptureListener", async () => {
    const win = new Window()
    const doc = win.document as unknown as Document
    doc.body.innerHTML = "<article><h1>Paper</h1></article>"

    const mock = createMockWebExtApi()
    const captureFn = vi.fn<typeof captureAndIngest>(async (opts) => {
      opts?.onProgress?.("Fetching assets (1/2)...", 45)
      return {
        success: true as const,
        docId: "doc1",
        readerUrl: "http://127.0.0.1:23742/read/doc1/",
      }
    })

    registerCaptureListener(mock.api, doc, { captureFn })
    const listener = mock.getMessageListener()
    expect(listener).toBeDefined()

    const successResp = await new Promise<StartCaptureResponse>((resolve) => {
      const keepOpen = listener?.(
        { type: "htdr:start-capture", daemonUrl: "http://127.0.0.1:23742" },
        {},
        (resp) => resolve(resp as StartCaptureResponse),
      )
      expect(keepOpen).toBe(true)
    })

    expect(successResp).toEqual({
      ok: true,
      readerUrl: "http://127.0.0.1:23742/read/doc1/",
    })
    expect(doc.getElementById(CAPTURE_TOAST_ID)).not.toBeNull()

    // Already-archived page should return an error without calling captureFn again
    const marker = doc.createElement("div")
    marker.setAttribute("data-htdr-injected", "true")
    doc.body.appendChild(marker)

    const archivedResp = await new Promise<StartCaptureResponse>((resolve) => {
      listener?.({ type: "htdr:start-capture", daemonUrl: "http://127.0.0.1:23742" }, {}, (resp) =>
        resolve(resp as StartCaptureResponse),
      )
    })
    expect(archivedResp).toEqual({ ok: false, error: "Already an htdr reader page" })
    expect(captureFn).toHaveBeenCalledTimes(1)
  })

  it("mounts toast with data-htdr-connector-ui, excludes it from cloned archives, and cleans up", () => {
    const win = new Window()
    const doc = win.document as unknown as Document
    doc.body.innerHTML = "<article><h1>Paper Title</h1><p>Content</p></article>"

    const toast = mountCaptureToast(doc, "Saving to htdr...")
    const host = doc.getElementById(CAPTURE_TOAST_ID)
    expect(host).not.toBeNull()
    expect(host?.getAttribute("data-htdr-connector-ui")).toBe("true")

    toast.update("Fetching assets (2/5)...", 42)

    const { html } = cloneAndPrepareDom(doc, { hostname: "example.com" })
    expect(html).not.toContain(CAPTURE_TOAST_ID)
    expect(html).not.toContain("data-htdr-connector-ui")
    expect(html).toContain("Paper Title")

    toast.remove()
    expect(doc.getElementById(CAPTURE_TOAST_ID)).toBeNull()
  })
})

describe("MV3 extension build script (manifests & tray-style icons)", () => {
  it("generates distinct MV3 manifests for Chrome and Firefox", () => {
    const chrome = buildManifest("chrome")
    const firefox = buildManifest("firefox")

    expect(chrome.manifest_version).toBe(3)
    expect(chrome.name).toBe("htdr connector")
    expect(chrome.homepage_url).toBe("https://github.com/Mind-Ext/htdr")
    expect(chrome.permissions).toContain("contextMenus")
    expect(chrome.permissions).toContain("storage")
    expect(chrome.options_ui).toEqual({ page: "options.html", open_in_tab: false })
    expect(chrome.commands).toEqual({
      _execute_action: { description: "Save to htdr" },
    })
    expect(chrome.background).toEqual({ service_worker: "background.js" })
    expect(chrome.browser_specific_settings).toBeUndefined()
    expect(chrome.host_permissions).toEqual([
      "http://127.0.0.1/*",
      "http://localhost/*",
      "<all_urls>",
    ])
    expect((chrome.action as { default_icon: Record<string, string> }).default_icon["16"]).toBe(
      "icons/disconnected-16.png",
    )

    expect(firefox.manifest_version).toBe(3)
    expect(firefox.name).toBe("htdr connector")
    expect((firefox.action as { default_area?: string }).default_area).toBe("navbar")
    expect(firefox.background).toEqual({ scripts: ["background.js"] })
    expect(firefox.browser_specific_settings).toEqual({
      gecko: {
        id: "connector@htdr.app",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
      gecko_android: {
        strict_min_version: "142.0",
      },
    })
  })

  it("ships valid pre-rendered PNG icons at all required sizes", async () => {
    const iconsDir = join(process.cwd(), "assets", "icons", "extension")
    for (const variant of EXTENSION_ICON_VARIANTS) {
      for (const size of EXTENSION_ICON_SIZES) {
        const png = await readFile(join(iconsDir, `${variant}-${size}.png`))
        // PNG signature + IHDR width/height
        expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
        expect(png.readUInt32BE(16)).toBe(size)
        expect(png.readUInt32BE(20)).toBe(size)
      }
    }
  })

  it("encodes valid ZIP archives containing manifest and binary icon entries", async () => {
    const icon = await readFile(
      join(process.cwd(), "assets", "icons", "extension", "connected-16.png"),
    )
    const zip = encodeZip([
      { name: "manifest.json", data: Buffer.from('{"manifest_version":3}\n', "utf8") },
      { name: "icons/connected-16.png", data: icon },
    ])
    // Local file header magic PK\x03\x04 and End-of-Central-Directory magic PK\x05\x06
    expect(zip.readUInt32LE(0)).toBe(0x04034b50)
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50)
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2)
  })
})

describe("MV3 extension remote server config, scoped auth, and options page", () => {
  it("normalizes and validates server URLs and origin matching", () => {
    expect(normalizeServerUrl("")).toEqual({ ok: true, url: "" })
    expect(normalizeServerUrl("  https://htdr.example.com/  ")).toEqual({
      ok: true,
      url: "https://htdr.example.com",
    })
    expect(normalizeServerUrl("https://nas.tailnet.ts.net/htdr///")).toEqual({
      ok: true,
      url: "https://nas.tailnet.ts.net/htdr",
    })
    expect(normalizeServerUrl("ftp://example.com").ok).toBe(false)
    expect(normalizeServerUrl("https://user:pass@example.com").ok).toBe(false)
    expect(normalizeServerUrl("https://example.com/?foo=1").ok).toBe(false)
    expect(normalizeServerUrl("not a url").ok).toBe(false)

    expect(
      isRequestToServer("https://htdr.example.com/api/ingest", "https://htdr.example.com"),
    ).toBe(true)
    expect(
      isRequestToServer(
        "https://nas.tailnet.ts.net/htdr/api/ingest",
        "https://nas.tailnet.ts.net/htdr",
      ),
    ).toBe(true)
    expect(
      isRequestToServer("https://nas.tailnet.ts.net/other/api", "https://nas.tailnet.ts.net/htdr"),
    ).toBe(false)
    expect(
      isRequestToServer("https://cdn.publisher.com/fig1.png", "https://htdr.example.com"),
    ).toBe(false)

    expect(getRequiredOriginPattern("")).toBe("http://127.0.0.1/*")
    expect(getRequiredOriginPattern("https://htdr.example.com/htdr")).toBe(
      "https://htdr.example.com/*",
    )
    expect(getRequiredOriginPattern("http://nas.local:23742/htdr")).toBe("http://nas.local/*")
  })

  it("saves and loads extension config via storage.local", async () => {
    const mock = createMockWebExtApi()
    expect(await loadExtensionConfig(mock.api)).toEqual({ serverUrl: "", authToken: "" })

    const saved = await saveExtensionConfig(mock.api, {
      serverUrl: "https://htdr.example.com/",
      authToken: "  secret-token  ",
    })
    expect(saved).toEqual({ serverUrl: "https://htdr.example.com", authToken: "secret-token" })
    expect(await loadExtensionConfig(mock.api)).toEqual(saved)
  })

  it("attaches Authorization Bearer token ONLY to configured server origin and never to third-party origins", async () => {
    const seenHeaders: Array<{ url: string; auth: string | null }> = []
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      const hdrs = new Headers(init?.headers)
      seenHeaders.push({ url, auth: hdrs.get("authorization") })
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })

    const serverAuth = {
      serverBaseUrl: "https://htdr.example.com/app",
      authToken: "my-secret-token",
    }

    await executeProxiedHttpRequest(
      {
        type: "htdr:http-request",
        method: "POST",
        url: "https://htdr.example.com/app/api/ingest",
        responseType: "json",
      },
      mockFetch,
      serverAuth,
    )
    await executeProxiedHttpRequest(
      {
        type: "htdr:http-request",
        method: "GET",
        url: "https://htdr.example.com/app/img.png",
        responseType: "text",
      },
      mockFetch,
      serverAuth,
    )
    await executeProxiedHttpRequest(
      {
        type: "htdr:http-request",
        method: "GET",
        url: "https://arxiv.org/html/2401.00001/fig1.png",
        responseType: "text",
      },
      mockFetch,
      serverAuth,
    )

    // Also verify chunked port path attaches Bearer token to connector API endpoints
    const { clientPort, serverPort } = createMockPortPair(CHUNKED_HTTP_PORT_NAME)
    handleChunkedHttpPort(serverPort, mockFetch, serverAuth)
    await new Promise<void>((resolve) => {
      clientPort.onMessage.addListener(() => resolve())
      clientPort.postMessage({
        type: "start",
        method: "POST",
        url: "https://htdr.example.com/app/api/preflight",
        responseType: "json",
      })
      clientPort.postMessage({ type: "end" })
    })

    expect(seenHeaders).toEqual([
      { url: "https://htdr.example.com/app/api/ingest", auth: "Bearer my-secret-token" },
      { url: "https://htdr.example.com/app/img.png", auth: null },
      { url: "https://arxiv.org/html/2401.00001/fig1.png", auth: null },
      { url: "https://htdr.example.com/app/api/preflight", auth: "Bearer my-secret-token" },
    ])
  })

  it("probes remote HTTPS server URLs and distinguishes 401 unauthorized from offline", async () => {
    const okFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      expect(url).toBe("https://htdr.example.com/sub/api/health")
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer tok123")
      return new Response(JSON.stringify({ status: "ok", service: "htdr", version: "1.2.3" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    const okRes = await probeServerUrl("https://htdr.example.com/sub/", {
      fetchFn: okFetch,
      headers: { Authorization: "Bearer tok123" },
    })
    expect(okRes).toEqual({
      ok: true,
      daemon: {
        url: "https://htdr.example.com/sub",
        host: "htdr.example.com",
        port: 443,
        archiveDir: undefined,
        version: "1.2.3",
      },
    })

    const unauthFetch = vi.fn<typeof fetch>(
      async () => new Response("Unauthorized", { status: 401 }),
    )
    const unauthRes = await probeServerUrl("https://htdr.example.com", { fetchFn: unauthFetch })
    expect(unauthRes.ok).toBe(false)
    if (!unauthRes.ok) {
      expect(unauthRes.unauthorized).toBe(true)
      expect(unauthRes.status).toBe(401)
    }

    // Redirect to an HTML login page (e.g. Cloudflare Access / Authelia) should report unauthorized
    const redirectFetch = vi.fn<typeof fetch>(async () => {
      const resp = new Response("<html><body>Sign in</body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      })
      Object.defineProperty(resp, "redirected", { value: true })
      return resp
    })
    const redirectRes = await probeServerUrl("https://htdr.example.com", { fetchFn: redirectFetch })
    expect(redirectRes.ok).toBe(false)
    if (!redirectRes.ok) {
      expect(redirectRes.unauthorized).toBe(true)
    }
  })

  it("connects background controller to configured remote server with Bearer token and flags 401 auth failures", async () => {
    let validToken = "good-token"
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === "https://my-nas.ts.net/api/health") {
        const auth = new Headers(init?.headers).get("authorization")
        if (auth !== `Bearer ${validToken}`) {
          return new Response("Unauthorized", { status: 401 })
        }
        return new Response(JSON.stringify({ status: "ok", service: "htdr", version: "0.2.0" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error("unexpected url: " + url)
    })

    const mock = createMockWebExtApi({
      initialStorage: {
        [EXTENSION_CONFIG_STORAGE_KEY]: {
          serverUrl: "https://my-nas.ts.net",
          authToken: "good-token",
        },
      },
    })

    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      remoteProbeTimeoutMs: 100,
    })

    const connectedUrl = await controller.checkDaemonConnection()
    expect(connectedUrl).toBe("https://my-nas.ts.net")
    expect(controller.getState()).toEqual({
      connected: true,
      daemonUrl: "https://my-nas.ts.net",
      permissionMissing: false,
      authFailed: false,
    })
    expect(mock.iconCalls.at(-1)?.path).toEqual(getIconPaths("connected"))
    expect(mock.updatedMenus.at(-1)).toEqual({
      id: MENU_ID_CONNECTION,
      title: "Connected: my-nas.ts.net",
    })

    // Rotate server token so extension receives 401
    validToken = "rotated-token"
    const failedUrl = await controller.checkDaemonConnection()
    expect(failedUrl).toBeNull()
    expect(controller.getState()).toEqual({
      connected: false,
      daemonUrl: null,
      permissionMissing: false,
      authFailed: true,
    })
    expect(mock.iconCalls.at(-1)?.path).toEqual(getIconPaths("error"))
    expect(mock.updatedMenus.at(-1)).toEqual({
      id: MENU_ID_CONNECTION,
      title: "Auth failed — Connection...",
    })

    // Verify htdr:test-connection is rejected from web tabs but allowed from tab-hosted extension pages
    const msgListener = mock.getMessageListener()
    const tabReject = vi.fn()
    msgListener?.(
      {
        type: "htdr:test-connection",
        serverUrl: "https://my-nas.ts.net",
        authToken: "rotated-token",
      },
      { id: "test-ext-id", tab: { id: 1 }, url: "https://evil.example.com/paper" },
      tabReject,
    )
    expect(tabReject).toHaveBeenCalledWith({
      ok: false,
      error: "Unauthorized connection test request",
    })

    const extResp = await new Promise<unknown>((resolve) => {
      msgListener?.(
        {
          type: "htdr:test-connection",
          serverUrl: "https://my-nas.ts.net",
          authToken: "rotated-token",
        },
        {
          id: "test-ext-id",
          tab: { id: 2 },
          url: "chrome-extension://test-ext-id/options.html",
        },
        resolve,
      )
    })
    expect(extResp).toEqual({
      ok: true,
      daemonUrl: "https://my-nas.ts.net",
      version: "0.2.0",
    })
  })

  it("ignores stale in-flight health checks when config changes mid-probe", async () => {
    let resolveSlowOldProbe: ((res: Response) => void) | undefined
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === "https://old.example.com/api/health") {
        return await new Promise<Response>((resolve) => {
          resolveSlowOldProbe = resolve
        })
      }
      if (url === "https://new.example.com/api/health") {
        return new Response(JSON.stringify({ status: "ok", service: "htdr", version: "2.0.0" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error("unexpected url: " + url)
    })

    const mock = createMockWebExtApi({
      initialStorage: {
        [EXTENSION_CONFIG_STORAGE_KEY]: {
          serverUrl: "https://old.example.com",
          authToken: "",
        },
      },
    })

    const controller = createBackgroundController({
      api: mock.api,
      fetchFn: mockFetch,
      remoteProbeTimeoutMs: 5000,
    })

    // Wait for the slow old probe to start
    await vi.waitFor(() => {
      expect(resolveSlowOldProbe).toBeDefined()
    })

    // Save a new server URL while the old probe is still in flight
    await saveExtensionConfig(mock.api, {
      serverUrl: "https://new.example.com",
      authToken: "",
    })

    const newUrl = await controller.checkDaemonConnection()
    expect(newUrl).toBe("https://new.example.com")
    expect(controller.getState().daemonUrl).toBe("https://new.example.com")

    // Now resolve the stale old probe — it must NOT overwrite the newer state
    resolveSlowOldProbe?.(
      new Response(JSON.stringify({ status: "ok", service: "htdr", version: "1.0.0" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.getState().daemonUrl).toBe("https://new.example.com")
  })

  it("loads, tests, saves, toggles token visibility, and resets in the options page UI", async () => {
    const optionsHtml = await readFile(
      join(process.cwd(), "src", "connector", "extension", "options.html"),
      "utf8",
    )
    const win = new Window()
    const doc = win.document as unknown as Document
    doc.documentElement.innerHTML = optionsHtml

    const mock = createMockWebExtApi({
      initialStorage: {
        [EXTENSION_CONFIG_STORAGE_KEY]: {
          serverUrl: "https://htdr.example.com",
          authToken: "tok-initial",
        },
      },
    })
    mock.api.runtime.sendMessage = vi.fn(async (msg: unknown) => {
      const m = msg as { type?: string; serverUrl?: string }
      if (m.type === "htdr:test-connection") {
        return { ok: true, daemonUrl: m.serverUrl || "http://127.0.0.1:23742", version: "0.9.0" }
      }
      if (m.type === "htdr:config-updated") {
        return {
          ok: true,
          connected: true,
          daemonUrl: "http://127.0.0.1:23743",
          authFailed: false,
        }
      }
      if (m.type === "htdr:get-status") {
        return {
          connected: true,
          daemonUrl: "http://127.0.0.1:23743",
          authFailed: false,
        }
      }
      return {}
    }) as WebExtApi["runtime"]["sendMessage"]

    const ctrl = initOptionsPage(mock.api, doc)
    await ctrl.load()

    const urlInput = doc.getElementById("server-url") as HTMLInputElement
    const tokenInput = doc.getElementById("auth-token") as HTMLInputElement
    const toggleBtn = doc.getElementById("toggle-token") as HTMLButtonElement
    const statusEl = doc.getElementById("status") as HTMLElement

    expect(urlInput.value).toBe("https://htdr.example.com")
    expect(tokenInput.value).toBe("tok-initial")
    expect(tokenInput.type).toBe("password")

    toggleBtn.click()
    expect(tokenInput.type).toBe("text")
    expect(toggleBtn.textContent).toBe("Hide")

    // Invalid URL should show error and not save
    urlInput.value = "ftp://bad.example.com"
    expect(await ctrl.save()).toBe(false)
    expect(statusEl.textContent).toContain("http:// or https://")

    // Valid remote URL + test + save
    urlInput.value = "https://new.example.com/"
    tokenInput.value = "new-secret"
    const testResult = await ctrl.test()
    expect(testResult.ok).toBe(true)
    expect(statusEl.textContent).toContain("Connected to https://new.example.com (v0.9.0)")

    expect(await ctrl.save()).toBe(true)
    expect(await loadExtensionConfig(mock.api)).toEqual({
      serverUrl: "https://new.example.com",
      authToken: "new-secret",
    })

    // Reset back to local auto-discovery and verify dynamic placeholder shows detected daemon
    await ctrl.reset()
    expect(urlInput.value).toBe("")
    expect(tokenInput.value).toBe("")
    expect(urlInput.placeholder).toBe("http://127.0.0.1:23743 (auto-detected)")
    expect(await loadExtensionConfig(mock.api)).toEqual({ serverUrl: "", authToken: "" })
  })
})
