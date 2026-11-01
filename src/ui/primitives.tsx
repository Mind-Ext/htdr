/**
 * Shared Preact UI primitives for htdr reader overlays and standalone web pages (`/`, `/settings`, `/init`).
 */

import type { ComponentChildren, JSX } from "preact"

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
