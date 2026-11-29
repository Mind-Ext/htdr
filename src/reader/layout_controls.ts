import { signal } from "@preact/signals"
import {
  DEFAULT_SETTINGS,
  READER_LAYOUT_SETTINGS_META,
  STYLE_OVERRIDE_MODES,
  type ReaderLayoutSettings,
} from "../shared/settings.ts"
import {
  applyLayoutOverride,
  extractHostname,
  getLayoutOverrideConfig,
  removeLayoutOverride,
  resolveHostLayoutCss,
} from "./layout_override.ts"

type ArticleStylePreference = "on" | "off" | null

export function readReaderLayoutSettings(doc: Document): ReaderLayoutSettings | null {
  const meta = doc.querySelector<HTMLMetaElement>(`meta[name="${READER_LAYOUT_SETTINGS_META}"]`)
  if (!meta?.content) return null
  try {
    const settings = JSON.parse(meta.content) as ReaderLayoutSettings
    if (
      STYLE_OVERRIDE_MODES.includes(settings.styleOverrideMode) &&
      Array.isArray(settings.pruneRules) &&
      settings.pruneRules.every(
        (rule) =>
          typeof rule?.host === "string" &&
          (rule.styleCss === undefined || typeof rule.styleCss === "string"),
      )
    ) {
      return settings
    }
  } catch {
    // The normal settings connection can initialize the reader if the metadata is invalid.
  }
  return null
}

export function createLayoutControls(
  doc: Document,
  container: HTMLElement,
  sourceUrl: string | null | undefined,
  docId: string | null,
  onLayoutChange: () => void,
) {
  const storageKey = docId ? `htdr:style-override:${docId}` : null
  let preference: ArticleStylePreference = null
  if (storageKey) {
    try {
      const saved = doc.defaultView?.localStorage.getItem(storageKey)
      if (saved === "on" || saved === "off") preference = saved
    } catch {
      // Storage may be unavailable for exported articles.
    }
  }
  const state = signal({
    visible: false,
    active: false,
    hasPreference: preference !== null,
    noFixFound: false,
  })
  const hostname = extractHostname(sourceUrl)
  let settings: ReaderLayoutSettings = DEFAULT_SETTINGS
  let current: ReturnType<typeof getLayoutOverrideConfig> | undefined

  function apply(choice: ArticleStylePreference, retry = false): boolean {
    const automaticMode = settings.styleOverrideMode
    const mode =
      choice === "off"
        ? "never"
        : choice === "on" && automaticMode === "never"
          ? "site-rules"
          : automaticMode
    const config = getLayoutOverrideConfig(sourceUrl, mode, settings.pruneRules)
    if (
      !retry &&
      current?.css === config.css &&
      current.automaticFallback === config.automaticFallback
    ) {
      return state.value.active
    }
    current = config
    const removed = removeLayoutOverride(doc)
    const active = applyLayoutOverride(doc, container, { config })
    if (removed || active) onLayoutChange()
    return active
  }

  function save(choice: ArticleStylePreference) {
    preference = choice
    if (!storageKey) return
    try {
      const storage = doc.defaultView?.localStorage
      if (choice === null) storage?.removeItem(storageKey)
      else storage?.setItem(storageKey, choice)
    } catch {
      // The user's choice still applies to the current view.
    }
  }

  return {
    state,
    updateSettings(next: ReaderLayoutSettings) {
      settings = next
      const visible =
        settings.styleOverrideMode === "automatic-fallback" ||
        resolveHostLayoutCss(hostname, settings.pruneRules) !== null
      const previous = current
      const active = apply(preference)
      if (current !== previous || state.value.visible !== visible) {
        state.value = { visible, active, hasPreference: preference !== null, noFixFound: false }
      }
    },
    toggle() {
      if (!state.value.visible) return
      const next = state.value.active ? "off" : "on"
      const active = apply(next, next === "on")
      const noFixFound = next === "on" && !active
      if (!noFixFound) save(next)
      state.value = { ...state.value, active, hasPreference: preference !== null, noFixFound }
    },
    reset() {
      save(null)
      const active = apply(null, true)
      state.value = { ...state.value, active, hasPreference: false, noFixFound: false }
    },
  }
}

export type LayoutControls = ReturnType<typeof createLayoutControls>
