/**
 * Message protocol and GM_xmlhttpRequest-compatible transport bridge
 * between the injected capture script and the MV3 background worker.
 */

import type {
  GMXmlHttpRequestFunction,
  GMXmlHttpRequestOptions,
  GMXmlHttpRequestResponse,
} from "../types.ts"
import { buildAuthHeaders, isRequestToServer } from "./config.ts"
import type { WebExtPort } from "./webext.ts"

export const CHUNKED_HTTP_PORT_NAME = "htdr:http-chunked"
/** Threshold above which request bodies are streamed in chunks over a runtime Port (stays well under Chrome's 64 MiB message limit). */
export const DEFAULT_CHUNK_THRESHOLD_CHARS = 8 * 1024 * 1024
export const DEFAULT_CHUNK_SIZE_CHARS = 4 * 1024 * 1024

export type SerializedFormEntry =
  | { name: string; kind: "string"; value: string }
  | { name: string; kind: "blob"; filename?: string; contentType: string; base64: string }

export type SerializedRequestBody =
  | { kind: "text"; text: string }
  | { kind: "blob"; contentType: string; base64: string }
  | { kind: "formdata"; entries: SerializedFormEntry[] }

export interface HttpProxyRequestMessage {
  type: "htdr:http-request"
  method: "GET" | "POST" | "HEAD"
  url: string
  headers?: Record<string, string>
  body?: SerializedRequestBody
  responseType?: "text" | "arraybuffer" | "blob" | "json"
  timeoutMs?: number
}

export interface HttpProxyResponseMessage {
  ok: boolean
  timedOut?: boolean
  error?: string
  status?: number
  statusText?: string
  responseHeaders?: string
  bodyKind?: "text" | "json" | "base64"
  body?: unknown
}

export type ChunkedHttpPortMessage =
  | {
      type: "start"
      method: "GET" | "POST" | "HEAD"
      url: string
      headers?: Record<string, string>
      responseType?: "text" | "arraybuffer" | "blob" | "json"
      timeoutMs?: number
    }
  | { type: "chunk"; data: string }
  | { type: "end" }

export interface CaptureProgressMessage {
  type: "htdr:capture-progress"
  status: string
  percent?: number
}

export interface StartCaptureMessage {
  type: "htdr:start-capture"
  daemonUrl: string
}

export interface StartCaptureResponse {
  ok: boolean
  readerUrl?: string
  error?: string
}

export interface TestConnectionMessage {
  type: "htdr:test-connection"
  serverUrl: string
  authToken: string
}

export interface TestConnectionResponse {
  ok: boolean
  daemonUrl?: string
  version?: string
  unauthorized?: boolean
  error?: string
}

export interface ConfigUpdatedMessage {
  type: "htdr:config-updated"
}

export interface GetStatusMessage {
  type: "htdr:get-status"
}

export interface GetStatusResponse {
  connected: boolean
  daemonUrl: string | null
  authFailed: boolean
}

export type ExtensionMessage =
  | HttpProxyRequestMessage
  | CaptureProgressMessage
  | StartCaptureMessage
  | TestConnectionMessage
  | ConfigUpdatedMessage
  | GetStatusMessage

export interface ServerAuthContext {
  serverBaseUrl?: string
  authToken?: string
}

export function isLocalLoopbackUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase()
    return (
      hostname === "127.0.0.1" ||
      hostname === "localhost" ||
      hostname === "[::1]" ||
      hostname === "::1" ||
      hostname.endsWith(".localhost")
    )
  } catch {
    return false
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : ""
        const commaIdx = result.indexOf(",")
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : "")
      }
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read Blob"))
      reader.readAsDataURL(blob)
    })
  }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  return uint8ArrayToBase64(bytes)
}

export async function serializeRequestBody(
  data: string | FormData | Blob | undefined,
): Promise<SerializedRequestBody | undefined> {
  if (data === undefined) return undefined
  if (typeof data === "string") {
    return { kind: "text", text: data }
  }
  if (data instanceof FormData) {
    // Use FormData.prototype.forEach instead of data.entries() because Firefox content script
    // Xray wrappers do not expose Symbol.iterator on FormData iterators.
    const rawEntries: Array<[string, FormDataEntryValue]> = []
    data.forEach((value, name) => {
      rawEntries.push([name, value])
    })
    const entries: SerializedFormEntry[] = []
    for (const [name, value] of rawEntries) {
      if (typeof value === "string") {
        entries.push({ name, kind: "string", value })
      } else {
        entries.push({
          name,
          kind: "blob",
          filename: "name" in value && typeof value.name === "string" ? value.name : undefined,
          contentType: value.type || "application/octet-stream",
          base64: await blobToBase64(value),
        })
      }
    }
    return { kind: "formdata", entries }
  }
  return {
    kind: "blob",
    contentType: data.type || "application/octet-stream",
    base64: await blobToBase64(data),
  }
}

