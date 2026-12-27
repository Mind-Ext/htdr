/**
 * Persistent connection configuration for the htdr MV3 WebExtension.
 * Supports local auto-discovery (empty serverUrl) or an explicit remote server URL
 * with an optional Bearer token strictly scoped to the configured server origin.
 */

import type { WebExtApi } from "./webext.ts"

export const EXTENSION_CONFIG_STORAGE_KEY = "htdrConnectionConfig"

export interface ExtensionConnectionConfig {
  /** Empty string means auto-discover local daemon on 127.0.0.1 (ports 23742..23761). */
  serverUrl: string
  /** Optional Bearer token sent only to the configured htdr server origin. */
  authToken: string
}

export const DEFAULT_EXTENSION_CONFIG: ExtensionConnectionConfig = {
  serverUrl: "",
  authToken: "",
}

export type NormalizeServerUrlResult = { ok: true; url: string } | { ok: false; error: string }

/**
 * Normalizes and validates a user-provided server URL.
 * An empty string is valid and selects local daemon auto-discovery.
 */
export function normalizeServerUrl(raw: string): NormalizeServerUrlResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, url: "" }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: "Enter a valid http:// or https:// URL" }
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Server URL must use http:// or https://" }
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Do not embed credentials in the Server URL; use Auth Token instead",
    }
  }

  if (parsed.search || parsed.hash) {
    return { ok: false, error: "Server URL must not contain query parameters or fragments" }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "")
  return {
    ok: true,
    url: `${parsed.origin}${cleanPath}`,
  }
}

export function sanitizeExtensionConfig(raw: unknown): ExtensionConnectionConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_EXTENSION_CONFIG }
  }
  const obj = raw as { serverUrl?: unknown; authToken?: unknown }
  const rawUrl = typeof obj.serverUrl === "string" ? obj.serverUrl : ""
  const normalized = normalizeServerUrl(rawUrl)
  const serverUrl = normalized.ok ? normalized.url : ""
  const authToken = typeof obj.authToken === "string" ? obj.authToken.trim() : ""
  return { serverUrl, authToken }
}

export async function loadExtensionConfig(api: WebExtApi): Promise<ExtensionConnectionConfig> {
  const storage = api.storage?.local
  if (!storage) return { ...DEFAULT_EXTENSION_CONFIG }
  try {
    const result = await storage.get(EXTENSION_CONFIG_STORAGE_KEY)
    return sanitizeExtensionConfig(result?.[EXTENSION_CONFIG_STORAGE_KEY])
  } catch {
    return { ...DEFAULT_EXTENSION_CONFIG }
  }
}

export async function saveExtensionConfig(
  api: WebExtApi,
  config: ExtensionConnectionConfig,
): Promise<ExtensionConnectionConfig> {
  const normalized = normalizeServerUrl(config.serverUrl)
  if (!normalized.ok) {
    throw new Error(normalized.error)
  }
  const sanitized: ExtensionConnectionConfig = {
    serverUrl: normalized.url,
    authToken: config.authToken.trim(),
  }
  const storage = api.storage?.local
  if (storage) {
    await storage.set({ [EXTENSION_CONFIG_STORAGE_KEY]: sanitized })
  }
  return sanitized
}

export const CONNECTOR_API_PATHS: readonly string[] = [
  "/api/health",
  "/api/settings",
  "/api/preflight",
  "/api/ingest",
]

/**
 * Returns true if `requestUrl` targets one of the htdr connector API endpoints
 * under `serverBaseUrl` (same origin, within its base path, and matching an
 * allowed connector endpoint). Prevents leaking Bearer tokens to arbitrary paths
 * or page-controlled asset URLs on the same origin.
 */
export function isRequestToServer(requestUrl: string, serverBaseUrl: string): boolean {
  if (!serverBaseUrl) return false
  try {
    const req = new URL(requestUrl)
    const server = new URL(serverBaseUrl)
    if (req.origin !== server.origin) return false
    const basePath = server.pathname.replace(/\/+$/, "")
    let relativePath: string
    if (!basePath) {
      relativePath = req.pathname
    } else if (req.pathname.startsWith(`${basePath}/`)) {
      relativePath = req.pathname.slice(basePath.length)
    } else {
      return false
    }
    return CONNECTOR_API_PATHS.includes(relativePath)
  } catch {
    return false
  }
}

/**
 * Returns the host permission match pattern required for the configured server.
 * Strips ports because Firefox WebExtension match patterns reject explicit ports.
 */
export function getRequiredOriginPattern(serverUrl: string): string {
  if (!serverUrl) return "http://127.0.0.1/*"
  try {
    const parsed = new URL(serverUrl)
    return `${parsed.protocol}//${parsed.hostname}/*`
  } catch {
    return "http://127.0.0.1/*"
  }
}

/**
 * Builds the Authorization header for a token if non-empty.
 */
export function buildAuthHeaders(authToken: string): Record<string, string> {
  const token = authToken.trim()
  if (!token) return {}
  return { Authorization: `Bearer ${token}` }
}
