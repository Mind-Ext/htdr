/**
 * Shared SVG markup strings and branding helpers for zero-dependency usage in
 * daemon routes, HTML templates, and the connector userscript without JSX/Preact runtime dependencies.
 */

import type { ThemeMode } from "./tokens.ts"

export type HtdrPageFaviconVariant = "library" | "settings" | "init"

export const HTDR_FAVICON_COLORS: Record<HtdrPageFaviconVariant, string> = {
  library: "#ae3ec9", // oc-grape-7
  settings: "#f59f00", // oc-yellow-7
  init: "#74b816", // oc-lime-7
}

export const HTDR_STATUS_COLORS = {
  connected: "#74b816", // oc-lime-7 (green)
  disconnected: "#f59f00", // oc-yellow-7 (orange)
  error: "#f03e3e", // oc-red-7 (red)
} as const

export const HTDR_PAGE_TITLES: Record<HtdrPageFaviconVariant, string> = {
  library: "htdr: library",
  settings: "htdr: settings",
  init: "htdr: init",
}

/** Single source of truth for the Crisp Paper `[h_]` monogram geometry (32x32 viewBox). */
export const HTDR_LOGO_GEOMETRY = {
  tile: {
    x: 0.6,
    y: 0.6,
    width: 30.8,
    height: 30.8,
    rx: 6.5,
    fill: "#f8f9fa",
    stroke: "#ced4da",
    strokeWidth: 1.2,
  },
  bar: { x: 4.8, y: 22.8, width: 22.4, height: 5.0, rx: 1.8 },
  glyph: {
    d: "M9.2 4.8V19.6M9.2 14.4C9.2 11.8 11.4 10.6 14.8 10.6C18.2 10.6 20.6 12.2 20.6 15.2V19.6",
    stroke: "#212529",
    strokeWidth: 4.0,
  },
} as const

/**
 * Generates the raw SVG markup for the Crisp Paper `[h_]` monogram logo / favicon.
 */
export function getHtdrLogoSvg(barColor: string = HTDR_FAVICON_COLORS.library): string {
  const { tile, bar, glyph } = HTDR_LOGO_GEOMETRY
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect x="${tile.x}" y="${tile.y}" width="${tile.width}" height="${tile.height}" rx="${tile.rx}" fill="${tile.fill}" stroke="${tile.stroke}" stroke-width="${tile.strokeWidth}"/><rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="${bar.height}" rx="${bar.rx}" fill="${barColor}"/><path d="${glyph.d}" stroke="${glyph.stroke}" stroke-width="${glyph.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}

/**
 * Returns a `data:image/svg+xml` URL for use in `<link rel="icon" type="image/svg+xml" href="...">`.
 */
export function getHtdrFaviconDataUrl(variant: HtdrPageFaviconVariant = "library"): string {
  const svg = getHtdrLogoSvg(HTDR_FAVICON_COLORS[variant])
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * Raw SVG markup strings for vanilla DOM usage in the browser connector userscript and HTML templates.
 */
export const DOWNLOAD_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`

export const ALERT_TRIANGLE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`

export const SUN_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`

export const MOON_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`

export const MONITOR_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>`

export const SCROLL_TEXT_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/></svg>`

export const BOOK_OPEN_TEXT_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v14"/><path d="M16 12h2"/><path d="M16 8h2"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/><path d="M6 12h2"/><path d="M6 8h2"/></svg>`

export const FOLDER_SEARCH_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.7 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v4.1"/><circle cx="18" cy="18" r="3"/><path d="m22 22-1.5-1.5"/></svg>`

export const FOLDER_OPEN_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>`

export const SQUARE_ARROW_OUT_UP_RIGHT_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/><path d="m21 3-9 9"/><path d="M15 3h6v6"/></svg>`

export const EXTERNAL_LINK_ICON_SVG = SQUARE_ARROW_OUT_UP_RIGHT_ICON_SVG

export const CHECK_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`

export const SWEEP_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 22-1-4"/><path d="M19 13.99a1 1 0 0 0 1-1V12a2 2 0 0 0-2-2h-3a1 1 0 0 1-1-1V4a2 2 0 0 0-4 0v5a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2v.99a1 1 0 0 0 1 1"/><path d="M5 14h14l1.973 6.767A1 1 0 0 1 20 22H4a1 1 0 0 1-.973-1.233z"/><path d="m8 22 1-4"/></svg>`

export const LIBRARY_HEADING_ICON_SVG = `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/></svg>`

export const SETTINGS_HEADING_ICON_SVG = `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`

export interface RenderThemeToggleHtmlOptions {
  currentTheme?: ThemeMode
  class?: string
}

export function renderThemeToggleHtml(options?: RenderThemeToggleHtmlOptions): string {
  const currentTheme = options?.currentTheme ?? "system"
  const containerClass = options?.class ? `htdr-theme-slider ${options.class}` : "htdr-theme-slider"

  return `<div class="${containerClass}" role="radiogroup" aria-label="Theme mode">
  <button type="button" class="htdr-theme-btn${currentTheme === "light" ? " active" : ""}" data-theme-val="light" role="radio" aria-checked="${currentTheme === "light" ? "true" : "false"}" title="Light theme" aria-label="Light theme">${SUN_ICON_SVG}</button>
  <button type="button" class="htdr-theme-btn${currentTheme === "system" ? " active" : ""}" data-theme-val="system" role="radio" aria-checked="${currentTheme === "system" ? "true" : "false"}" title="System theme" aria-label="System theme">${MONITOR_ICON_SVG}</button>
  <button type="button" class="htdr-theme-btn${currentTheme === "dark" ? " active" : ""}" data-theme-val="dark" role="radio" aria-checked="${currentTheme === "dark" ? "true" : "false"}" title="Dark theme" aria-label="Dark theme">${MOON_ICON_SVG}</button>
</div>`
}
