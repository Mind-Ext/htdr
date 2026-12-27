/**
 * Shared networking constants and daemon discovery across daemon, reader, and browser connector.
 */

export const DEFAULT_PORT = 23742
export const PORT_SCAN_RANGE = 20
export const DEFAULT_HOST = "127.0.0.1"
export const DEFAULT_DAEMON_URL = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`

export interface GMXmlHttpRequestResponse {
  status: number
  statusText?: string
  responseHeaders?: string
  response: unknown
  responseText?: string
}

export interface GMXmlHttpRequestOptions {
  method: "GET" | "POST" | "HEAD"
  url: string
  headers?: Record<string, string>
  data?: string | FormData | Blob
  responseType?: "text" | "arraybuffer" | "blob" | "json"
  timeout?: number
  onload?: (response: GMXmlHttpRequestResponse) => void
  onerror?: (error: unknown) => void
  ontimeout?: () => void
}

export type GMXmlHttpRequestFunction = (options: GMXmlHttpRequestOptions) => void

export interface DiscoveredDaemon {
  url: string
  host: string
  port: number
  archiveDir?: string
  version?: string
}

export interface HealthResponsePayload {
  status?: string
  service?: string
  version?: string
  archiveDir?: string
}

export interface ProbeOptions {
  timeoutMs?: number
  fetchFn?: typeof fetch
  gmXhr?: GMXmlHttpRequestFunction
  headers?: Record<string, string>
  credentials?: RequestCredentials
}

export type ProbeServerResult =
  | { ok: true; daemon: DiscoveredDaemon }
  | { ok: false; unauthorized: boolean; status?: number; error?: string }

/**
 * Checks whether a given port falls inside the well-known daemon scan range.
 */
export function isDaemonPort(
  portStr: string | number,
  startPort = DEFAULT_PORT,
  scanRange = PORT_SCAN_RANGE,
): boolean {
  const p = typeof portStr === "number" ? portStr : Number.parseInt(portStr, 10)
  return !Number.isNaN(p) && p >= startPort && p < startPort + scanRange
}

/**
 * Formats a host into a valid URL host (maps 0.0.0.0 to 127.0.0.1, wraps IPv6 in brackets).
 */
export function formatHostForUrl(host: string): string {
  if (host === "0.0.0.0") return "127.0.0.1"
  if (host === "::") return "[::1]"
  if (host.includes(":") && !host.startsWith("[")) return `[${host}]`
  return host
}

/**
 * Validates and transforms a parsed health endpoint response into a DiscoveredDaemon descriptor.
 */
export function parseDaemonHealth(
  data: unknown,
  url: string,
  urlHost: string,
  port: number,
): DiscoveredDaemon | null {
  if (!data || typeof data !== "object") return null
  const payload = data as HealthResponsePayload
  const isHtdr =
    payload.service === "htdr" ||
    (payload.status === "ok" && typeof payload.archiveDir === "string")
  if (!isHtdr) return null

  return {
    url,
    host: urlHost,
    port,
    archiveDir: typeof payload.archiveDir === "string" ? payload.archiveDir : undefined,
    version: typeof payload.version === "string" ? payload.version : undefined,
  }
}

/**
 * Probes a specific candidate host:port for an active htdr daemon.
 * Accepts either GM_xmlhttpRequest (for browser userscript contexts) or fetch.
 */
export async function probeDaemon(
  host: string,
  port: number,
  options?: ProbeOptions,
): Promise<DiscoveredDaemon | null> {
  const urlHost = formatHostForUrl(host)
  const url = `http://${urlHost}:${port}`
  const timeoutMs = options?.timeoutMs ?? 300
  const gmXhr = options?.gmXhr

  if (typeof gmXhr === "function") {
    return new Promise<DiscoveredDaemon | null>((resolve) => {
      gmXhr({
        method: "GET",
        url: `${url}/api/health`,
        ...(options?.headers ? { headers: options.headers } : {}),
        timeout: timeoutMs,
        onload: (resp) => {
          if (resp.status >= 200 && resp.status < 300) {
            try {
              const data: unknown =
                typeof resp.response === "string"
                  ? (JSON.parse(resp.response) as unknown)
                  : (resp.response ??
                    (resp.responseText ? (JSON.parse(resp.responseText) as unknown) : null))
              const daemon = parseDaemonHealth(data, url, urlHost, port)
              if (daemon) {
                resolve(daemon)
                return
              }
            } catch {
              // ignore JSON parse error
            }
          }
          resolve(null)
        },
        onerror: () => resolve(null),
        ontimeout: () => resolve(null),
      })
    })
  }

  const fetchFn =
    options?.fetchFn ??
    (typeof globalThis !== "undefined" && "fetch" in globalThis
      ? globalThis.fetch.bind(globalThis)
      : undefined)

  if (!fetchFn) return null

  try {
    const res = await fetchFn(`${url}/api/health`, {
      method: "GET",
      mode: "cors",
      ...(options?.credentials ? { credentials: options.credentials } : {}),
      ...(options?.headers ? { headers: options.headers } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    const data = (await res.json()) as unknown
    return parseDaemonHealth(data, url, urlHost, port)
  } catch {
    return null
  }
}

/**
 * Probes an explicit server base URL (http:// or https://, with optional base path)
 * at `<baseUrl>/api/health`, distinguishing auth failures (401/403) from offline servers.
 */
export async function probeServerUrl(
  baseUrl: string,
  options?: ProbeOptions,
): Promise<ProbeServerResult> {
  let parsed: URL
  try {
    parsed = new URL(baseUrl)
  } catch {
    return { ok: false, unauthorized: false, error: "Invalid server URL" }
  }

  const normalizedUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`
  const port = parsed.port
    ? Number.parseInt(parsed.port, 10)
    : parsed.protocol === "https:"
      ? 443
      : 80
  const timeoutMs = options?.timeoutMs ?? 2500

  const fetchFn =
    options?.fetchFn ??
    (typeof globalThis !== "undefined" && "fetch" in globalThis
      ? globalThis.fetch.bind(globalThis)
      : undefined)

  if (!fetchFn) {
    return { ok: false, unauthorized: false, error: "Fetch API unavailable" }
  }

  try {
    const res = await fetchFn(`${normalizedUrl}/api/health`, {
      method: "GET",
      mode: "cors",
      ...(options?.credentials ? { credentials: options.credentials } : {}),
      ...(options?.headers ? { headers: options.headers } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        unauthorized: true,
        status: res.status,
        error: `Authentication failed (HTTP ${res.status})`,
      }
    }
    if (!res.ok) {
      return {
        ok: false,
        unauthorized: false,
        status: res.status,
        error: `Server responded with HTTP ${res.status}`,
      }
    }
    const contentType = res.headers.get("content-type")?.toLowerCase() ?? ""
    if (res.redirected && !contentType.includes("application/json")) {
      return {
        ok: false,
        unauthorized: true,
        status: res.status,
        error: "Server redirected to a login page — sign in first",
      }
    }
    const data = (await res.json()) as unknown
    const daemon = parseDaemonHealth(data, normalizedUrl, parsed.hostname, port)
    if (!daemon) {
      return {
        ok: false,
        unauthorized: false,
        status: res.status,
        error: "Server did not return a valid htdr health response",
      }
    }
    return { ok: true, daemon }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, unauthorized: false, error: message }
  }
}

export interface DiscoverOptions extends ProbeOptions {
  host?: string
  startPort?: number
  scanRange?: number
  archiveDir?: string
  matchArchiveDir?: (candidateDir?: string, targetDir?: string) => boolean
}

/**
 * Default archiveDir comparison normalizer for cross-environment string matching.
 */
function defaultMatchArchiveDir(candidateDir?: string, targetDir?: string): boolean {
  if (!targetDir) return true
  if (!candidateDir) return false
  const normCandidate = candidateDir.replace(/[\\/]+$/, "")
  const normTarget = targetDir.replace(/[\\/]+$/, "")
  return normCandidate === normTarget
}

/**
 * Discovers an active htdr daemon by probing the well-known port range (DEFAULT_PORT..DEFAULT_PORT + PORT_SCAN_RANGE - 1).
 * 1. Probes startPort first (fast-path: <2ms on loopback).
 * 2. If startPort is offline or doesn't match target archiveDir, probes the remaining ports in range concurrently.
 * 3. Returns immediately as soon as the lowest-matching port responds.
 */
export async function discoverActiveDaemon(
  options?: DiscoverOptions,
): Promise<DiscoveredDaemon | null> {
  const host = options?.host ?? DEFAULT_HOST
  const envBase =
    typeof process !== "undefined" && process.env?.HTDR_PORT_BASE
      ? Number.parseInt(process.env.HTDR_PORT_BASE, 10)
      : undefined
  const startPort =
    options?.startPort ?? (!Number.isNaN(envBase) && envBase ? envBase : DEFAULT_PORT)
  const scanRange = options?.scanRange ?? PORT_SCAN_RANGE
  const targetArchiveDir = options?.archiveDir
  const matchArchiveDir = options?.matchArchiveDir ?? defaultMatchArchiveDir
  const timeoutMs = options?.timeoutMs ?? 300

  // 1. Fast-path: probe startPort first
  const primary = await probeDaemon(host, startPort, {
    ...options,
    timeoutMs,
  })
  if (primary) {
    if (!targetArchiveDir || matchArchiveDir(primary.archiveDir, targetArchiveDir)) {
      return primary
    }
  }

  // 2. Concurrently probe fallback ports in range, returning at the first matching port in order
  const fallbackPorts = Array.from({ length: scanRange - 1 }, (_, i) => startPort + 1 + i)
  const fallbackPromises = fallbackPorts.map((p) => probeDaemon(host, p, { ...options, timeoutMs }))

  for (const probePromise of fallbackPromises) {
    const discovered = await probePromise
    if (discovered) {
      if (!targetArchiveDir || matchArchiveDir(discovered.archiveDir, targetArchiveDir)) {
        return discovered
      }
    }
  }

  return null
}
