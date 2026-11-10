import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_PALETTE,
  isValidThemeMode,
  type HighlightColor,
  type HighlightMode,
  type ThemeMode,
} from "../ui/tokens.ts"

export const MAX_STYLESHEET_BYTES = 5 * 1024 * 1024 // 5 MB
export const MAX_FONT_BYTES = 15 * 1024 * 1024 // 15 MB
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024 // 25 MB
export const MAX_OTHER_ASSET_BYTES = 32 * 1024 * 1024 // 32 MB

export const STYLE_MODES: HighlightMode[] = ["fill", "underline", "fill-and-underline"]

export function getOrderedStyleKeys(settings?: Pick<Settings, "styles"> | null): HighlightColor[] {
  if (!settings?.styles || typeof settings.styles !== "object") {
    return [...HIGHLIGHT_COLORS]
  }
  const ordered: HighlightColor[] = []
  for (const key of Object.keys(settings.styles)) {
    if (
      HIGHLIGHT_COLORS.includes(key as HighlightColor) &&
      !ordered.includes(key as HighlightColor)
    ) {
      ordered.push(key as HighlightColor)
    }
  }
  for (const key of HIGHLIGHT_COLORS) {
    if (!ordered.includes(key)) {
      ordered.push(key)
    }
  }
  return ordered
}
export interface AnnotationStyle {
  label: string
  color: string
  opacity: number
  mode: HighlightMode
}
export interface ReaderShortcuts {
  highlightStyle1: string
  highlightStyle2: string
  highlightStyle3: string
  highlightStyle4: string
  highlightStyle5: string
  toggleOutlineSidebar: string
  toggleAnnotationSidebar: string
}
export const SHORTCUT_KEYS = [
  "highlightStyle1",
  "highlightStyle2",
  "highlightStyle3",
  "highlightStyle4",
  "highlightStyle5",
  "toggleOutlineSidebar",
  "toggleAnnotationSidebar",
] as const
export interface Settings {
  settingsVersion: 1
  theme: ThemeMode
  styles: Record<HighlightColor, AnnotationStyle>
  shortcuts: ReaderShortcuts
  defaultHighlightStyle: HighlightColor
  defaultAnnotationStyle: HighlightColor
  minimapVisible: boolean
  maxVideoSizeMb: number
  maxAudioSizeMb: number
  scriptWhitelist: string[]
  pruneSelectors: Record<string, string[]>
  [key: string]: unknown
}
export const DEFAULT_SETTINGS: Settings = {
  settingsVersion: 1,
  theme: "system",
  styles: Object.fromEntries(
    HIGHLIGHT_COLORS.map((key) => [
      key,
      {
        label: HIGHLIGHT_PALETTE[key].label,
        color: HIGHLIGHT_PALETTE[key].fill,
        opacity: HIGHLIGHT_PALETTE[key].fillOpacity,
        mode: "fill-and-underline",
      },
    ]),
  ) as Settings["styles"],
  shortcuts: {
    highlightStyle1: "1",
    highlightStyle2: "2",
    highlightStyle3: "3",
    highlightStyle4: "4",
    highlightStyle5: "5",
    toggleOutlineSidebar: "o",
    toggleAnnotationSidebar: "a",
  },
  defaultHighlightStyle: "yellow",
  defaultAnnotationStyle: "yellow",
  minimapVisible: true,
  maxVideoSizeMb: 0,
  maxAudioSizeMb: 0,
  scriptWhitelist: ["^https?://([^/]+\\.)?arxiv\\.org/.*\\.js"],
  pruneSelectors: {
    "*": [
      ".cookie-banner",
      ".cookie-consent",
      "#onetrust-banner-sdk",
      "#onetrust-consent-sdk",
      ".modal-backdrop",
      ".feedback-modal",
      "[id*='cookie-consent']",
      "[class*='cookie-banner']",
      "link[rel='manifest']",
      "script[src*='__vite-plugin-monkey']",
    ],
    "arxiv.org": [
      ".ds-funder-logo",
      ".ds-announcement",
      "footer.arxiv-footer",
      ".modal-header",
      ".modal-footer",
    ],
  },
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// Older libraries wrote the daemon's shorter defaults before the connector read them.
// Only migrate that exact legacy set; preserve custom rules and explicit empty maps.
const LEGACY_PRUNE_SELECTORS: Record<string, string[]> = {
  "*": [".cookie-banner", "#onetrust-banner-sdk", ".modal-backdrop", ".feedback-modal"],
  "arxiv.org": [".ds-funder-logo", "footer.arxiv-footer", ".modal-header", ".modal-footer"],
}
function hasLegacyPruning(value: unknown): boolean {
  return (
    record(value) &&
    Object.keys(value).length === Object.keys(LEGACY_PRUNE_SELECTORS).length &&
    Object.entries(LEGACY_PRUNE_SELECTORS).every(([host, selectors]) => {
      const existing = value[host]
      return (
        Array.isArray(existing) &&
        existing.length === selectors.length &&
        selectors.every((selector) => existing.includes(selector))
      )
    })
  )
}

export function parseSettings(value: unknown): Settings {
  if (!record(value)) throw new Error("Settings must be a JSON object.")
  const result = { ...structuredClone(DEFAULT_SETTINGS), ...value }
  if (result.settingsVersion !== 1) throw new Error("Unsupported settings version.")
  if (value.settingsVersion === undefined && hasLegacyPruning(value.pruneSelectors)) {
    result.pruneSelectors = structuredClone(DEFAULT_SETTINGS.pruneSelectors)
  }
  if (!isValidThemeMode(result.theme)) throw new Error("Choose system, light, or dark theme.")
  if (typeof result.minimapVisible !== "boolean")
    throw new Error("Minimap visibility must be a boolean.")
  if (
    typeof result.maxVideoSizeMb !== "number" ||
    !Number.isFinite(result.maxVideoSizeMb) ||
    result.maxVideoSizeMb < 0 ||
    result.maxVideoSizeMb > 1024
  )
    throw new Error("Video size limit must be between 0 and 1024 MB.")
  if (
    typeof result.maxAudioSizeMb !== "number" ||
    !Number.isFinite(result.maxAudioSizeMb) ||
    result.maxAudioSizeMb < 0 ||
    result.maxAudioSizeMb > 1024
  )
    throw new Error("Audio size limit must be between 0 and 1024 MB.")
  for (const field of ["defaultHighlightStyle", "defaultAnnotationStyle"] as const) {
    if (!HIGHLIGHT_COLORS.includes(result[field])) throw new Error(`Invalid ${field}.`)
  }
  if (
    !record(result.styles) ||
    Object.keys(result.styles).some((key) => !HIGHLIGHT_COLORS.includes(key as HighlightColor))
  )
    throw new Error("Use the five supported styles.")
  const rawStyles = record(value.styles) ? value.styles : {}
  const orderedKeys = [
    ...Object.keys(rawStyles).filter((k): k is HighlightColor =>
      HIGHLIGHT_COLORS.includes(k as HighlightColor),
    ),
    ...HIGHLIGHT_COLORS.filter((k) => !Object.prototype.hasOwnProperty.call(rawStyles, k)),
  ]
  const mergedStyles = {} as Settings["styles"]
  for (const key of orderedKeys) {
    const merged = {
      ...structuredClone(DEFAULT_SETTINGS.styles[key]),
      ...(record(result.styles) && record(result.styles[key]) ? result.styles[key] : {}),
    }
    delete (merged as Record<string, unknown>).shortcut
    mergedStyles[key] = merged
  }
  result.styles = mergedStyles
  for (const key of HIGHLIGHT_COLORS) {
    const style = result.styles[key]
    if (
      !record(style) ||
      typeof style.label !== "string" ||
      !style.label.trim() ||
      style.label.length > 80
    )
      throw new Error(`Enter a label for ${key} (up to 80 characters).`)
    if (typeof style.color !== "string" || !/^#[\da-f]{6}$/i.test(style.color))
      throw new Error(`Use a six-digit hex color for ${key}.`)
    if (
      typeof style.opacity !== "number" ||
      !Number.isFinite(style.opacity) ||
      style.opacity < 0 ||
      style.opacity > 1
    )
      throw new Error(`Opacity for ${key} must be between 0 and 1.`)
    if (!STYLE_MODES.includes(style.mode)) throw new Error(`Invalid rendering mode for ${key}.`)
  }
  if (value.shortcuts !== undefined) {
    if (!record(value.shortcuts)) {
      throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
    }
    for (const key of Object.keys(value.shortcuts)) {
      if (!SHORTCUT_KEYS.includes(key as (typeof SHORTCUT_KEYS)[number])) {
        throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
      }
    }
  }
  const mergedShortcuts = {
    ...structuredClone(DEFAULT_SETTINGS.shortcuts),
    ...(record(value.shortcuts) ? value.shortcuts : {}),
  }
  const shortcutSet = new Set<string>()
  for (const key of SHORTCUT_KEYS) {
    const val = mergedShortcuts[key]
    if (typeof val !== "string" || (val !== "" && !/^\S$/.test(val))) {
      throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
    }
    const normalized = val.toLowerCase()
    mergedShortcuts[key] = normalized
    if (normalized !== "") {
      if (shortcutSet.has(normalized)) {
        throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
      }
      shortcutSet.add(normalized)
    }
  }
  result.shortcuts = mergedShortcuts
  if (
    !Array.isArray(result.scriptWhitelist) ||
    result.scriptWhitelist.some((p) => typeof p !== "string" || !p.trim() || p.length > 1000)
  )
    throw new Error("Script rules must be nonempty regex strings (up to 1000 characters).")
  for (const pattern of result.scriptWhitelist) {
    try {
      new RegExp(pattern, "i")
    } catch {
      throw new Error(`Invalid script regex: ${pattern}`)
    }
  }
  if (!record(result.pruneSelectors))
    throw new Error("Pruning rules must map hosts to selector lists.")
  for (const [host, selectors] of Object.entries(result.pruneSelectors)) {
    if (
      host !== "*" &&
      !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)*[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(host)
    )
      throw new Error(`Invalid pruning host: ${host}`)
    if (!Array.isArray(selectors) || selectors.some((s) => typeof s !== "string" || !s.trim()))
      throw new Error(`Enter nonempty CSS selectors for ${host}.`)
  }
  const hosts = Object.keys(result.pruneSelectors).map((host) => host.toLowerCase())
  if (new Set(hosts).size !== hosts.length)
    throw new Error("Pruning hosts must be unique regardless of case.")
  result.pruneSelectors = Object.fromEntries(
    Object.entries(result.pruneSelectors).map(([host, selectors]) => [
      host.toLowerCase(),
      selectors,
    ]),
  )
  return result
}
export interface SettingsSnapshot {
  settings: Settings
  revision: string
  warning: string | null
  path: string
}
