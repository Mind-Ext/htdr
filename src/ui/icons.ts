/**
 * Shared SVG markup strings and branding helpers for zero-dependency usage in
 * daemon routes, HTML templates, and the connector userscript without JSX/Preact runtime dependencies.
 */

import type { ThemeMode } from "./tokens.ts"

export type HtdrPageFaviconVariant = "library" | "settings" | "init"

export const HTDR_FAVICON_COLORS: Record<HtdrPageFaviconVariant, string> = {
  library: "#74b816", // oc-lime-7
  settings: "#f59f00", // oc-yellow-7
  init: "#ae3ec9", // oc-grape-7
}

export const HTDR_PAGE_TITLES: Record<HtdrPageFaviconVariant, string> = {
  library: "htdr: library",
  settings: "htdr: settings",
  init: "htdr: init",
}

/**
 * Generates the raw SVG markup for the Crisp Paper `[h_]` monogram logo / favicon.
 */
export function getHtdrLogoSvg(barColor: string = HTDR_FAVICON_COLORS.library): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect x="1.5" y="1.5" width="29" height="29" rx="6.5" fill="#f8f9fa" stroke="#ced4da" stroke-width="1.5"/><rect x="6.6" y="22.8" width="18.2" height="4.2" rx="1.6" fill="${barColor}"/><path d="M9.8 6.0V19.4M9.8 14.2C9.8 12.0 11.8 11.0 14.7 11.0C17.6 11.0 19.6 12.4 19.6 15.0V19.4" stroke="#212529" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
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
