/**
 * Open Color palette constants, Light & Dark semantic design tokens,
 * and theme management helpers shared across the Reader, Connector, and Web UI.
 */

export type ThemeMode = "system" | "light" | "dark"
export const THEME_STORAGE_KEY = "htdr_theme"

export function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark"
}

export type HighlightColor = "yellow" | "green" | "blue" | "orange" | "purple"
export type HighlightMode = "fill" | "underline" | "wavy" | "fill-and-underline"

export interface HighlightStyleConfig {
  color: HighlightColor
  mode: HighlightMode
}

export interface PaletteEntry {
  fill: string
  fillOpacity: number
  rgba: string
  hex: string
  label: string
}

/**
 * Perceptually uniform highlight palette based on Open Color (https://github.com/yeun/open-color):
 * - fill uses Open Color step 5 (with alpha opacity for crisp legibility on both light & dark pages)
 * - hex uses Open Color step 6 for solid/wavy underlines, borders, and swatches
 */
export const HIGHLIGHT_PALETTE: Record<HighlightColor, PaletteEntry> = {
  yellow: {
    fill: "#fcc419", // oc-yellow-5
    fillOpacity: 0.3,
    rgba: "rgba(252, 196, 25, 0.3)",
    hex: "#fab005", // oc-yellow-6
    label: "Soft Yellow",
  },
  green: {
    fill: "#51cf66", // oc-green-5
    fillOpacity: 0.25,
    rgba: "rgba(81, 207, 102, 0.25)",
    hex: "#40c057", // oc-green-6
    label: "Sage Green",
  },
  blue: {
    fill: "#22b8cf", // oc-cyan-5
    fillOpacity: 0.25,
    rgba: "rgba(34, 184, 207, 0.25)",
    hex: "#15aabf", // oc-cyan-6
    label: "Cyan / Sky",
  },
  orange: {
    fill: "#ff922b", // oc-orange-5
    fillOpacity: 0.25,
    rgba: "rgba(255, 146, 43, 0.25)",
    hex: "#fd7e14", // oc-orange-6
    label: "Warm Amber",
  },
  purple: {
    fill: "#cc5de8", // oc-grape-5
    fillOpacity: 0.25,
    rgba: "rgba(204, 93, 232, 0.25)",
    hex: "#be4bdb", // oc-grape-6
    label: "Purple / Violet",
  },
}

export const HIGHLIGHT_COLORS: HighlightColor[] = ["yellow", "green", "blue", "orange", "purple"]

/**
 * Open Color primitive definitions and Light/Dark semantic token mappings.
 * Supports:
 * 1. Light mode by default (and when `data-theme="light"` is set on `:root` or `:host`).
 * 2. Automatic Dark mode via `@media (prefers-color-scheme: dark)` when `data-theme` is not `"light"`.
 * 3. Explicit Dark mode when `data-theme="dark"` is set on `:root` or `:host`.
 */
