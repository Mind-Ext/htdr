import type { SettingsSnapshot } from "./settings.ts"

/** SSE delivers disk changes and automatically reconnects; refresh also repairs stale tabs on wake. */
export function connectSettings(
  onSettings: (snapshot: SettingsSnapshot) => void,
  baseUrl = "",
  onError?: () => void,
): () => void {
  let disposed = false
  let generation = 0
  const refresh = async () => {
    const current = ++generation
    try {
      const response = await fetch(`${baseUrl}/api/settings`)
      if (!response.ok) throw new Error("Settings unavailable")
      const snapshot = (await response.json()) as SettingsSnapshot
      if (!disposed && current === generation) onSettings(snapshot)
    } catch {
      if (!disposed) onError?.()
    }
  }
  const source =
    typeof EventSource === "undefined" ? null : new EventSource(`${baseUrl}/api/settings/events`)
  source?.addEventListener("settings", () => {
    void refresh()
  })
  if (source)
    source.onerror = () => {
      if (!disposed) onError?.()
    }
  const onVisible = () => {
    if (document.visibilityState === "visible") void refresh()
  }
  const onFocus = () => {
    void refresh()
  }
  window.addEventListener("focus", onFocus)
  document.addEventListener("visibilitychange", onVisible)
  void refresh()
  return () => {
    disposed = true
    source?.close()
    window.removeEventListener("focus", onFocus)
    document.removeEventListener("visibilitychange", onVisible)
  }
}
