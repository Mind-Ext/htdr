// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vitest"
import {
  AUTO_PRUNED_ATTR,
  LAYOUT_OVERRIDE_STYLE_ID,
  MOBILE_OVERFLOW_CSS,
  applyLayoutOverride,
  extractHostname,
  getLayoutOverrideConfig,
  removeLayoutOverride,
  resolveHostLayoutCss,
} from "../../src/reader/layout_override.ts"
import { parseDocumentOutline } from "../../src/reader/state.ts"
import { builtInStyleCss } from "../../src/shared/site_layouts.ts"
import { DEFAULT_SETTINGS } from "../../src/shared/settings.ts"
import { createLayoutControls } from "../../src/reader/layout_controls.ts"

const automaticFallback = { css: null, automaticFallback: true }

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
    removeLayoutOverride(document)
    document.head.innerHTML = ""
    document.body.innerHTML = ""
    vi.restoreAllMocks()
  })

  test("extractHostname and resolveHostLayoutCss match exact and subdomain hosts", () => {
    expect(extractHostname("https://www.nature.com/articles/s41467-020-19632-w")).toBe(
      "www.nature.com",
    )
    expect(extractHostname("not-a-url")).toBe("")

    expect(resolveHostLayoutCss("www.nature.com")).toBe(builtInStyleCss("nature.com"))
    expect(resolveHostLayoutCss("nature.com")).toBe(builtInStyleCss("nature.com"))
    expect(resolveHostLayoutCss("journals.plos.org")).toBe(builtInStyleCss("journals.plos.org"))
    expect(resolveHostLayoutCss("www.medrxiv.org")).toBe(builtInStyleCss("biorxiv.org"))
    expect(resolveHostLayoutCss("www.biorxiv.org")).toBe(builtInStyleCss("biorxiv.org"))
    expect(resolveHostLayoutCss("unknown.example.org")).toBeNull()
  })

  test("compares the matching host within each layout rule", () => {
    const css = "main { width: 100% }"
    const rules = [
      { host: "example.org, a-very-long.example.com", styleCss: css },
      { host: "journal.example.org", styleCss: "main { width: 90% }" },
    ]
    expect(resolveHostLayoutCss("journal.example.org", rules)).toBe(rules[1].styleCss)
    expect(resolveHostLayoutCss("a-very-long.example.com", rules)).toBe(css)
    expect(resolveHostLayoutCss("notexample.org", rules)).toBeNull()
  })

  test.each([
    ["pmc.ncbi.nlm.nih.gov", ".pmc-wm"],
    ["elifesciences.org", ".wrapper--content-with-header-and-aside"],
    ["academic.oup.com", "#ContentColumn"],
    ["journals.sagepub.com", "#bodymatter"],
    ["direct.mit.edu", ".page-column-wrap.article-browse_content"],
    ["www.tandfonline.com", ".publicationContentBody"],
    ["www.cambridge.org", "#supplementary-materials-tab"],
    ["www.frontiersin.org", "main.ArticleDetailsV4__main"],
    ["www.annualreviews.org", "#referenceContainer"],
    ["journals.aps.org", "#article-page-wrapper"],
  ])("resolves the publisher layout for %s in site-rules mode", (host, selector) => {
    const config = getLayoutOverrideConfig(
      `https://${host}/article`,
      "site-rules",
      DEFAULT_SETTINGS.pruneRules,
    )
    expect(config.css).toContain(selector)
    expect(config.css).toContain("var(--htdr-col-width, 820px)")
    expect(config.automaticFallback).toBe(false)
  })

  test("injects built-in per-host CSS override and stays idempotent", () => {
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

  test("uses enabled site rules by specificity, then allows a fallback according to the reader setting", () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.pruneRules.push(
      {
        name: "Nature custom",
        host: "nature.com",
        selectors: [],
        enabled: false,
        styleCss: "article { color: red }",
      },
      {
        name: "Nature subsite",
        host: "www.nature.com",
        selectors: [],
        enabled: true,
        styleEnabled: false,
        styleCss: "article { color: blue }",
      },
    )
    const url = "https://www.nature.com/article"
    expect(getLayoutOverrideConfig(url, "site-rules", settings.pruneRules)).toEqual({
      css: "article { color: red }",
      automaticFallback: false,
    })
    expect(getLayoutOverrideConfig(url, "never", settings.pruneRules)).toEqual({
      css: null,
      automaticFallback: false,
    })
    const builtIn = settings.pruneRules.find((rule) => rule.host === "nature.com")!
    expect(resolveHostLayoutCss("www.nature.com", [settings.pruneRules.at(-2)!, builtIn])).toBe(
      "article { color: red }",
    )
    builtIn.styleEnabled = false
    settings.pruneRules.at(-2)!.styleEnabled = false
    expect(getLayoutOverrideConfig(url, "site-rules", settings.pruneRules)).toEqual({
      css: null,
      automaticFallback: false,
    })
    expect(getLayoutOverrideConfig(url, "automatic-fallback", settings.pruneRules)).toEqual({
      css: null,
      automaticFallback: true,
    })
  })

  test("remembers a manual choice per saved article and resets to the Reader setting", () => {
    const values = new Map<string, string>()
    vi.spyOn(window, "localStorage", "get").mockReturnValue({
      get length() {
        return values.size
      },
      clear: () => values.clear(),
      key: (index) => [...values.keys()][index] ?? null,
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value)
      },
      removeItem: (key) => {
        values.delete(key)
      },
    })
    const article = document.createElement("article")
    document.body.appendChild(article)
    const url = "https://www.nature.com/article"
    const settings = { ...DEFAULT_SETTINGS, styleOverrideMode: "never" as const }
    const changes = vi.fn()
    const controls = createLayoutControls(document, article, url, "article-1", changes)
    controls.updateSettings(settings)
    expect(controls.state.value.active).toBe(false)
    controls.toggle()
    expect(controls.state.value).toMatchObject({ active: true, hasPreference: true })
    expect(changes).toHaveBeenCalledTimes(1)
    expect(document.querySelector('meta[name="viewport"]')).not.toBeNull()
    removeLayoutOverride(document)

    const other = createLayoutControls(document, article, url, "article-2", changes)
    other.updateSettings(settings)
    expect(other.state.value).toMatchObject({ active: false, hasPreference: false })

    const reopened = createLayoutControls(document, article, url, "article-1", changes)
    reopened.updateSettings(settings)
    expect(reopened.state.value).toMatchObject({ active: true, hasPreference: true })
    const unrelated = { ...settings, theme: "dark" }
    reopened.updateSettings(unrelated)
    expect(changes).toHaveBeenCalledTimes(2)
    reopened.toggle()
    expect(reopened.state.value).toMatchObject({ active: false, hasPreference: true })
    expect(document.getElementById(LAYOUT_OVERRIDE_STYLE_ID)).toBeNull()
    expect(document.querySelector('meta[name="viewport"]')).not.toBeNull()
    reopened.updateSettings(DEFAULT_SETTINGS)
    expect(reopened.state.value.active).toBe(false)
    reopened.reset()
    expect(reopened.state.value).toMatchObject({ active: true, hasPreference: false })
    expect(values.has("htdr:style-override:article-1")).toBe(false)
  })

  test("always shows style controls and applies readability fallback on demand even in never/site-rules modes", () => {
    document.body.innerHTML = `
      <header class="site-header"><nav><a href="/">Home</a><a href="/a">Archive</a><a href="/b">About</a><a href="/c">Help</a></nav></header>
      <div class="page-grid">
        <aside class="site-sidebar"><h2>Related links</h2><a href="/x">Other paper</a></aside>
        <main class="paper-shell">
          <div class="masthead"><h1>A Study of Inverted Readability</h1><p class="authors">Jane Doe</p></div>
          <article class="paper-body">
            <h2>Introduction</h2>
            <p>This is a detailed scientific paper exploring how inverted readability pruning preserves publisher stylesheets, mathematical typesetting, and structural semantics across diverse academic publishers without destructive DOM edits.</p>
            <p>By anchoring the primary heading and keeping the ancestor spine intact, layout overrides and citation styles continue to apply while headers, navigation bars, sidebars, and footers are cleanly hidden.</p>
            <h2>Results</h2>
            <p>Across multiple publisher layouts, keeping outer spines intact prevents accidental removal of supplementary links, author notes, and figures while remaining completely reversible at read time.</p>
          </article>
        </main>
      </div>
      <footer class="site-footer">Copyright 2026</footer>
    `
    const article = document.querySelector<HTMLElement>("article")!
    const controls = createLayoutControls(
      document,
      article,
      "https://example.org/paper",
      null,
      vi.fn(),
    )

    // In "never" mode: button is visible, inactive initially, and clicking applies Readability fallback
    controls.updateSettings({ ...DEFAULT_SETTINGS, styleOverrideMode: "never" })
    expect(controls.state.value).toMatchObject({ visible: true, active: false, noFixFound: false })
    controls.toggle()
    expect(controls.state.value).toMatchObject({ visible: true, active: true, noFixFound: false })
    expect(document.querySelector(".site-header")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    expect(document.querySelector(".site-sidebar")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    expect(document.querySelector(".site-footer")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    expect(document.querySelector(".masthead")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    expect(article.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)

    // Toggling off restores all attributes cleanly
    controls.toggle()
    expect(controls.state.value).toMatchObject({ visible: true, active: false })
    expect(document.querySelector(".site-header")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)

    // In "site-rules" mode: inactive initially on unknown site, clicking applies Readability fallback
    controls.reset()
    controls.updateSettings({ ...DEFAULT_SETTINGS, styleOverrideMode: "site-rules" })
    expect(controls.state.value).toMatchObject({ visible: true, active: false })
    controls.toggle()
    expect(controls.state.value).toMatchObject({ visible: true, active: true })
  })

  test("reports noFixFound when manual toggle finds neither readability content nor generic layout fix", () => {
    const article = document.createElement("article")
    document.body.appendChild(article)
    const controls = createLayoutControls(
      document,
      article,
      "https://example.org/empty",
      null,
      vi.fn(),
    )
    controls.updateSettings({ ...DEFAULT_SETTINGS, styleOverrideMode: "site-rules" })
    expect(controls.state.value).toMatchObject({ visible: true, active: false, noFixFound: false })
    controls.toggle()
    expect(controls.state.value).toMatchObject({ visible: true, active: false, noFixFound: true })
  })

  test("readability fallback hides outer chrome, preserves SVG sprites, hides dropped inner aside, and excludes pruned headings from outline", () => {
    document.body.innerHTML = `
      <header id="top-nav"><h2>Site Menu</h2><nav><a href="/">Home</a><a href="/1">One</a><a href="/2">Two</a><a href="/3">Three</a></nav></header>
      <div id="grid-shell">
        <main id="content-main">
          <div class="title-block"><h1>Neural Scaling Laws</h1><p>Alice Smith</p></div>
          <div class="article-body">
            <aside class="inner-aside"><h2>Share</h2><a href="#share">Share</a><a href="#cite">Cite</a></aside>
            <section id="sec-1">
              <h2>Methods</h2>
              <p>We evaluate empirical scaling behavior across a wide range of architectures, dataset sizes, and training budgets to characterize predictable power-law relationships in model performance.</p>
              <p>All measurements are repeated across multiple random seeds and verified against held-out validation splits to ensure statistical robustness and reproducibility.</p>
            </section>
            <section id="sec-2">
              <h2>Discussion</h2>
              <p>These findings demonstrate that compute-optimal allocation balances parameter count and token volume, offering practical guidance for resource-constrained academic laboratories.</p>
            </section>
          </div>
        </main>
        <aside id="right-rail"><h2>Recommended</h2><a href="/rec">Other Article</a></aside>
      </div>
      <footer id="site-footer">
        <svg><defs><symbol id="icon-mail"><path d="M0 0h10v10z"/></symbol></defs></svg>
        <p>Footer links</p>
      </footer>
    `
    const main = document.getElementById("content-main")!
    const gridShell = document.getElementById("grid-shell")!
    const origGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      if (el === gridShell) {
        return { ...origGetComputedStyle(el), display: "grid", visibility: "visible" }
      }
      return origGetComputedStyle(el)
    })

    const applied = applyLayoutOverride(document, main, {
      config: automaticFallback,
    })

    expect(applied).toBe(true)
    expect(document.getElementById("top-nav")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    expect(document.getElementById("right-rail")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    // Footer contains an SVG sprite <symbol>, so it is visually hidden with "sprite" while non-sprite children get display:none
    expect(document.getElementById("site-footer")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("sprite")
    expect(document.querySelector("#site-footer p")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    // Inner dropped <aside> inside the kept container is hidden
    expect(document.querySelector(".inner-aside")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    // Masthead and article sections remain untouched
    expect(document.querySelector(".title-block")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    expect(document.getElementById("sec-1")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    expect(document.getElementById("sec-2")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    // Layout target & collapsed grid wrapper are marked
    expect(main.getAttribute("data-htdr-layout-target")).toBe("true")
    expect(gridShell.getAttribute("data-htdr-layout-wrapper")).toBe("true")

    // Outline excludes headings inside auto-pruned chrome
    const outline = parseDocumentOutline(document.body, { pageTitle: "Neural Scaling Laws" })
    const titles = outline.map((node) => node.text)
    expect(titles).toEqual(["Methods", "Discussion"])

    // Undo cleanly restores all markers
    expect(removeLayoutOverride(document)).toBe(true)
    expect(document.querySelectorAll(`[${AUTO_PRUNED_ATTR}]`)).toHaveLength(0)
    expect(main.hasAttribute("data-htdr-layout-target")).toBe(false)
    expect(gridShell.hasAttribute("data-htdr-layout-wrapper")).toBe(false)
  })

  test("readability preserves Recogito highlight layer across toggles, sibling abstract/references, and academic asides", () => {
    document.body.innerHTML = `
      <header class="site-chrome"><nav><a href="/">Home</a><a href="/a">A</a><a href="/b">B</a><a href="/c">C</a></nav></header>
      <article id="paper">
        <header class="paper-masthead">
          <h1>Quantum Error Correction</h1>
          <aside class="author-notes"><p>Equal contribution. Correspondence: alice@example.org</p></aside>
        </header>
        <section class="abstract">
          <h2>Abstract</h2>
          <p>Short abstract summary of our fault-tolerant threshold results.</p>
        </section>
        <div class="paper-body">
          <h2>Introduction</h2>
          <p>Fault-tolerant quantum computation relies on encoding logical qubits into redundant physical qubits using stabilizer codes that detect and correct local errors without disturbing encoded quantum information.</p>
          <p>Recent experimental demonstrations have crossed below-threshold scaling regimes, motivating practical decoding algorithms that operate within stringent cryogenic latency budgets across large surface-code lattices.</p>
          <aside role="doc-footnote" id="fn1"><p><sup>1</sup> See supplementary derivation <a href="#ref1">[1]</a>.</p></aside>
          <aside class="share-widget"><a href="#share">Share on X</a><a href="#email">Email</a></aside>
        </div>
        <section class="references">
          <h2>References</h2>
          <ol>
            <li id="ref1"><a href="https://example.org/1">Kitaev, 2003</a></li>
            <li><a href="https://example.org/2">Fowler et al., 2012</a></li>
            <li><a href="https://example.org/3">Google Quantum AI, 2023</a></li>
          </ol>
        </section>
      </article>
      <footer class="site-footer">Legal</footer>
    `
    const article = document.getElementById("paper")!
    const controls = createLayoutControls(
      document,
      article,
      "https://example.org/qec",
      null,
      vi.fn(),
    )

    controls.updateSettings(DEFAULT_SETTINGS)
    expect(controls.state.value.active).toBe(true)

    // Simulate createTextAnnotator appending .r6o-span-highlight-layer after initial layout pass
    const highlightLayer = document.createElement("div")
    highlightLayer.className = "r6o-span-highlight-layer"
    article.appendChild(highlightLayer)

    // Toggle off and back on — highlight layer must stay unpruned
    controls.toggle()
    expect(controls.state.value.active).toBe(false)
    controls.toggle()
    expect(controls.state.value.active).toBe(true)

    expect(highlightLayer.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    // Sibling abstract & references inside <article> remain visible
    expect(document.querySelector(".abstract")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    expect(document.querySelector(".references")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    // Masthead author notes and DPUB doc-footnote remain visible, while share-widget aside is hidden
    expect(document.querySelector(".author-notes")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    expect(document.getElementById("fn1")?.hasAttribute(AUTO_PRUNED_ATTR)).toBe(false)
    expect(document.querySelector(".share-widget")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    // Outer site chrome is hidden
    expect(document.querySelector(".site-chrome")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
    expect(document.querySelector(".site-footer")?.getAttribute(AUTO_PRUNED_ATTR)).toBe("true")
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
      config: automaticFallback,
    })

    expect(applied).toBe(true)
    expect(article.getAttribute("data-htdr-layout-target")).toBe("true")
    expect(wrapper.getAttribute("data-htdr-layout-parent")).toBe("true")
    expect(document.getElementById(LAYOUT_OVERRIDE_STYLE_ID)?.textContent).toContain(
      '[data-htdr-layout-target="true"]',
    )
    expect(removeLayoutOverride(document)).toBe(true)
    expect(article.hasAttribute("data-htdr-layout-target")).toBe(false)
    expect(wrapper.hasAttribute("data-htdr-layout-parent")).toBe(false)
    expect(document.getElementById(LAYOUT_OVERRIDE_STYLE_ID)).toBeNull()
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
      config: automaticFallback,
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
        config: automaticFallback,
      }),
    ).toBe(false)
    expect(centered.hasAttribute("data-htdr-layout-target")).toBe(false)

    const wide = document.createElement("article")
    document.body.appendChild(wide)
    wide.getBoundingClientRect = () => mockRect(120, 1200, 1000)

    expect(
      applyLayoutOverride(document, wide, {
        config: automaticFallback,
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
        config: automaticFallback,
      }),
    ).toBe(true)
    expect(article.getAttribute("data-htdr-layout-target")).toBe("true")
    expect(document.getElementById(LAYOUT_OVERRIDE_STYLE_ID)?.textContent).toContain(
      "@media (max-width: 768px)",
    )
  })
})
