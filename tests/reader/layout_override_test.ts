// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vitest"
import {
  HOST_LAYOUT_CSS,
  LAYOUT_OVERRIDE_STYLE_ID,
  MOBILE_OVERFLOW_CSS,
  applyLayoutOverride,
  extractHostname,
  resolveHostLayoutCss,
} from "../../src/reader/layout_override.ts"

function mockRect(left: number, width: number, height = 800): DOMRect {
  return {
    left,
    right: left + width,
    top: 0,
    bottom: height,
    width,
    height,
    x: left,
    y: 0,
    toJSON: () => ({}),
  }
}

describe("reader layout overrides", () => {
  afterEach(() => {
    document.head.innerHTML = ""
    document.body.innerHTML = ""
    vi.restoreAllMocks()
  })

  test("extractHostname and resolveHostLayoutCss match exact and subdomain hosts", () => {
    expect(extractHostname("https://www.nature.com/articles/s41467-020-19632-w")).toBe(
      "www.nature.com",
    )
    expect(extractHostname("not-a-url")).toBe("")

    expect(resolveHostLayoutCss("www.nature.com")).toBe(HOST_LAYOUT_CSS["nature.com"])
    expect(resolveHostLayoutCss("nature.com")).toBe(HOST_LAYOUT_CSS["nature.com"])
    expect(resolveHostLayoutCss("journals.plos.org")).toBe(HOST_LAYOUT_CSS["journals.plos.org"])
    expect(resolveHostLayoutCss("unknown.example.org")).toBeNull()
  })

  test("injects hardcoded per-host CSS override and stays idempotent", () => {
    const article = document.createElement("article")
    document.body.appendChild(article)

    const appliedFirst = applyLayoutOverride(document, article, {
      sourceUrl: "https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1010350",
    })
    const appliedSecond = applyLayoutOverride(document, article, {
      sourceUrl: "https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1010350",
    })

    expect(appliedFirst).toBe(true)
    expect(appliedSecond).toBe(false)

    const styles = document.querySelectorAll(`#${LAYOUT_OVERRIDE_STYLE_ID}`)
    expect(styles).toHaveLength(1)
    expect(styles[0].textContent).toContain("div.article-content")
    expect(styles[0].textContent).toContain("float: none !important")
    expect(styles[0].textContent).toContain(MOBILE_OVERFLOW_CSS.trim())

    const vp = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    expect(vp).not.toBeNull()
    expect(vp?.content).toBe("width=device-width, initial-scale=1")
    expect(vp?.getAttribute("data-htdr-injected")).toBe("true")
  })

  test("preserves existing viewport meta tag when already present", () => {
    const existing = document.createElement("meta")
    existing.name = "viewport"
    existing.content = "width=device-width, initial-scale=1.0"
    document.head.appendChild(existing)

    const main = document.createElement("main")
    document.body.appendChild(main)

    expect(
      applyLayoutOverride(document, main, {
        sourceUrl: "https://www.nature.com/articles/s41467-020-19632-w",
      }),
    ).toBe(true)

    const metas = document.querySelectorAll('meta[name="viewport"]')
    expect(metas).toHaveLength(1)
    expect((metas[0] as HTMLMetaElement).content).toBe("width=device-width, initial-scale=1.0")
  })

  test("generic fallback centers a narrow off-center container and collapses flex/grid parent", () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      value: 1440,
      configurable: true,
    })
    const wrapper = document.createElement("div")
    const article = document.createElement("article")
    wrapper.appendChild(article)
    document.body.appendChild(wrapper)

    wrapper.getBoundingClientRect = () => mockRect(100, 1240, 1000)
    article.getBoundingClientRect = () => mockRect(100, 720, 1000)

    const origGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      if (el === wrapper) {
        return { ...origGetComputedStyle(el), display: "flex", visibility: "visible" }
      }
      if (el === article) {
        return {
          ...origGetComputedStyle(el),
          display: "block",
          float: "none",
          visibility: "visible",
        }
      }
      return origGetComputedStyle(el)
    })

    const applied = applyLayoutOverride(document, article, {
      sourceUrl: "https://unknown-journal.example.com/paper/1",
    })

    expect(applied).toBe(true)
    expect(article.getAttribute("data-htdr-layout-target")).toBe("true")
    expect(wrapper.getAttribute("data-htdr-layout-parent")).toBe("true")
    expect(document.getElementById(LAYOUT_OVERRIDE_STYLE_ID)?.textContent).toContain(
      '[data-htdr-layout-target="true"]',
    )
  })

  test("generic fallback targets a single floated inner column inside a full-width container", () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      value: 1440,
      configurable: true,
    })
    const main = document.createElement("main")
    const col = document.createElement("div")
    main.appendChild(col)
    document.body.appendChild(main)

    main.getBoundingClientRect = () => mockRect(0, 1440, 1000)
    col.getBoundingClientRect = () => mockRect(120, 680, 1000)

    const origGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      if (el === main) {
        return { ...origGetComputedStyle(el), display: "grid", visibility: "visible" }
      }
      if (el === col) {
        return {
          ...origGetComputedStyle(el),
          display: "block",
          float: "left",
          visibility: "visible",
        }
      }
      return origGetComputedStyle(el)
    })

    const applied = applyLayoutOverride(document, main, {
      sourceUrl: "https://unknown-journal.example.com/paper/2",
    })

    expect(applied).toBe(true)
    expect(col.getAttribute("data-htdr-layout-target")).toBe("true")
    expect(main.getAttribute("data-htdr-layout-parent")).toBe("true")
  })

  test("generic fallback caps overly wide containers and leaves centered readable containers untouched", () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      value: 1440,
      configurable: true,
    })

    const centered = document.createElement("article")
    document.body.appendChild(centered)
    centered.getBoundingClientRect = () => mockRect(320, 800, 1000)

    expect(
      applyLayoutOverride(document, centered, {
        sourceUrl: "https://unknown-journal.example.com/paper/3",
      }),
    ).toBe(false)
    expect(centered.hasAttribute("data-htdr-layout-target")).toBe(false)

    const wide = document.createElement("article")
    document.body.appendChild(wide)
    wide.getBoundingClientRect = () => mockRect(120, 1200, 1000)

    expect(
      applyLayoutOverride(document, wide, {
        sourceUrl: "https://unknown-journal.example.com/paper/4",
      }),
    ).toBe(true)
    expect(wide.getAttribute("data-htdr-layout-target")).toBe("true")
  })

  test("generic fallback triggers on narrow viewport horizontal overflow", () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      value: 390,
      configurable: true,
    })
    Object.defineProperty(document.documentElement, "scrollWidth", {
      value: 580,
      configurable: true,
    })

    const article = document.createElement("article")
    document.body.appendChild(article)
    article.getBoundingClientRect = () => mockRect(0, 390, 1000)

    expect(
      applyLayoutOverride(document, article, {
        sourceUrl: "https://unknown-journal.example.com/paper/5",
      }),
    ).toBe(true)
    expect(article.getAttribute("data-htdr-layout-target")).toBe("true")
    expect(document.getElementById(LAYOUT_OVERRIDE_STYLE_ID)?.textContent).toContain(
      "@media (max-width: 768px)",
    )
  })
})
