// @vitest-environment happy-dom
import { h, render } from "preact"
import { expect, test, vi } from "vitest"
import {
  Badge,
  Button,
  IconButton,
  renderThemeToggleHtml,
  SearchInput,
  ThemeToggle,
} from "../../src/ui/primitives.tsx"
import { DESIGN_TOKENS_CSS } from "../../src/ui/tokens.ts"

test("primitives - renderThemeToggleHtml produces accessible icon-only 3-way slider", () => {
  const htmlSystem = renderThemeToggleHtml({ currentTheme: "system" })
  expect(htmlSystem).toContain('role="radiogroup"')
  expect(htmlSystem).toContain('aria-label="Theme mode"')
  expect(htmlSystem).toContain('data-theme-val="light"')
  expect(htmlSystem).toContain('data-theme-val="system"')
  expect(htmlSystem).toContain('data-theme-val="dark"')

  // Icons and labels present
  expect(htmlSystem).toContain('title="Light theme"')
  expect(htmlSystem).toContain('title="System theme"')
  expect(htmlSystem).toContain('title="Dark theme"')
  expect(htmlSystem).toContain('aria-label="Light theme"')
  expect(htmlSystem).toContain('aria-label="System theme"')
  expect(htmlSystem).toContain('aria-label="Dark theme"')
  expect(htmlSystem).toContain("<svg")

  // For system theme, system button is active and aria-checked="true"
  expect(htmlSystem).toContain('data-theme-val="system" role="radio" aria-checked="true"')
  expect(htmlSystem).toContain('data-theme-val="light" role="radio" aria-checked="false"')

  const htmlDark = renderThemeToggleHtml({ currentTheme: "dark", class: "custom-toggle" })
  expect(htmlDark).toContain("htdr-theme-slider custom-toggle")
  expect(htmlDark).toContain('data-theme-val="dark" role="radio" aria-checked="true"')
  expect(htmlDark).toContain('data-theme-val="system" role="radio" aria-checked="false"')
})

test("primitives - ThemeToggle Preact component renders and dispatches onChange", () => {
  const container = document.createElement("div")
  document.body.appendChild(container)

  const onChange = vi.fn()
  render(h(ThemeToggle, { currentTheme: "light", onChange }), container)

  const lightBtn = container.querySelector<HTMLButtonElement>('[data-theme-val="light"]')
  const sysBtn = container.querySelector<HTMLButtonElement>('[data-theme-val="system"]')
  const darkBtn = container.querySelector<HTMLButtonElement>('[data-theme-val="dark"]')

  expect(lightBtn).not.toBeNull()
  expect(sysBtn).not.toBeNull()
  expect(darkBtn).not.toBeNull()

  expect(lightBtn?.getAttribute("aria-checked")).toStrictEqual("true")
  expect(lightBtn?.classList.contains("active")).toStrictEqual(true)
  expect(sysBtn?.getAttribute("aria-checked")).toStrictEqual("false")
  expect(darkBtn?.getAttribute("aria-checked")).toStrictEqual("false")

  // Clicking dark button triggers onChange("dark")
  darkBtn?.click()
  expect(onChange).toHaveBeenCalledWith("dark")

  // Clicking system button triggers onChange("system")
  sysBtn?.click()
  expect(onChange).toHaveBeenCalledWith("system")

  // Clean up
  render(null, container)
  container.remove()
})

test("primitives - Button, IconButton, Badge, SearchInput render standard classes", () => {
  const container = document.createElement("div")
  document.body.appendChild(container)

  render(
    h("div", null, [
      h(Button, { variant: "primary" }, "Click"),
      h(IconButton, { label: "Edit note" }, "✏"),
      h(Badge, { title: "Sample" }, "Tag"),
      h(SearchInput, { value: "test", placeholder: "Type here..." }),
    ]),
    container,
  )

  const btn = container.querySelector(".htdr-btn-primary")
  expect(btn?.textContent).toStrictEqual("Click")

  const iconBtn = container.querySelector(".htdr-icon-btn")
  expect(iconBtn?.getAttribute("aria-label")).toStrictEqual("Edit note")

  const badge = container.querySelector(".htdr-badge")
  expect(badge?.textContent).toStrictEqual("Tag")

  const searchInput = container.querySelector<HTMLInputElement>(".htdr-search-input")
  expect(searchInput?.value).toStrictEqual("test")

  render(null, container)
  container.remove()
})

test("primitives - DESIGN_TOKENS_CSS defines typography scale variables", () => {
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-2xs: 11px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-xs: 12px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-code: 12.5px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-sm: 13px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-base: 14px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-md: 16px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-lg: 18px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-xl: 20px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-font-size-2xl: 24px;")
  expect(DESIGN_TOKENS_CSS).toContain("--htdr-line-height-base: 1.55;")
})