export const DESIGN_TOKENS_CSS = `
:root,
:host {
  /* Open Color Gray Scale + Deep Dark Canvas */
  --oc-white: #ffffff;
  --oc-gray-0: #f8f9fa;
  --oc-gray-1: #f1f3f5;
  --oc-gray-2: #e9ecef;
  --oc-gray-3: #dee2e6;
  --oc-gray-4: #ced4da;
  --oc-gray-5: #adb5bd;
  --oc-gray-6: #868e96;
  --oc-gray-7: #495057;
  --oc-gray-8: #343a40;
  --oc-gray-9: #212529;
  --oc-dark-canvas: #141517;

  /* Open Color Accent Steps */
  --oc-yellow-4: #ffd43b;
  --oc-yellow-5: #fcc419;
  --oc-yellow-6: #fab005;
  --oc-yellow-7: #f59f00;
  --oc-yellow-8: #f08c00;

  --oc-lime-4: #a9e34b;
  --oc-lime-5: #94d82d;
  --oc-lime-6: #82c91e;
  --oc-lime-7: #74b816;
  --oc-lime-8: #66a80f;
  --oc-lime-9: #5c940d;

  --oc-green-5: #51cf66;
  --oc-green-6: #40c057;
  --oc-green-7: #37b24d;
  --oc-green-8: #2f9e44;

  --oc-teal-5: #20c997;
  --oc-teal-7: #0ca678;

  --oc-cyan-5: #22b8cf;
  --oc-cyan-6: #15aabf;

  --oc-blue-4: #4dabf7;
  --oc-blue-5: #339af0;
  --oc-blue-6: #228be6;
  --oc-blue-7: #1c7ed6;
  --oc-blue-8: #1971c2;
  --oc-blue-9: #1864ab;

  --oc-orange-5: #ff922b;
  --oc-orange-6: #fd7e14;
  --oc-orange-7: #f76707;
  --oc-orange-8: #e8590c;

  --oc-grape-5: #cc5de8;
  --oc-grape-6: #be4bdb;

  --oc-red-0: #fff5f5;
  --oc-red-5: #ff6b6b;
  --oc-red-6: #fa5252;
  --oc-red-7: #f03e3e;
  --oc-red-8: #e03131;
  --oc-red-9: #c92a2a;

  /* Warm Taupe Scale (htdr custom warm archival neutrals & earthy accent) */
  --htdr-taupe-50: #faf9f8;
  --htdr-taupe-100: #f3f1ef;
  --htdr-taupe-200: #eae6e3;
  --htdr-taupe-250: #d5c8c1;
  --htdr-taupe-300: #dcd7d3;
  --htdr-taupe-350: #c4b5ad;
  --htdr-taupe-400: #b5a49b;
  --htdr-taupe-450: #b8ada7;
  --htdr-taupe-500: #96867e;
  --htdr-taupe-550: #8c807a;
  --htdr-taupe-600: #7a726e;
  --htdr-taupe-650: #7d6e67;
  --htdr-taupe-700: #5c5552;
  --htdr-taupe-750: #3a3431;
  --htdr-taupe-800: #2e2927;
  --htdr-taupe-900: #24201e;
  --htdr-taupe-925: #1b1817;
  --htdr-taupe-950: #161413;

  /* Typography & Compact Spacing Scale (4px base) */
  --htdr-font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --htdr-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  /* Typography Scale */
  --htdr-font-size-2xs: 11px;
  --htdr-font-size-xs: 12px;
  --htdr-font-size-code: 12.5px;
  --htdr-font-size-sm: 13px;
  --htdr-font-size-base: 14px;
  --htdr-font-size-md: 16px;
  --htdr-font-size-lg: 18px;
  --htdr-font-size-xl: 20px;
  --htdr-font-size-2xl: 24px;

  --htdr-line-height-tight: 1.25;
  --htdr-line-height-base: 1.55;
  --htdr-line-height-relaxed: 1.6;

  --htdr-space-xs: 4px;
  --htdr-space-sm: 6px;
  --htdr-space-md: 10px;
  --htdr-space-lg: 14px;
  --htdr-radius-sm: 4px;
  --htdr-radius: 6px;
  --htdr-radius-pill: 9999px;

  /* Configurable Highlight Palette Tokens */
  --htdr-color-yellow: var(--oc-yellow-6);
  --htdr-color-green: var(--oc-green-6);
  --htdr-color-blue: var(--oc-cyan-6);
  --htdr-color-orange: var(--oc-orange-6);
  --htdr-color-purple: var(--oc-grape-6);

  /* Active Highlight Style Tokens */
  --htdr-highlight-bg: rgba(252, 196, 25, 0.3);
  --htdr-highlight-border-bottom: 2px solid var(--oc-yellow-6);

  /* --- Semantic Theme Tokens: Light Mode (Default) --- */
  color-scheme: light;
  --htdr-bg-canvas: var(--htdr-taupe-50);
  --htdr-bg-overlay: rgba(250, 249, 248, 0.96);
  --htdr-bg-surface: var(--oc-white);
  --htdr-bg-subtle: var(--htdr-taupe-100);
  --htdr-bg-surface-hover: var(--htdr-taupe-200);
  --htdr-border: var(--htdr-taupe-300);
  --htdr-shadow-sm: 0 2px 8px rgba(36, 32, 30, 0.1), 0 1px 2px rgba(36, 32, 30, 0.06);
  --htdr-shadow-md: 0 8px 24px rgba(36, 32, 30, 0.14), 0 2px 6px rgba(36, 32, 30, 0.08);
  --htdr-shadow-drawer: -2px 0 12px rgba(36, 32, 30, 0.1);
  --htdr-shadow-drawer-left: 2px 0 12px rgba(36, 32, 30, 0.1);

  /* Text Hierarchy (WCAG AA >= 4.5:1 verified against surfaces) */
  --htdr-text-primary: var(--htdr-taupe-900);
  --htdr-text-muted: var(--htdr-taupe-700);
  --htdr-text-dim: var(--htdr-taupe-600);

  /* Actions & Status (htdr-taupe earthy accent, oc-blue hyperlinks, oc-green success) */
  --htdr-accent-primary: var(--htdr-taupe-250);
  --htdr-accent-hover: var(--htdr-taupe-350);
  --htdr-accent-text: var(--htdr-taupe-925);
  --htdr-accent-border: var(--htdr-taupe-400);
  --htdr-accent-subtle: rgba(150, 134, 126, 0.16);
  --htdr-link: var(--oc-blue-8);
  --htdr-focus-ring: var(--htdr-taupe-650);

  --htdr-status-success: var(--oc-green-8);
  --htdr-status-warning: var(--oc-orange-8);
  --htdr-status-danger: var(--oc-red-8);
  --htdr-danger-subtle: rgba(224, 49, 49, 0.12);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]),
  :host(:not([data-theme="light"])) {
    color-scheme: dark;
    --htdr-bg-canvas: var(--htdr-taupe-950);
    --htdr-bg-overlay: rgba(36, 32, 31, 0.96);
    --htdr-bg-surface: #24201f;
    --htdr-bg-subtle: var(--htdr-taupe-800);
    --htdr-bg-surface-hover: var(--htdr-taupe-750);
    --htdr-border: rgba(232, 227, 223, 0.14);
    --htdr-shadow-sm: 0 4px 12px rgba(0, 0, 0, 0.32);
    --htdr-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.42);
    --htdr-shadow-drawer: -2px 0 12px rgba(0, 0, 0, 0.28);
    --htdr-shadow-drawer-left: 2px 0 12px rgba(0, 0, 0, 0.28);

    --htdr-text-primary: #f3f0ee;
    --htdr-text-muted: var(--htdr-taupe-450);
    --htdr-text-dim: var(--htdr-taupe-550);

    --htdr-accent-primary: var(--htdr-taupe-350);
    --htdr-accent-hover: var(--htdr-taupe-250);
    --htdr-accent-text: var(--htdr-taupe-925);
    --htdr-accent-border: transparent;
    --htdr-accent-subtle: rgba(196, 181, 173, 0.16);
    --htdr-link: var(--oc-blue-4);
    --htdr-focus-ring: var(--htdr-taupe-450);

    --htdr-status-success: var(--oc-green-5);
    --htdr-status-warning: var(--oc-yellow-5);
    --htdr-status-danger: var(--oc-red-5);
    --htdr-danger-subtle: rgba(255, 107, 107, 0.16);
  }
}

:root[data-theme="dark"],
:host([data-theme="dark"]) {
  color-scheme: dark;
  --htdr-bg-canvas: var(--htdr-taupe-950);
  --htdr-bg-overlay: rgba(36, 32, 31, 0.96);
  --htdr-bg-surface: #24201f;
  --htdr-bg-subtle: var(--htdr-taupe-800);
  --htdr-bg-surface-hover: var(--htdr-taupe-750);
  --htdr-border: rgba(232, 227, 223, 0.14);
  --htdr-shadow-sm: 0 4px 12px rgba(0, 0, 0, 0.32);
  --htdr-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.42);
  --htdr-shadow-drawer: -2px 0 12px rgba(0, 0, 0, 0.28);
  --htdr-shadow-drawer-left: 2px 0 12px rgba(0, 0, 0, 0.28);

  --htdr-text-primary: #f3f0ee;
  --htdr-text-muted: var(--htdr-taupe-450);
  --htdr-text-dim: var(--htdr-taupe-550);

  --htdr-accent-primary: var(--htdr-taupe-350);
  --htdr-accent-hover: var(--htdr-taupe-250);
  --htdr-accent-text: var(--htdr-taupe-925);
  --htdr-accent-border: transparent;
  --htdr-accent-subtle: rgba(196, 181, 173, 0.16);
  --htdr-link: var(--oc-blue-4);
  --htdr-focus-ring: var(--htdr-taupe-450);

  --htdr-status-success: var(--oc-green-5);
  --htdr-status-warning: var(--oc-yellow-5);
  --htdr-status-danger: var(--oc-red-5);
  --htdr-danger-subtle: rgba(255, 107, 107, 0.16);
}
`

