/**
 * htdr WebExtension Options Page controller.
 * Manages Server URL and optional Auth Token persisted in extension storage.
 */

import { DEFAULT_DAEMON_URL } from "../../shared/ports.ts"
import {
  DEFAULT_EXTENSION_CONFIG,
  getRequiredOriginPattern,
  loadExtensionConfig,
  normalizeServerUrl,
  saveExtensionConfig,
} from "./config.ts"
import {
  isLocalLoopbackUrl,
  type ConfigUpdatedMessage,
  type GetStatusMessage,
  type GetStatusResponse,
  type TestConnectionMessage,
  type TestConnectionResponse,
} from "./protocol.ts"
import { getWebExtApi, type WebExtApi } from "./webext.ts"

export type StatusKind = "info" | "ok" | "error"

export interface OptionsPageController {
  load(): Promise<void>
  save(): Promise<boolean>
  test(): Promise<TestConnectionResponse>
  reset(): Promise<void>
}

export function initOptionsPage(api: WebExtApi, doc: Document = document): OptionsPageController {
  const form = doc.getElementById("connection-form") as HTMLFormElement | null
  const serverUrlInput = doc.getElementById("server-url") as HTMLInputElement | null
  const authTokenInput = doc.getElementById("auth-token") as HTMLInputElement | null
  const toggleTokenBtn = doc.getElementById("toggle-token") as HTMLButtonElement | null
  const saveBtn = doc.getElementById("save-btn") as HTMLButtonElement | null
  const testBtn = doc.getElementById("test-btn") as HTMLButtonElement | null
  const resetBtn = doc.getElementById("reset-btn") as HTMLButtonElement | null
  const statusEl = doc.getElementById("status")

  function setStatus(kind: StatusKind, text: string): void {
    if (!statusEl) return
    statusEl.textContent = text
    statusEl.className = `status visible ${kind}`
  }

  function setBusy(busy: boolean): void {
    if (saveBtn) saveBtn.disabled = busy
    if (testBtn) testBtn.disabled = busy
    if (resetBtn) resetBtn.disabled = busy
  }

  function updatePlaceholder(detectedUrl?: string | null): void {
    if (!serverUrlInput) return
    if (detectedUrl) {
      serverUrlInput.placeholder = `${detectedUrl} (auto-detected)`
    } else {
      serverUrlInput.placeholder = `${DEFAULT_DAEMON_URL} (auto-detect)`
    }
  }

  async function load(): Promise<void> {
    const cfg = await loadExtensionConfig(api)
    if (serverUrlInput) serverUrlInput.value = cfg.serverUrl
    if (authTokenInput) authTokenInput.value = cfg.authToken

    if (!cfg.serverUrl) {
      const statusMsg: GetStatusMessage = { type: "htdr:get-status" }
      const status = await api.runtime.sendMessage<GetStatusResponse>(statusMsg).catch(() => null)
      updatePlaceholder(status?.connected ? status.daemonUrl : null)
    } else {
      updatePlaceholder(null)
    }
  }

  function isInsecureRemoteToken(serverUrl: string, authToken: string): boolean {
    if (!serverUrl || !authToken.trim()) return false
    try {
      return new URL(serverUrl).protocol === "http:" && !isLocalLoopbackUrl(serverUrl)
    } catch {
      return false
    }
  }

  async function ensureHostPermission(serverUrl: string): Promise<boolean> {
    if (!api.permissions || !serverUrl) return true
    const origin = getRequiredOriginPattern(serverUrl)
    try {
      const has = await api.permissions.contains({ origins: [origin] })
      if (has) return true
      return await api.permissions.request({ origins: [origin] })
    } catch {
      return false
    }
  }

  async function test(): Promise<TestConnectionResponse> {
    const rawUrl = serverUrlInput?.value ?? ""
    const rawToken = authTokenInput?.value ?? ""
    const normalized = normalizeServerUrl(rawUrl)
    if (!normalized.ok) {
      setStatus("error", normalized.error)
      return { ok: false, error: normalized.error }
    }

    if (!(await ensureHostPermission(normalized.url))) {
      const errMsg = `Site permission is required for ${getRequiredOriginPattern(normalized.url)}`
      setStatus("error", errMsg)
      return { ok: false, error: errMsg }
    }

    const tokenWarning = isInsecureRemoteToken(normalized.url, rawToken)
      ? " (Warning: token sent over plaintext HTTP)"
      : ""

    setBusy(true)
    setStatus("info", "Testing connection...")
    try {
      const msg: TestConnectionMessage = {
        type: "htdr:test-connection",
        serverUrl: normalized.url,
        authToken: rawToken.trim(),
      }
      const resp = await api.runtime.sendMessage<TestConnectionResponse>(msg)
      if (resp?.ok) {
        const versionSuffix = resp.version ? ` (v${resp.version})` : ""
        setStatus("ok", `Connected to ${resp.daemonUrl}${versionSuffix}${tokenWarning}`)
        return resp
      }
      const errMsg = resp?.unauthorized
        ? "Authentication failed — check your Auth Token or sign in to the server"
        : resp?.error || "Could not connect to htdr server"
      setStatus("error", errMsg)
      return resp ?? { ok: false, error: errMsg }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error)
      setStatus("error", `Connection test failed: ${errMsg}`)
      return { ok: false, error: errMsg }
    } finally {
      setBusy(false)
    }
  }

  async function save(): Promise<boolean> {
    const rawUrl = serverUrlInput?.value ?? ""
    const rawToken = authTokenInput?.value ?? ""
    const normalized = normalizeServerUrl(rawUrl)
    if (!normalized.ok) {
      setStatus("error", normalized.error)
      return false
    }

    if (!(await ensureHostPermission(normalized.url))) {
      setStatus(
        "error",
        `Site permission is required for ${getRequiredOriginPattern(normalized.url)}`,
      )
      return false
    }

    const tokenWarning = isInsecureRemoteToken(normalized.url, rawToken)
      ? " (Warning: token sent over plaintext HTTP)"
      : ""

    setBusy(true)
    try {
      const saved = await saveExtensionConfig(api, {
        serverUrl: normalized.url,
        authToken: rawToken.trim(),
      })
      if (serverUrlInput) serverUrlInput.value = saved.serverUrl
      if (authTokenInput) authTokenInput.value = saved.authToken

      const notifyMsg: ConfigUpdatedMessage = { type: "htdr:config-updated" }
      const updated = await api.runtime
        .sendMessage<{
          ok?: boolean
          connected?: boolean
          daemonUrl?: string | null
          authFailed?: boolean
        }>(notifyMsg)
        .catch(() => null)

      if (!saved.serverUrl) {
        updatePlaceholder(updated?.connected ? updated.daemonUrl : null)
      } else {
        updatePlaceholder(null)
      }

      if (updated?.connected && updated.daemonUrl) {
        setStatus("ok", `Saved. Connected to ${updated.daemonUrl}${tokenWarning}`)
      } else if (updated?.authFailed) {
        setStatus("error", "Saved, but authentication failed — check your Auth Token")
      } else if (saved.serverUrl) {
        setStatus(
          "info",
          `Saved. Server at ${saved.serverUrl} is currently unreachable${tokenWarning}`,
        )
      } else {
        setStatus("info", "Saved. Auto-detecting local htdr daemon on 127.0.0.1")
      }
      return true
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error)
      setStatus("error", errMsg)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function reset(): Promise<void> {
    if (serverUrlInput) serverUrlInput.value = DEFAULT_EXTENSION_CONFIG.serverUrl
    if (authTokenInput) authTokenInput.value = DEFAULT_EXTENSION_CONFIG.authToken
    await save()
  }

  toggleTokenBtn?.addEventListener("click", () => {
    if (!authTokenInput || !toggleTokenBtn) return
    const showing = authTokenInput.type === "text"
    authTokenInput.type = showing ? "password" : "text"
    toggleTokenBtn.textContent = showing ? "Show" : "Hide"
    toggleTokenBtn.setAttribute("aria-label", showing ? "Show token" : "Hide token")
  })

  form?.addEventListener("submit", (event) => {
    event.preventDefault()
    void save()
  })

  testBtn?.addEventListener("click", () => {
    void test()
  })

  resetBtn?.addEventListener("click", () => {
    void reset()
  })

  void load()

  return { load, save, test, reset }
}

const runtimeApi = getWebExtApi()
if (runtimeApi?.runtime?.id && typeof document !== "undefined") {
  initOptionsPage(runtimeApi, document)
}