export function deserializeRequestBody(
  body: SerializedRequestBody | undefined,
): BodyInit | undefined {
  if (!body) return undefined
  if (body.kind === "text") return body.text
  if (body.kind === "blob") {
    const bytes = base64ToUint8Array(body.base64)
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    return new Blob([buffer], { type: body.contentType })
  }
  const formData = new FormData()
  for (const entry of body.entries) {
    if (entry.kind === "string") {
      formData.append(entry.name, entry.value)
    } else {
      const bytes = base64ToUint8Array(entry.base64)
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer
      const blob = new Blob([buffer], { type: entry.contentType })
      if (entry.filename) {
        formData.append(entry.name, blob, entry.filename)
      } else {
        formData.append(entry.name, blob)
      }
    }
  }
  return formData
}

/**
 * Estimates serialized body size without duplicating the full JSON string when small.
 */
function estimateSerializedBodyChars(body: SerializedRequestBody | undefined): number {
  if (!body) return 0
  if (body.kind === "text") return body.text.length
  if (body.kind === "blob") return body.base64.length
  let total = 0
  for (const entry of body.entries) {
    total +=
      entry.name.length + (entry.kind === "string" ? entry.value.length : entry.base64.length)
  }
  return total
}

/**
 * Executes a proxied HTTP request inside the extension background worker using fetch.
 */