/**
 * Shared Accessibility & UI Primitive Reset CSS.
 */
export const A11Y_BASELINE_CSS = `
*,
*::before,
*::after {
  box-sizing: border-box;
}

:focus-visible {
  outline: 2px solid var(--htdr-focus-ring);
  outline-offset: 2px;
}

/* Shared Primitive Classes */
.htdr-btn {
  font-family: var(--htdr-font-sans);
  font-size: var(--htdr-font-size-sm);
  font-weight: 500;
  line-height: var(--htdr-line-height-tight);
  border-radius: var(--htdr-radius-sm);
  padding: 5px 10px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid transparent;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
  text-decoration: none;
  user-select: none;
}

.htdr-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.htdr-btn-primary {
  background: var(--htdr-accent-primary);
  color: var(--htdr-accent-text);
  border-color: var(--htdr-accent-border);
}

.htdr-btn-primary:hover:not(:disabled) {
  background: var(--htdr-accent-hover);
}

.htdr-btn-secondary {
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border-color: var(--htdr-border);
}

.htdr-btn-secondary:hover:not(:disabled) {
  background: var(--htdr-bg-surface-hover);
}

.htdr-btn-ghost {
  background: transparent;
  color: var(--htdr-text-muted);
  border-color: transparent;
}

.htdr-btn-ghost:hover:not(:disabled) {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}

.htdr-btn-danger {
  background: transparent;
  color: var(--htdr-status-danger);
  border-color: var(--htdr-border);
}

.htdr-btn-danger:hover:not(:disabled) {
  background: var(--htdr-danger-subtle);
  border-color: var(--htdr-status-danger);
}

.htdr-icon-btn {
  background: transparent;
  border: none;
  padding: 5px;
  border-radius: var(--htdr-radius-sm);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--htdr-text-muted);
  text-decoration: none;
  transition: color 0.12s ease, background 0.12s ease;
}

.htdr-icon-btn:hover:not(:disabled) {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}

.htdr-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--htdr-font-size-2xs);
  font-family: var(--htdr-font-mono);
  background: var(--htdr-bg-subtle);
  color: var(--htdr-text-muted);
  padding: 1px 6px;
  border-radius: var(--htdr-radius-pill);
  border: 1px solid var(--htdr-border);
}

.htdr-input {
  width: 100%;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-sm);
  padding: 6px 9px;
  font-family: var(--htdr-font-sans);
  font-size: var(--htdr-font-size-sm);
  line-height: var(--htdr-line-height-tight);
}

.htdr-input::placeholder {
  color: var(--htdr-text-dim);
}

.htdr-input:focus,
.htdr-input:focus-visible {
  outline: 2px solid var(--htdr-focus-ring);
  outline-offset: -1px;
  border-color: var(--htdr-focus-ring);
}

/* Reusable Segmented Theme Slider Primitive */
.htdr-theme-slider {
  display: inline-flex;
  align-items: center;
  background: var(--htdr-bg-subtle);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-pill);
  padding: 2px;
  gap: 2px;
  height: 32px;
  box-sizing: border-box;
}

.htdr-theme-btn {
  appearance: none;
  background: transparent;
  border: none;
  border-radius: var(--htdr-radius-pill);
  width: 26px;
  height: 26px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--htdr-text-muted);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.htdr-theme-btn:hover {
  color: var(--htdr-text-primary);
}

.htdr-theme-btn:focus-visible {
  outline: 2px solid var(--htdr-focus-ring);
  outline-offset: -1px;
}

.htdr-theme-btn[aria-checked="true"],
.htdr-theme-btn.active {
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`

/**
 * Applies a theme mode ("system" | "light" | "dark") to a DOM element (such as
 * `document.documentElement` or a Shadow DOM host element).
 */
export function applyThemeToElement(el: Element | null | undefined, mode: ThemeMode): void {
  if (!el) return
  if (mode === "light" || mode === "dark") {
    el.setAttribute("data-theme", mode)
  } else {
    el.removeAttribute("data-theme")
  }
}
