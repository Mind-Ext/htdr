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
  MENU_ID_LIBRARY,
  MENU_ID_SETTINGS,
} from "../../src/connector/extension/background.ts"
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
}) {
  const iconCalls: Array<{ path: Record<string, string>; tabId?: number }> = []
  const titleCalls: Array<{ title: string; tabId?: number }> = []
  const badgeCalls: Array<{ text: string; tabId?: number }> = []
  const badgeColorCalls: Array<{ color: string; tabId?: number }> = []
  const executedScripts: Array<{ target: { tabId: number }; files: string[] }> = []
  const createdAlarms: Array<{ name: string; periodInMinutes: number }> = []
  const createdTabs: Array<{ url: string }> = []
  const createdMenus: Array<{ id: string; title: string; contexts: string[] }> = []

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
    permissionRequests,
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
    })
    expect(mock.iconCalls.at(-1)?.path).toEqual(getIconPaths("disconnected"))

    daemonUp = true
    const onlineUrl = await controller.checkDaemonConnection()
    expect(onlineUrl).toBe("http://127.0.0.1:23742")
    expect(controller.getState()).toEqual({
      connected: true,
      daemonUrl: "http://127.0.0.1:23742",
      permissionMissing: false,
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
    expect(mock.createdMenus).toEqual([
      { id: MENU_ID_LIBRARY, title: "Library", contexts: ["action"] },
      { id: MENU_ID_SETTINGS, title: "Settings", contexts: ["action"] },
    ])

    await controller.handleContextMenuClick(MENU_ID_LIBRARY, { id: 5 })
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
    expect(chrome.permissions).toContain("contextMenus")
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
        strict_min_version: "127.0",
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