export async function executeProxiedHttpRequest(
  req: HttpProxyRequestMessage,
  fetchFn: typeof fetch = globalThis.fetch.bind(globalThis),
  serverAuth?: ServerAuthContext,
): Promise<HttpProxyResponseMessage> {
  try {
    const body =
      req.method === "GET" || req.method === "HEAD" ? undefined : deserializeRequestBody(req.body)
    const headers: Record<string, string> = { ...(req.headers ?? {}) }
    if (
      serverAuth?.authToken &&
      serverAuth.serverBaseUrl &&
      isRequestToServer(req.url, serverAuth.serverBaseUrl) &&
      !Object.keys(headers).some((k) => k.toLowerCase() === "authorization")
    ) {
      Object.assign(headers, buildAuthHeaders(serverAuth.authToken))
    }
    if (req.body?.kind === "formdata") {
      // Let fetch generate the multipart boundary header.
      delete headers["Content-Type"]
      delete headers["content-type"]
    }

    const res = await fetchFn(req.url, {
      method: req.method,
      headers,
      body,
      credentials: isLocalLoopbackUrl(req.url) ? "omit" : "include",
      ...(req.timeoutMs !== undefined ? { signal: AbortSignal.timeout(req.timeoutMs) } : {}),
    })

    const headerLines: string[] = []
    res.headers.forEach((value, key) => {
      headerLines.push(`${key}: ${value}`)
    })
    const responseHeaders = headerLines.join("\r\n")

    if (req.responseType === "arraybuffer" || req.responseType === "blob") {
      const bytes = new Uint8Array(await res.arrayBuffer())
      return {
        ok: true,
        status: res.status,
        statusText: res.statusText,
        responseHeaders,
        bodyKind: "base64",
        body: uint8ArrayToBase64(bytes),
      }
    }

    const text = await res.text()
    if (req.responseType === "json") {
      try {
        return {
          ok: true,
          status: res.status,
          statusText: res.statusText,
          responseHeaders,
          bodyKind: "json",
          body: JSON.parse(text) as unknown,
        }
      } catch {
        return {
          ok: true,
          status: res.status,
          statusText: res.statusText,
          responseHeaders,
          bodyKind: "text",
          body: text,
        }
      }
    }

    return {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      responseHeaders,
      bodyKind: "text",
      body: text,
    }
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    return {
      ok: false,
      timedOut: isTimeout,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Streams a large HTTP request body to the background worker over a WebExtension Port
 * in fixed-size chunks to avoid Chrome's 64 MiB single-message limit.
 */
export function sendChunkedHttpRequest(
  connect: (info: { name: string }) => WebExtPort,
  req: HttpProxyRequestMessage,
  chunkSizeChars = DEFAULT_CHUNK_SIZE_CHARS,
): Promise<HttpProxyResponseMessage> {
  return new Promise<HttpProxyResponseMessage>((resolve) => {
    let settled = false
    const finish = (response: HttpProxyResponseMessage) => {
      if (settled) return
      settled = true
      try {
        port.disconnect()
      } catch {
        // Ignore already-closed port.
      }
      resolve(response)
    }

    const port = connect({ name: CHUNKED_HTTP_PORT_NAME })
    port.onMessage.addListener((msg) => {
      finish(msg as HttpProxyResponseMessage)
    })
    port.onDisconnect.addListener(() => {
      finish({ ok: false, error: "Chunked HTTP port disconnected before response" })
    })

    const startMsg: ChunkedHttpPortMessage = {
      type: "start",
      method: req.method,
      url: req.url,
      headers: req.headers,
      responseType: req.responseType,
      timeoutMs: req.timeoutMs,
    }
    port.postMessage(startMsg)

    if (req.body !== undefined) {
      const json = JSON.stringify(req.body)
      for (let offset = 0; offset < json.length; offset += chunkSizeChars) {
        const chunkMsg: ChunkedHttpPortMessage = {
          type: "chunk",
          data: json.slice(offset, offset + chunkSizeChars),
        }
        port.postMessage(chunkMsg)
      }
    }

    const endMsg: ChunkedHttpPortMessage = { type: "end" }
    port.postMessage(endMsg)
  })
}

/**
 * Attaches a background-side handler for a chunked HTTP Port connection.
 */
export function handleChunkedHttpPort(
  port: WebExtPort,
  fetchFn: typeof fetch = globalThis.fetch.bind(globalThis),
  serverAuth?: ServerAuthContext,
): void {
  let meta:
    | {
        method: "GET" | "POST" | "HEAD"
        url: string
        headers?: Record<string, string>
        responseType?: "text" | "arraybuffer" | "blob" | "json"
        timeoutMs?: number
      }
    | undefined
  const chunks: string[] = []

  port.onMessage.addListener((raw) => {
    const msg = raw as Partial<ChunkedHttpPortMessage> | null
    if (!msg || typeof msg !== "object") return

    if (msg.type === "start" && msg.method && msg.url) {
      meta = {
        method: msg.method,
        url: msg.url,
        headers: msg.headers,
        responseType: msg.responseType,
        timeoutMs: msg.timeoutMs,
      }
      return
    }

    if (msg.type === "chunk" && typeof msg.data === "string") {
      chunks.push(msg.data)
      return
    }

    if (msg.type === "end") {
      if (!meta) {
        port.postMessage({ ok: false, error: "Missing chunked request header" })
        return
      }
      let body: SerializedRequestBody | undefined
      if (chunks.length > 0) {
        try {
          body = JSON.parse(chunks.join("")) as SerializedRequestBody
        } catch {
          port.postMessage({ ok: false, error: "Invalid chunked request payload" })
          return
        }
      }
      const req: HttpProxyRequestMessage = {
        type: "htdr:http-request",
        ...meta,
        body,
      }
      void executeProxiedHttpRequest(req, fetchFn, serverAuth).then((response) => {
        try {
          port.postMessage(response)
        } catch {
          // Port closed before response could be delivered.
        }
      })
    }
  })
}

export interface CreateExtensionGmXhrOptions {
  connect?: (info: { name: string }) => WebExtPort
  chunkThresholdChars?: number
  chunkSizeChars?: number
}

/**
 * Creates a GM_xmlhttpRequest-compatible transport backed by extension runtime messaging,
 * automatically streaming large payloads over a Port to stay within Chrome's 64 MiB limit.
 */
export function createExtensionGmXhr(
  sendMessage: (message: HttpProxyRequestMessage) => Promise<HttpProxyResponseMessage>,
  transportOptions?: CreateExtensionGmXhrOptions,
): GMXmlHttpRequestFunction {
  const chunkThreshold = transportOptions?.chunkThresholdChars ?? DEFAULT_CHUNK_THRESHOLD_CHARS
  const chunkSize = transportOptions?.chunkSizeChars ?? DEFAULT_CHUNK_SIZE_CHARS

  return (options: GMXmlHttpRequestOptions) => {
    void (async () => {
      try {
        const body = await serializeRequestBody(options.data)
        const requestMsg: HttpProxyRequestMessage = {
          type: "htdr:http-request",
          method: options.method,
          url: options.url,
          headers: options.headers,
          body,
          responseType: options.responseType,
          timeoutMs: options.timeout,
        }

        const useChunked =
          Boolean(transportOptions?.connect) && estimateSerializedBodyChars(body) >= chunkThreshold
        const response =
          useChunked && transportOptions?.connect
            ? await sendChunkedHttpRequest(transportOptions.connect, requestMsg, chunkSize)
            : await sendMessage(requestMsg)

        if (!response || !response.ok) {
          if (response?.timedOut) {
            options.ontimeout?.()
          } else {
            options.onerror?.(new Error(response?.error || "Background HTTP request failed"))
          }
          return
        }

        let parsedBody: unknown = response.body
        let responseText: string | undefined
        if (response.bodyKind === "base64" && typeof response.body === "string") {
          const bytes = base64ToUint8Array(response.body)
          const buffer = bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer
          parsedBody = options.responseType === "blob" ? new Blob([buffer]) : buffer
        } else if (response.bodyKind === "text" && typeof response.body === "string") {
          responseText = response.body
        } else if (response.bodyKind === "json") {
          responseText = JSON.stringify(response.body)
        }

        const gmResp: GMXmlHttpRequestResponse = {
          status: response.status ?? 0,
          statusText: response.statusText,
          responseHeaders: response.responseHeaders,
          response: parsedBody,
          responseText,
        }
        options.onload?.(gmResp)
      } catch (error) {
        options.onerror?.(error)
      }
    })()
  }
}
