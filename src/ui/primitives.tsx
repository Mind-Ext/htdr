/**
 * Shared Preact UI primitives for htdr reader overlays and standalone web pages (`/`, `/settings`, `/init`).
 */

import type { ComponentChildren, JSX } from "preact"
import {
  MonitorIcon,
  MoonIcon,
  SunIcon,
  MONITOR_ICON_SVG,
  MOON_ICON_SVG,
  SUN_ICON_SVG,
} from "./icons.tsx"
import type { ThemeMode } from "./tokens.ts"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger"

export interface ButtonProps extends Omit<JSX.HTMLAttributes<HTMLButtonElement>, "class"> {
  variant?: ButtonVariant
  class?: string
  children?: ComponentChildren
  type?: "button" | "submit" | "reset"
  disabled?: boolean
}

export function Button({
  variant = "secondary",
  class: cls,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const variantClass = `htdr-btn htdr-btn-${variant}`
  return (
    <button type={type} class={cls ? `${variantClass} ${cls}` : variantClass} {...rest}>
      {children}
    </button>
  )
}

export interface IconButtonProps extends Omit<JSX.HTMLAttributes<HTMLButtonElement>, "class"> {
  label: string
  class?: string
  children?: ComponentChildren
  type?: "button" | "submit" | "reset"
  disabled?: boolean
}

export function IconButton({
  label,
  title,
  class: cls,
  type = "button",
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      class={cls ? `htdr-icon-btn ${cls}` : "htdr-icon-btn"}
      title={title ?? label}
      aria-label={label}
      {...rest}
    >
      {children}
    </button>
  )
}

export interface BadgeProps {
  children?: ComponentChildren
  class?: string
  title?: string
}

export function Badge({ children, class: cls, title }: BadgeProps) {
  return (
    <span class={cls ? `htdr-badge ${cls}` : "htdr-badge"} title={title}>
      {children}
    </span>
  )
}

export interface SearchInputProps extends Omit<JSX.HTMLAttributes<HTMLInputElement>, "class"> {
  value?: string
  placeholder?: string
  label?: string
  class?: string
}

export function SearchInput({
  value,
  placeholder = "Search...",
  label = "Search",
  class: cls,
  ...rest
}: SearchInputProps) {
  return (
    <input
      type="search"
      class={cls ? `htdr-input htdr-search-input ${cls}` : "htdr-input htdr-search-input"}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      {...rest}
    />
  )
}

export interface ThemeToggleProps {
  currentTheme?: ThemeMode
  onChange?: (theme: ThemeMode) => void
  class?: string
}

export function ThemeToggle({ currentTheme = "system", onChange, class: cls }: ThemeToggleProps) {
  const containerClass = cls ? `htdr-theme-slider ${cls}` : "htdr-theme-slider"

  return (
    <div class={containerClass} role="radiogroup" aria-label="Theme mode">
      <button
        type="button"
        class={`htdr-theme-btn${currentTheme === "light" ? " active" : ""}`}
        data-theme-val="light"
        role="radio"
        aria-checked={currentTheme === "light"}
        title="Light theme"
        aria-label="Light theme"
        onClick={() => onChange?.("light")}
      >
        <SunIcon size={14} />
      </button>
      <button
        type="button"
        class={`htdr-theme-btn${currentTheme === "system" ? " active" : ""}`}
        data-theme-val="system"
        role="radio"
        aria-checked={currentTheme === "system"}
        title="System theme"
        aria-label="System theme"
        onClick={() => onChange?.("system")}
      >
        <MonitorIcon size={14} />
      </button>
      <button
        type="button"
        class={`htdr-theme-btn${currentTheme === "dark" ? " active" : ""}`}
        data-theme-val="dark"
        role="radio"
        aria-checked={currentTheme === "dark"}
        title="Dark theme"
        aria-label="Dark theme"
        onClick={() => onChange?.("dark")}
      >
        <MoonIcon size={14} />
      </button>
    </div>
  )
}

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
