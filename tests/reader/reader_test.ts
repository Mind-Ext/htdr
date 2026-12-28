// @vitest-environment happy-dom
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest"

vi.hoisted(() => {
  if (typeof window !== "undefined") {
    ;(window as unknown as Record<string, unknown>).__HTDR_DISABLE_AUTO_INIT__ = true
  }
})

import {
  activeSelection,
  annotations,
  applyAnnotationBodies,
  checkDaemonHealth,
  computeRecogitoHighlightStyle,
  createFreeNoteAnnotation,
  currentDocId,
  daemonBaseUrl,
  detectDocId,
  detectLiveDaemon,
  detectPaperSurfaceTheme,
  docMetadata,
  extractAnnotationColor,
  extractNoteText,
  extractQuoteText,
  fetchInitialAnnotations,
  filteredAnnotations,
  formatAnnotationMarkdown,
  hasTextSelector,
  highlightStyleConfig,
  isBannerCollapsed,
  isDaemonOnline,
  isFreeNoteAnnotation,
  isOutlineSidebarOpen,
  isReadOnlyMode,
  isSidebarOpen,
  loadPersistedOutlineExpandedIds,
  loadPersistedOutlineSidebarOpen,
  loadPersistedOutlineSidebarWidth,
  loadPersistedSidebarWidth,
  minimapRightOffset,
  minimapTicks,
  outlineExpandedIds,
  outlineSidebarWidth,
  outlineTotalCount,
  outlineTree,
  OVERLAY_SCROLLBAR_SAFE_OFFSET,
  paperSurfaceTheme,
  parseDocumentOutline,
  readerSettings,
  resolveMinimapScrollbarOffset,
  searchQuery,
  setOutlineExpandedIds,
  setOutlineSidebarOpen,
  setOutlineSidebarWidth,
  setSidebarWidth,
  sidebarWidth,
  themeMode,
  toggleOutlineNodeExpanded,
} from "../../src/reader/state.ts"
import { initReader, READER_VERSION } from "../../src/reader/index.tsx"
import { formatBannerDate } from "../../src/reader/banner.tsx"
import {
  drawSwallowtailRibbon,
  FAVICON_RIBBON_ANNOTATED,
  FAVICON_RIBBON_UNANNOTATED,
  resetFaviconCache,
  updateFaviconBadge,
} from "../../src/reader/favicon.ts"
import type { W3CAnnotation } from "../../src/shared/types.ts"
import { DEFAULT_SETTINGS, READER_LAYOUT_SETTINGS_META } from "../../src/shared/settings.ts"

const originalLocationDesc = Object.getOwnPropertyDescriptor(window, "location")
const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(window, "localStorage")
const originalFetch = globalThis.fetch

if (typeof globalThis.requestAnimationFrame === "undefined") {
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => Number(setTimeout(cb, 16))
  globalThis.cancelAnimationFrame = (id: number) => {
    clearTimeout(id)
  }
}

beforeEach(() => {
  ;(window as unknown as Record<string, unknown>).__HTDR_DISABLE_AUTO_INIT__ = true
  annotations.value = []
  docMetadata.value = {}
  currentDocId.value = null
  activeSelection.value = null
  isSidebarOpen.value = false
  sidebarWidth.value = 300
  isOutlineSidebarOpen.value = false
  outlineSidebarWidth.value = 200
  outlineTree.value = []
  outlineExpandedIds.value = []
  isBannerCollapsed.value = false
  isReadOnlyMode.value = false
  isDaemonOnline.value = null
  daemonBaseUrl.value = "http://127.0.0.1:23742"
  searchQuery.value = ""
  highlightStyleConfig.value = { color: "yellow", mode: "fill-and-underline" }
  paperSurfaceTheme.value = null
  minimapTicks.value = []
  minimapRightOffset.value = 0
  window.__HTDR_READER_ACTIVE__ = false
  window.__HTDR_DATA__ = undefined
  resetFaviconCache()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
  document.title = ""
})

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"))
  if (originalLocationDesc) {
    Object.defineProperty(window, "location", originalLocationDesc)
  }
  if (originalLocalStorageDesc) {
    Object.defineProperty(window, "localStorage", originalLocalStorageDesc)
  }
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

afterAll(async () => {
  // Drain @recogito/text-annotator's debounced MutationObserver (150ms) + redraw (10ms) chain
  // before Happy DOM tears down requestAnimationFrame (with margin for Windows timer granularity).
  await new Promise((resolve) => setTimeout(resolve, 300))
})

test("reader - exports version and init function", () => {
  expect(READER_VERSION).toStrictEqual("0.1.0")
  expect(typeof initReader).toStrictEqual("function")
})

test("state - W3C quote, note, color extraction and markdown formatting", () => {
  const sample: W3CAnnotation = {
    "@context": "http://www.w3.org/ns/anno.jsonld",
    id: "anno-1",
    type: "Annotation",
    target: {
      selector: [
        {
          type: "TextQuoteSelector",
          exact: "Attention Is All You Need",
        },
      ],
    },
    body: [
      {
        type: "TextualBody",
        value: "green",
        purpose: "highlighting",
      },
      {
        type: "TextualBody",
        value: "Key transformer architecture insight.",
        purpose: "commenting",
      },
    ],
  }

  expect(extractQuoteText(sample)).toStrictEqual("Attention Is All You Need")
  expect(extractNoteText(sample)).toStrictEqual("Key transformer architecture insight.")
  expect(extractAnnotationColor(sample)).toStrictEqual("green")
  expect(formatAnnotationMarkdown(sample)).toStrictEqual(
    "> Attention Is All You Need\n\nKey transformer architecture insight.",
  )
})

test("state - applyAnnotationBodies updates note and highlight color cleanly and ignores tagging bodies", () => {
  const rec: Record<string, unknown> = {
    id: "anno-2",
    bodies: [{ type: "TextualBody", purpose: "tagging", value: "ml" }],
  }

  applyAnnotationBodies(rec, { note: "Initial note", color: "purple" })
  expect(extractNoteText(rec)).toStrictEqual("Initial note")
  expect(extractAnnotationColor(rec)).toStrictEqual("purple")

  // Update note to empty removes commenting body while keeping color, without mistaking tagging for a note
  applyAnnotationBodies(rec, { note: "   ", color: "blue" })
  expect(extractNoteText(rec)).toStrictEqual("")
  expect(extractAnnotationColor(rec)).toStrictEqual("blue")
})

test("state - filteredAnnotations reacts to searchQuery", () => {
  annotations.value = [
    {
      id: "a1",
      target: { selector: [{ type: "TextQuoteSelector", exact: "FlashAttention kernel" }] },
      body: [{ type: "TextualBody", purpose: "commenting", value: "CUDA optimization" }],
    },
    {
      id: "a2",
      target: { selector: [{ type: "TextQuoteSelector", exact: "LoRA low-rank adaptation" }] },
      body: [{ type: "TextualBody", purpose: "commenting", value: "Fine-tuning method" }],
    },
  ]

  expect(filteredAnnotations.value.length).toStrictEqual(2)

  searchQuery.value = "cuda"
  expect(filteredAnnotations.value.length).toStrictEqual(1)
  expect(filteredAnnotations.value[0].id).toStrictEqual("a1")

  searchQuery.value = "lora"
  expect(filteredAnnotations.value.length).toStrictEqual(1)
  expect(filteredAnnotations.value[0].id).toStrictEqual("a2")
})

test("state - computeRecogitoHighlightStyle supports fill, underline, and fill-and-underline in light and dark mode", () => {
  const anno = {
    body: [{ type: "TextualBody", purpose: "highlighting", value: "orange" }],
  }

  const fillStyle = computeRecogitoHighlightStyle(anno, { color: "yellow", mode: "fill" })
  expect(fillStyle.fill).toStrictEqual("#ff922b")
  expect(fillStyle.underlineStyle).toBeUndefined()

  const underlineStyle = computeRecogitoHighlightStyle(anno, {
    color: "yellow",
    mode: "underline",
  })
  expect(underlineStyle.fillOpacity).toStrictEqual(0)
  expect(underlineStyle.underlineStyle).toStrictEqual("solid")
  expect(underlineStyle.underlineColor).toStrictEqual("#fd7e14")

  const bothStyle = computeRecogitoHighlightStyle(anno, {
    color: "yellow",
    mode: "fill-and-underline",
  })
  expect(bothStyle.fill).toStrictEqual("#ff922b")
  expect(bothStyle.underlineStyle).toStrictEqual("solid")

  // Dark mode preserves fill and opacity while brightening underlines
  themeMode.value = "dark"
  const darkStyle = computeRecogitoHighlightStyle(anno, {
    color: "yellow",
    mode: "fill-and-underline",
  })
  expect(darkStyle.fill).toStrictEqual("#ff922b")
  expect(darkStyle.underlineColor).not.toStrictEqual("#fd7e14")
  expect(darkStyle.fillOpacity).toStrictEqual(fillStyle.fillOpacity)
  themeMode.value = "system"
})

test("state - detectLiveDaemon, detectDocId, and sidebar width persistence", () => {
  expect(
    detectLiveDaemon({
      protocol: "http:",
      pathname: "/read/arxiv_123/",
      port: "23742",
      hostname: "127.0.0.1",
    } as Location),
  ).toStrictEqual(true)

  // Arbitrary static server on localhost without /read/ or port 23742 is not treated as daemon
  expect(
    detectLiveDaemon({
      protocol: "http:",
      pathname: "/documents/arxiv_123/index.html",
      port: "8000",
      hostname: "localhost",
    } as Location),
  ).toStrictEqual(false)

  expect(
    detectLiveDaemon({
      protocol: "file:",
      pathname: "/Users/researcher/paper/index.html",
      port: "",
      hostname: "",
    } as Location),
  ).toStrictEqual(false)

  document.head.innerHTML = '<meta name="htdr-doc-id" content="meta_doc_42">'
  expect(detectDocId(document)).toStrictEqual("meta_doc_42")

  // Test sidebar width clamping (200~600, default 300) and persistence
  const mockStore = new Map<string, string>()
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (k: string) => mockStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mockStore.set(k, v)
      },
    },
    configurable: true,
    writable: true,
  })
  expect(loadPersistedSidebarWidth()).toStrictEqual(300)
  setSidebarWidth(420)
  expect(sidebarWidth.value).toStrictEqual(420)
  expect(loadPersistedSidebarWidth()).toStrictEqual(420)
  setSidebarWidth(120)
  expect(sidebarWidth.value).toStrictEqual(200)
  setSidebarWidth(900)
  expect(sidebarWidth.value).toStrictEqual(600)
})

test("state - fetchInitialAnnotations switches to read-only mode on non-OK HTTP response", async () => {
  window.__HTDR_DATA__ = {
    metadata: { id: "doc_offline_fallback" },
    annotations: [
      {
        id: "anno-fallback-1",
        target: { selector: [{ type: "TextQuoteSelector", exact: "Fallback quote" }] },
      },
    ],
  }

  isReadOnlyMode.value = false
  globalThis.fetch = vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 }))

  const loaded = await fetchInitialAnnotations("doc_offline_fallback")
  expect(isReadOnlyMode.value).toStrictEqual(true)
  expect(loaded.length).toStrictEqual(1)
  expect(loaded[0].id).toStrictEqual("anno-fallback-1")
})

test("reader - initReader mounts isolated Shadow DOM workspace and renders UI components in offline mode", async () => {
  window.__HTDR_DATA__ = {
    metadata: {
      id: "arxiv_2607.13639v1",
      title: "Sample Archived Paper",
      sourceUrl: "https://arxiv.org/html/2607.13639v1",
      capturedAt: "2026-08-22T12:00:00.000Z",
    },
    annotations: [
      {
        "@context": "http://www.w3.org/ns/anno.jsonld",
        id: "anno-offline-1",
        type: "Annotation",
        target: {
          selector: [{ type: "TextQuoteSelector", exact: "Sample paragraph text" }],
        },
        body: [{ type: "TextualBody", purpose: "commenting", value: "Offline note" }],
      },
    ],
  }

  document.body.innerHTML = "<article><p>Sample paragraph text in paper.</p></article>"

  // Simulate file:/// read-only mode
  Object.defineProperty(window, "location", {
    value: {
      protocol: "file:",
      pathname: "/archive/documents/arxiv_2607.13639v1/index.html",
      href: "file:///archive/documents/arxiv_2607.13639v1/index.html",
      port: "",
      hostname: "",
    },
    configurable: true,
    writable: true,
  })

  await initReader()

  const host = document.getElementById("htdr-root")
  expect(host).not.toBeNull()
  expect(host?.classList.contains("not-annotatable")).toStrictEqual(true)
  expect(host?.shadowRoot).not.toBeNull()

  const shadowHtml = host?.shadowRoot?.innerHTML ?? ""
  expect(shadowHtml).toContain("htdr-archival-banner")
  expect(shadowHtml).toContain(".htdr-archival-banner {\n  color-scheme: dark;")
  expect(shadowHtml).toContain("arxiv.org/html/2607.13639v1")
  expect(shadowHtml).toContain("Open containing folder")
  expect(shadowHtml).toContain("To enable annotations,")
  expect(shadowHtml).toContain("open with htdr")
  expect(shadowHtml).not.toContain("🎓")
  expect(shadowHtml).not.toContain("htdr-banner-dismiss")
  expect(host?.style.width).toStrictEqual("100%")
  expect(host?.style.gridColumn).toStrictEqual("1 / -1")
  expect(shadowHtml).toContain("htdr-sidebar-toggle")
  expect(shadowHtml).toContain("htdr-sidebar-drawer")
  expect(shadowHtml).toContain("htdr-sidebar-resizer")
  expect(shadowHtml).toContain("htdr-sidebar-collapse")
  expect(host?.shadowRoot?.getElementById("htdr-sidebar-library")).toBeNull()
  expect(host?.shadowRoot?.getElementById("htdr-sidebar-settings")).toBeNull()
  expect(shadowHtml).not.toContain("htdr-status-badge")
  expect(shadowHtml).toContain("Offline note")
  expect(shadowHtml).toContain("--oc-gray-0")

  // Verify accessibility attributes on toggle and drawer
  const toggleBtn = host?.shadowRoot?.getElementById("htdr-sidebar-toggle")
  expect(toggleBtn?.getAttribute("aria-expanded")).toStrictEqual("false")
  expect(toggleBtn?.getAttribute("aria-controls")).toStrictEqual("htdr-sidebar-drawer")
  const drawerEl = host?.shadowRoot?.getElementById("htdr-sidebar-drawer")
  expect(drawerEl?.hasAttribute("inert")).toStrictEqual(true)
  const resizerEl = host?.shadowRoot?.getElementById("htdr-sidebar-resizer")
  expect(resizerEl?.getAttribute("role")).toStrictEqual("separator")
  expect(resizerEl?.getAttribute("aria-orientation")).toStrictEqual("vertical")
})

test("reader - style override button follows the Reader setting and supports a manual override", async () => {
  const settings = { ...DEFAULT_SETTINGS, styleOverrideMode: "never" }
  let finishSettings!: (response: Response) => void
  const settingsResponse = new Promise<Response>((resolve) => {
    finishSettings = resolve
  })
  globalThis.fetch = vi.fn(async (url) =>
    String(url).endsWith("/api/settings") ? settingsResponse : Response.json([]),
  )
  Object.defineProperty(window, "location", {
    value: {
      protocol: "http:",
      origin: "http://127.0.0.1:23742",
      pathname: "/read/layout-test/",
      href: "http://127.0.0.1:23742/read/layout-test/",
      port: "23742",
      hostname: "127.0.0.1",
    },
    configurable: true,
  })
  window.__HTDR_DATA__ = {
    metadata: { id: "layout-test", sourceUrl: "https://www.nature.com/article" },
    annotations: [],
  }
  document.body.innerHTML = "<article><p>Article text.</p></article>"
  const layoutMeta = document.createElement("meta")
  layoutMeta.name = READER_LAYOUT_SETTINGS_META
  layoutMeta.content = JSON.stringify(settings)
  document.head.appendChild(layoutMeta)

  vi.stubGlobal("EventSource", undefined)
  try {
    await initReader()
    const shadow = document.getElementById("htdr-root")!.shadowRoot!
    const toggle = await vi.waitFor(() => {
      const button = shadow.querySelector<HTMLButtonElement>("#htdr-style-override")
      expect(button).not.toBeNull()
      return button!
    })
    const style = () => document.getElementById("htdr-layout-override")
    expect(shadow.querySelector("#htdr-sidebar-toggle")!.nextElementSibling).toBe(
      toggle.parentElement,
    )
    expect(toggle.title).toBe("Enable style override (D)")
    expect(toggle.getAttribute("aria-pressed")).toBe("false")
    expect(toggle.getAttribute("aria-keyshortcuts")).toBe("d")
    expect(style()).toBeNull()
    finishSettings(Response.json({ settings }))

    const annotationToggle = shadow.querySelector<HTMLButtonElement>("#htdr-sidebar-toggle")!
    annotationToggle.click()
    await vi.waitFor(() => expect(annotationToggle.getAttribute("aria-pressed")).toBe("true"))
    expect(annotationToggle.title).toBe("Close annotations sidebar (A)")
    expect(annotationToggle.tabIndex).toBe(0)
    expect(annotationToggle.getAttribute("aria-hidden")).toBeNull()
    expect(toggle.parentElement!.hidden).toBe(false)
    const controls = toggle.parentElement!.closest(".htdr-page-controls")!
    expect(controls.getAttribute("style")).toBeNull()
    expect(controls.hasAttribute("inert")).toBe(true)
    expect(controls.getAttribute("aria-hidden")).toBe("true")
    shadow.querySelector<HTMLButtonElement>("#htdr-sidebar-collapse")!.click()
    await vi.waitFor(() => expect(annotationToggle.getAttribute("aria-pressed")).toBe("false"))
    expect(annotationToggle.title).toBe("Open annotations sidebar (A)")
    expect(controls.hasAttribute("inert")).toBe(false)
    expect(controls.getAttribute("aria-hidden")).toBe("false")

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true }))
    await vi.waitFor(() => expect(toggle.title).toBe("Disable style override (D)"))
    expect(toggle.getAttribute("aria-pressed")).toBe("true")
    expect(style()?.textContent).toContain("main.js-main-column")
    expect(shadow.querySelector(".htdr-layout-reset")).toBeNull()
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true }))
    await vi.waitFor(() => expect(toggle.title).toBe("Enable style override (D)"))
    expect(style()).toBeNull()
    expect(shadow.querySelector(".htdr-layout-reset")).toBeNull()
  } finally {
    window.dispatchEvent(new PageTransitionEvent("pagehide"))
    vi.unstubAllGlobals()
  }
})

test("reader - live mode selection -> toolbar -> Highlight commits annotation, syncs PUT, and pulses on jump", async () => {
  const putCalls: Array<{ url: string; body: string }> = []
  globalThis.fetch = vi
    .fn()
    .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (init?.method === "PUT") {
        putCalls.push({ url, body: typeof init.body === "string" ? init.body : "" })
        return new Response(JSON.stringify({ ok: true, count: 1 }), { status: 200 })
      }
      return new Response(JSON.stringify([]), { status: 200 })
    })

  Object.defineProperty(window, "location", {
    value: {
      protocol: "http:",
      pathname: "/read/doc_live_1/",
      href: "http://127.0.0.1:23742/read/doc_live_1/",
      port: "23742",
      hostname: "127.0.0.1",
    },
    configurable: true,
    writable: true,
  })

  window.__HTDR_DATA__ = {
    metadata: {
      id: "doc_live_1",
      sourceUrl: "https://arxiv.org/html/2607.13639v1",
    },
    annotations: [],
  }

  document.body.innerHTML =
    "<article><p id='p1'>Transformer attention mechanism details.</p></article>"

  await initReader()

  const host = document.getElementById("htdr-root")!
  expect(host).not.toBeNull()
  const liveShadowHtml = host.shadowRoot!.innerHTML
  expect(liveShadowHtml).toContain("htdr-archival-banner")
  expect(liveShadowHtml).toContain("Open containing folder")
  expect(liveShadowHtml).not.toContain("open with htdr")
  expect(liveShadowHtml).not.toContain("🎓")
  const libraryLink = host.shadowRoot!.getElementById(
    "htdr-sidebar-library",
  ) as HTMLAnchorElement | null
  expect(libraryLink).not.toBeNull()
  expect(libraryLink?.getAttribute("href")).toStrictEqual("/")
  expect(libraryLink?.getAttribute("target")).toStrictEqual("_blank")
  expect(libraryLink?.getAttribute("title")).toStrictEqual("Open Library")
  expect(libraryLink?.getAttribute("aria-label")).toStrictEqual("Open Library")
  const settingsLink = host.shadowRoot!.getElementById(
    "htdr-sidebar-settings",
  ) as HTMLAnchorElement | null
  expect(settingsLink).not.toBeNull()
  expect(settingsLink?.getAttribute("href")).toStrictEqual("/settings")
  expect(settingsLink?.getAttribute("target")).toStrictEqual("_blank")
  expect(settingsLink?.getAttribute("title")).toStrictEqual("Open Settings")
  expect(settingsLink?.getAttribute("aria-label")).toStrictEqual("Open Settings")
  const headerControls = Array.from(
    host.shadowRoot!.querySelectorAll(".htdr-sidebar-header-controls > *"),
  ).map((el) => el.id)
  expect(headerControls.indexOf("htdr-sidebar-library")).toBeLessThan(
    headerControls.indexOf("htdr-sidebar-settings"),
  )
  const titleRowChildren = Array.from(
    host.shadowRoot!.querySelectorAll("#htdr-sidebar-drawer .htdr-sidebar-title-row > *"),
  )
  expect(titleRowChildren[0]?.classList.contains("htdr-sidebar-title-group")).toStrictEqual(true)
  expect(titleRowChildren[0]?.firstElementChild?.id).toStrictEqual("htdr-sidebar-collapse")
  expect(titleRowChildren[1]?.classList.contains("htdr-sidebar-header-controls")).toStrictEqual(
    true,
  )
  expect(host.shadowRoot!.querySelector(".htdr-badge-count")).toBeNull()
  expect(host.shadowRoot!.querySelector(".htdr-count-pill")).toBeNull()

  const p1 = document.getElementById("p1")!
  const textNode = p1.firstChild!
  const range = document.createRange()
  range.setStart(textNode, 0)
  range.setEnd(textNode, 11) // "Transformer"
  range.getBoundingClientRect = () => ({
    top: 100,
    left: 50,
    width: 80,
    height: 18,
    bottom: 118,
    right: 130,
    x: 50,
    y: 100,
    toJSON: () => {},
  })

  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)

  // Trigger mouseup selection check
  p1.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
  await new Promise((r) => setTimeout(r, 25))

  // Selecting text shows toolbar WITHOUT auto-highlighting yet
  expect(annotations.value.length).toStrictEqual(0)
  expect(activeSelection.value?.mode).toStrictEqual("toolbar")

  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  const highlightBtn = shadowRoot.getElementById("htdr-btn-highlight") as HTMLButtonElement | null
  expect(highlightBtn).not.toBeNull()
  const activeSwatch = shadowRoot.querySelector(".htdr-swatch.active")
  expect(activeSwatch).toBeNull()
  const swatches = shadowRoot.querySelectorAll(".htdr-swatch")
  expect(swatches.length).toStrictEqual(5)
  for (const swatch of swatches) {
    expect(swatch.getAttribute("aria-pressed")).toStrictEqual("false")
  }

  // Clicking Highlight commits the annotation
  highlightBtn!.click()
  expect(annotations.value.length).toStrictEqual(1)
  expect(extractQuoteText(annotations.value[0])).toStrictEqual("Transformer")
  await new Promise((r) => setTimeout(r, 10))
  expect(shadowRoot.querySelector(".htdr-badge-count")?.textContent).toStrictEqual("1")
  expect(shadowRoot.querySelector(".htdr-count-pill")?.textContent).toStrictEqual("1")

  // Wait for debounced PUT sync
  await new Promise((r) => setTimeout(r, 300))
  expect(putCalls.length).toStrictEqual(1)
  expect(putCalls[0].url).toContain("/api/annotations/doc_live_1")
  expect(putCalls[0].body).toContain("https://arxiv.org/html/2607.13639v1")

  // Wait for Recogito SPANS renderer to paint .r6o-annotation[data-annotation="<id>"]
  await new Promise((r) => setTimeout(r, 40))
  const committedId = String(annotations.value[0].id)

  // Ensure a span with data-annotation exists (or create one if happy-dom rAF didn't layout)
  let spanEl = document.querySelector(`.r6o-annotation[data-annotation="${committedId}"]`)
  if (!spanEl) {
    const mockSpan = document.createElement("span")
    mockSpan.className = "r6o-annotation"
    mockSpan.setAttribute("data-annotation", committedId)
    document.querySelector("article")!.appendChild(mockSpan)
    spanEl = mockSpan
  }

  // Click sidebar card to jump & trigger pulse
  const sidebarCard = shadowRoot.querySelector<HTMLElement>(".htdr-sidebar-card")
  expect(sidebarCard).not.toBeNull()
  sidebarCard!.click()

  expect(spanEl.classList.contains("htdr-pulse")).toStrictEqual(true)
})

test("reader - checkDaemonHealth and offline banner notice when daemon unreachable", async () => {
  globalThis.fetch = vi.fn().mockRejectedValue(new Error("Connection refused"))

  const isHealthy = await checkDaemonHealth("http://127.0.0.1:23742")
  expect(isHealthy).toStrictEqual(false)
  expect(isDaemonOnline.value).toStrictEqual(false)

  // Configure file:/// offline mode
  Object.defineProperty(window, "location", {
    value: {
      protocol: "file:",
      pathname: "/docs/paper/index.html",
      href: "file:///docs/paper/index.html",
      port: "",
      hostname: "",
    },
    configurable: true,
    writable: true,
  })

  window.__HTDR_DATA__ = {
    metadata: {
      id: "doc_offline_hint",
      sourceUrl: "https://arxiv.org/html/2607.99999",
      date: "2026-10-25",
    },
    annotations: [],
  }

  document.body.innerHTML = "<article><p>Offline content</p></article>"
  await initReader()

  const host = document.getElementById("htdr-root")!
  expect(host).not.toBeNull()
  const shadowHtml = host.shadowRoot!.innerHTML
  expect(shadowHtml).toContain("htdr-archival-banner")
  expect(shadowHtml).toContain("(server offline, please start htdr first).")
  expect(shadowHtml).toContain("Open containing folder")

  await new Promise((r) => setTimeout(r, 50))
})

test("banner - formatBannerDate formats ISO dates and preserves date strings without locale drift", () => {
  expect(formatBannerDate(undefined)).toStrictEqual("")
  expect(formatBannerDate("")).toStrictEqual("")
  expect(formatBannerDate("2024-03-15")).toStrictEqual("2024-03-15")
  expect(formatBannerDate("2024/03/15")).toStrictEqual("2024-03-15")
  expect(formatBannerDate("2024")).toStrictEqual("2024")
  expect(formatBannerDate("invalid-date")).toStrictEqual("invalid-date")

  const now = new Date(2026, 9, 30, 12, 0, 0)
  expect(formatBannerDate(now.toISOString())).toMatch(/^2026-10-/)
})

test("reader - checkDaemonHealth probes fallback ports and discovers active daemon on 23743", async () => {
  globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (url === "http://127.0.0.1:23743/api/health") {
      return new Response(JSON.stringify({ status: "ok", service: "htdr" }), { status: 200 })
    }
    throw new Error("Connection refused")
  })

  const isHealthy = await checkDaemonHealth()
  expect(isHealthy).toStrictEqual(true)
  expect(isDaemonOnline.value).toStrictEqual(true)
  expect(daemonBaseUrl.value).toStrictEqual("http://127.0.0.1:23743")
})

test("favicon - drawSwallowtailRibbon strokes 2px outer white border before filling w=9 top-flush ribbon", () => {
  const ops: string[] = []
  const mockCtx = {
    save: () => ops.push("save"),
    restore: () => ops.push("restore"),
    beginPath: () => ops.push("beginPath"),
    moveTo: (x: number, y: number) => ops.push(`moveTo(${x},${y})`),
    lineTo: (x: number, y: number) => ops.push(`lineTo(${x},${y})`),
    closePath: () => ops.push("closePath"),
    stroke: function (this: { lineWidth: number; strokeStyle: string }) {
      ops.push(`stroke(${this.lineWidth},${this.strokeStyle})`)
    },
    fill: function (this: { fillStyle: string }) {
      ops.push(`fill(${this.fillStyle})`)
    },
    lineWidth: 1,
    lineJoin: "miter",
    strokeStyle: "#000",
    fillStyle: "#000",
  } as unknown as CanvasRenderingContext2D

  drawSwallowtailRibbon(mockCtx, FAVICON_RIBBON_ANNOTATED)
  expect(ops).toStrictEqual([
    "save",
    "beginPath",
    "moveTo(21,-2)",
    "lineTo(30,-2)",
    "lineTo(30,13)",
    "lineTo(25.5,9.5)",
    "lineTo(21,13)",
    "closePath",
    "stroke(4,#FFFFFF)",
    `fill(${FAVICON_RIBBON_ANNOTATED})`,
    "restore",
  ])
})

test("favicon - updateFaviconBadge preserves original href and toggles between yellow-7 and lime-7 states", async () => {
  document.head.innerHTML = '<link rel="icon" type="image/png" href="./assets/arxiv_favicon.png">'

  // Mock Image so onload fires immediately and caches the base image
  const OriginalImage = globalThis.Image
  class MockImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    private _src = ""
    get src() {
      return this._src
    }
    set src(val: string) {
      this._src = val
      setTimeout(() => {
        if (this.onload) this.onload()
      }, 0)
    }
  }
  globalThis.Image = MockImage as unknown as typeof Image

  try {
    await updateFaviconBadge(false, document)
    const link = document.querySelector<HTMLLinkElement>("link[rel='icon']")!
    expect(link).not.toBeNull()
    expect(link.getAttribute("data-htdr-original-favicon")).toStrictEqual(
      "./assets/arxiv_favicon.png",
    )
    expect(link.getAttribute("data-htdr-favicon-state")).toStrictEqual("unannotated")
    expect(link.getAttribute("data-htdr-favicon-color")).toStrictEqual(FAVICON_RIBBON_UNANNOTATED)

    await updateFaviconBadge(true, document)
    expect(link.getAttribute("data-htdr-original-favicon")).toStrictEqual(
      "./assets/arxiv_favicon.png",
    )
    expect(link.getAttribute("data-htdr-favicon-state")).toStrictEqual("annotated")
    expect(link.getAttribute("data-htdr-favicon-color")).toStrictEqual(FAVICON_RIBBON_ANNOTATED)
  } finally {
    globalThis.Image = OriginalImage
  }
})

test("minimap - resolveMinimapScrollbarOffset returns 0 for classic scrollbars and 10px for overlay/Firefox scrollbars", () => {
  // Classic non-overlay scrollbar (e.g. Chromium on Linux/Windows where innerWidth > clientWidth)
  expect(
    resolveMinimapScrollbarOffset(
      { innerWidth: 1280 } as unknown as Window,
      { documentElement: { clientWidth: 1265 } } as unknown as Document,
    ),
  ).toStrictEqual(0)

  // Overlay scrollbar (e.g. Firefox on Linux/macOS/Windows 11 where innerWidth === clientWidth)
  expect(
    resolveMinimapScrollbarOffset(
      { innerWidth: 1280 } as unknown as Window,
      { documentElement: { clientWidth: 1280 } } as unknown as Document,
    ),
  ).toStrictEqual(OVERLAY_SCROLLBAR_SAFE_OFFSET)

  // Unmeasured layout fallback with Firefox userAgent
  expect(
    resolveMinimapScrollbarOffset(
      {
        innerWidth: 1024,
        navigator: {
          userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0",
        },
      } as unknown as Window,
      { documentElement: { clientWidth: 0 } } as unknown as Document,
    ),
  ).toStrictEqual(OVERLAY_SCROLLBAR_SAFE_OFFSET)
})

test("outline - parseDocumentOutline builds h1-h4 hierarchy, assigns fallback ids, and ignores empty/injected headings", () => {
  document.body.innerHTML = `
    <article>
      <div id="htdr-root" data-htdr-injected="true"><h1>Injected Header</h1></div>
      <h1 id="title-main">Paper Title</h1>
      <section id="sec-intro">
        <h2>1. Introduction</h2>
        <h3>1.1 Background</h3>
        <h4>1.1.1 Motivation</h4>
        <h3>   </h3>
      </section>
      <h2>2. Methods</h2>
      <h3>2.1 Architecture</h3>
      <h1>Appendix</h1>
      <h3>A.1 Proofs</h3>
      <h4>A.1.1 Lemma 1</h4>
    </article>
  `

  const article = document.querySelector("article")!
  const tree = parseDocumentOutline(article)

  expect(tree.length).toStrictEqual(2)
  expect(tree[0].id).toStrictEqual("title-main")
  expect(tree[0].level).toStrictEqual(1)
  expect(tree[0].text).toStrictEqual("Paper Title")
  expect(tree[0].children.length).toStrictEqual(2)

  // First h2 inherits parent <section id="sec-intro"> when heading itself has no id
  expect(tree[0].children[0].id).toStrictEqual("sec-intro")
  expect(tree[0].children[0].level).toStrictEqual(2)
  expect(tree[0].children[0].text).toStrictEqual("1. Introduction")
  expect(tree[0].children[0].children.length).toStrictEqual(1)
  expect(tree[0].children[0].children[0].id).toStrictEqual("htdr-heading-1")
  expect(tree[0].children[0].children[0].level).toStrictEqual(3)
  expect(tree[0].children[0].children[0].text).toStrictEqual("1.1 Background")
  expect(tree[0].children[0].children[0].children.length).toStrictEqual(1)
  expect(tree[0].children[0].children[0].children[0].id).toStrictEqual("htdr-heading-2")
  expect(tree[0].children[0].children[0].children[0].level).toStrictEqual(4)
  expect(tree[0].children[0].children[0].children[0].text).toStrictEqual("1.1.1 Motivation")

  // Second h2 gets generated id on the element itself
  expect(tree[0].children[1].id).toStrictEqual("htdr-heading-3")
  expect(tree[0].children[1].text).toStrictEqual("2. Methods")
  expect(tree[0].children[1].children.length).toStrictEqual(1)
  expect(tree[0].children[1].children[0].id).toStrictEqual("htdr-heading-4")
  expect(tree[0].children[1].children[0].text).toStrictEqual("2.1 Architecture")

  // Second h1 with direct h3 child and nested h4
  expect(tree[1].id).toStrictEqual("htdr-heading-5")
  expect(tree[1].level).toStrictEqual(1)
  expect(tree[1].text).toStrictEqual("Appendix")
  expect(tree[1].children.length).toStrictEqual(1)
  expect(tree[1].children[0].id).toStrictEqual("htdr-heading-6")
  expect(tree[1].children[0].level).toStrictEqual(3)
  expect(tree[1].children[0].text).toStrictEqual("A.1 Proofs")
  expect(tree[1].children[0].children.length).toStrictEqual(1)
  expect(tree[1].children[0].children[0].id).toStrictEqual("htdr-heading-7")
  expect(tree[1].children[0].children[0].level).toStrictEqual(4)
  expect(tree[1].children[0].children[0].text).toStrictEqual("A.1.1 Lemma 1")
})

test("outline - ignores h1 matching page title and promotes h2-h4 levels when no h1 remains", async () => {
  // 1. Matches document.title (case/whitespace-insensitive), including arXiv ID prefix
  document.title = "[2402.08954v1] Attention Is All You Need"
  document.body.innerHTML = `
    <article>
      <h1>  ATTENTION IS   ALL YOU NEED </h1>
      <h2 id="sec-1">1 Introduction</h2>
      <h3 id="sec-1-1">1.1 Background</h3>
      <h4 id="sec-1-1-1">1.1.1 Details</h4>
      <h2 id="sec-2">Attention Is All You Need</h2>
    </article>
  `

  const article = document.querySelector("article")!
  const tree = parseDocumentOutline(article)

  expect(tree.length).toStrictEqual(2)
  expect(tree[0]).toMatchObject({ id: "sec-1", level: 1, text: "1 Introduction" })
  expect(tree[0].children[0]).toMatchObject({ id: "sec-1-1", level: 2, text: "1.1 Background" })
  expect(tree[0].children[0].children[0]).toMatchObject({
    id: "sec-1-1-1",
    level: 3,
    text: "1.1.1 Details",
  })
  // h2 with same text as page title is NOT ignored
  expect(tree[1]).toMatchObject({ id: "sec-2", level: 1, text: "Attention Is All You Need" })
  // Ignored h1 does not consume fallback IDs or get mutated
  expect(article.querySelector("h1")?.id).toStrictEqual("")

  // 2. Matches citation_title meta tag and promotes h2 to level 1
  document.title = "Site Wrapper Title"
  document.head.innerHTML = `<meta name="citation_title" content="Deep Residual Learning">`
  document.body.innerHTML = `
    <article>
      <h1 id="paper-h1">Deep Residual Learning</h1>
      <h2 id="abstract">Abstract</h2>
    </article>
  `
  const metaTree = parseDocumentOutline(document.querySelector("article"))
  expect(metaTree.length).toStrictEqual(1)
  expect(metaTree[0]).toMatchObject({ id: "abstract", level: 1, text: "Abstract" })

  // 3. If another non-title h1 remains, levels are not shifted so h2 still nests under that h1
  document.body.innerHTML = `
    <article>
      <h1 id="paper-h1">Deep Residual Learning</h1>
      <h2 id="intro">Introduction</h2>
      <h1 id="appendix">Appendix</h1>
      <h2 id="proofs">A.1 Proofs</h2>
    </article>
  `
  const mixedTree = parseDocumentOutline(document.querySelector("article"))
  expect(mixedTree.length).toStrictEqual(2)
  expect(mixedTree[0]).toMatchObject({ id: "intro", level: 2, text: "Introduction" })
  expect(mixedTree[1]).toMatchObject({ id: "appendix", level: 1, text: "Appendix" })
  expect(mixedTree[1].children[0]).toMatchObject({ id: "proofs", level: 2, text: "A.1 Proofs" })

  // 4. When the only heading is an h1 matching metadata.title, outline is empty and toggle is hidden
  document.head.innerHTML = ""
  document.title = "Only Title - arXiv"
  window.__HTDR_DATA__ = {
    metadata: { id: "doc_only_title", title: "Only Title" },
    annotations: [],
  }
  document.body.innerHTML = `<article><h1>Only Title</h1><p>Body text</p></article>`

  await initReader()
  expect(outlineTree.value).toStrictEqual([])
  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  expect(shadowRoot.getElementById("htdr-outline-toggle")).toBeNull()
})

test("outline - persistence of sidebar open, width, and per-document expanded node IDs", () => {
  const mockStore = new Map<string, string>()
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (k: string) => mockStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mockStore.set(k, v)
      },
    },
    configurable: true,
    writable: true,
  })

  expect(loadPersistedOutlineSidebarOpen()).toStrictEqual(false)
  setOutlineSidebarOpen(true)
  expect(isOutlineSidebarOpen.value).toStrictEqual(true)
  expect(loadPersistedOutlineSidebarOpen()).toStrictEqual(true)

  expect(loadPersistedOutlineSidebarWidth()).toStrictEqual(200)
  setOutlineSidebarWidth(260)
  expect(outlineSidebarWidth.value).toStrictEqual(260)
  expect(loadPersistedOutlineSidebarWidth()).toStrictEqual(260)
  setOutlineSidebarWidth(80)
  expect(outlineSidebarWidth.value).toStrictEqual(120)
  setOutlineSidebarWidth(500)
  expect(outlineSidebarWidth.value).toStrictEqual(320)

  currentDocId.value = "doc_alpha"
  expect(loadPersistedOutlineExpandedIds("doc_alpha")).toStrictEqual([])
  toggleOutlineNodeExpanded("h1-main")
  expect(outlineExpandedIds.value).toStrictEqual(["h1-main"])
  expect(loadPersistedOutlineExpandedIds("doc_alpha")).toStrictEqual(["h1-main"])
  expect(loadPersistedOutlineExpandedIds("doc_beta")).toStrictEqual([])

  setOutlineExpandedIds(["h1-main", "h2-methods"], "doc_alpha")
  expect(loadPersistedOutlineExpandedIds("doc_alpha")).toStrictEqual(["h1-main", "h2-methods"])
  toggleOutlineNodeExpanded("h1-main", "doc_alpha")
  expect(loadPersistedOutlineExpandedIds("doc_alpha")).toStrictEqual(["h2-methods"])
})

test("outline - left sidebar renders h1 by default, expands sub-levels via chevron, and scrolls on heading click", async () => {
  const mockStore = new Map<string, string>()
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (k: string) => mockStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mockStore.set(k, v)
      },
    },
    configurable: true,
    writable: true,
  })

  Object.defineProperty(window, "location", {
    value: {
      protocol: "file:",
      pathname: "/archive/documents/arxiv_outline_test/index.html",
      href: "file:///archive/documents/arxiv_outline_test/index.html",
      port: "",
      hostname: "",
    },
    configurable: true,
    writable: true,
  })

  window.__HTDR_DATA__ = {
    metadata: {
      id: "arxiv_outline_test",
      title: "Outline Test Paper",
    },
    annotations: [],
  }

  document.body.innerHTML = `
    <article>
      <h1 id="h1-paper">Attention Is All You Need</h1>
      <h2 id="h2-intro">1 Introduction</h2>
      <h3 id="h3-sub">1.1 Background</h3>
      <h2 id="h2-model">2 Model Architecture</h2>
    </article>
  `

  await initReader()

  expect(outlineTotalCount.value).toStrictEqual(4)
  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  const outlineToggle = shadowRoot.getElementById("htdr-outline-toggle") as HTMLButtonElement | null
  const outlineDrawer = shadowRoot.getElementById("htdr-outline-drawer")
  expect(outlineToggle).not.toBeNull()
  expect(shadowRoot.getElementById("htdr-sidebar-toggle")?.nextElementSibling).toBe(outlineToggle)
  expect(outlineToggle?.getAttribute("aria-keyshortcuts")).toBe("s")
  expect(outlineDrawer).not.toBeNull()
  expect(outlineToggle?.getAttribute("aria-expanded")).toStrictEqual("false")
  expect(outlineDrawer?.hasAttribute("inert")).toStrictEqual(true)

  // Only top-level h1 is rendered initially (sub-levels are collapsed by default)
  let links = shadowRoot.querySelectorAll<HTMLButtonElement>(".htdr-outline-link")
  expect(links.length).toStrictEqual(1)
  expect(links[0].textContent).toStrictEqual("Attention Is All You Need")

  // Open the outline sidebar
  outlineToggle!.click()
  await new Promise((r) => setTimeout(r, 15))
  expect(isOutlineSidebarOpen.value).toStrictEqual(true)
  expect(outlineDrawer?.classList.contains("open")).toStrictEqual(true)
  expect(outlineToggle!.classList.contains("open")).toBe(false)
  expect(outlineToggle!.getAttribute("aria-pressed")).toBe("true")
  expect(outlineToggle!.getAttribute("aria-hidden")).not.toBe("true")
  expect(outlineToggle!.tabIndex).toBe(0)
  expect(outlineToggle!.title).toBe("Close outline sidebar (S)")

  outlineToggle!.click()
  await vi.waitFor(() => expect(outlineToggle!.getAttribute("aria-pressed")).toBe("false"))
  expect(isOutlineSidebarOpen.value).toBe(false)
  expect(outlineToggle!.title).toBe("Open outline sidebar (S)")
  outlineToggle!.click()
  await vi.waitFor(() => expect(outlineToggle!.getAttribute("aria-pressed")).toBe("true"))

  // Click chevron on h1 to expand h2 children
  const h1Chevron = shadowRoot.querySelector<HTMLButtonElement>(".htdr-outline-chevron")
  expect(h1Chevron).not.toBeNull()
  expect(h1Chevron?.getAttribute("aria-expanded")).toStrictEqual("false")
  h1Chevron!.click()
  await new Promise((r) => setTimeout(r, 15))

  expect(outlineExpandedIds.value).toContain("h1-paper")
  links = shadowRoot.querySelectorAll<HTMLButtonElement>(".htdr-outline-link")
  expect(links.length).toStrictEqual(3)
  expect(Array.from(links).map((el) => el.textContent)).toStrictEqual([
    "Attention Is All You Need",
    "1 Introduction",
    "2 Model Architecture",
  ])

  // Expand "1 Introduction" to reveal h3 "1.1 Background"
  const chevrons = shadowRoot.querySelectorAll<HTMLButtonElement>(".htdr-outline-chevron")
  expect(chevrons.length).toStrictEqual(2)
  chevrons[1].click()
  await new Promise((r) => setTimeout(r, 15))

  links = shadowRoot.querySelectorAll<HTMLButtonElement>(".htdr-outline-link")
  expect(links.length).toStrictEqual(4)
  expect(links[2].textContent).toStrictEqual("1.1 Background")

  // Clicking the heading button scrolls the target heading into view without collapsing
  const targetH3 = document.getElementById("h3-sub")!
  const scrollSpy = vi.fn()
  targetH3.scrollIntoView = scrollSpy
  links[2].click()
  expect(scrollSpy).toHaveBeenCalledTimes(1)
})

test("outline - strips MathML annotation/footnote noise, preserves colliding author IDs, and hides toggle when no headings", async () => {
  document.body.innerHTML = `
    <article>
      <h1 id="dup-id">
        3 Scaling to <math alttext="N"><semantics><mi>N</mi><annotation encoding="application/x-tex">N</annotation></semantics></math> layers
        <span class="ltx_note"><sup class="ltx_note_mark">1</sup><span class="ltx_note_content">Footnote text</span></span>
      </h1>
      <h2 id="dup-id">3.1 Duplicate Author ID</h2>
    </article>
  `

  const article = document.querySelector("article")!
  const tree = parseDocumentOutline(article)

  expect(tree.length).toStrictEqual(1)
  expect(tree[0].id).toStrictEqual("dup-id")
  expect(tree[0].text).toStrictEqual("3 Scaling to N layers")
  expect(tree[0].children.length).toStrictEqual(1)
  expect(tree[0].children[0].id).toStrictEqual("htdr-heading-1")
  expect(tree[0].children[0].text).toStrictEqual("3.1 Duplicate Author ID")

  // Author's colliding ID on the second heading is NOT overwritten in the DOM
  const h2 = article.querySelector("h2")!
  expect(h2.id).toStrictEqual("dup-id")

  // When a paper has no headings, OutlineToggle is hidden
  document.body.innerHTML = "<article><p>Paragraph without headings.</p></article>"
  await initReader()
  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  expect(shadowRoot.getElementById("htdr-outline-toggle")).toBeNull()
})

test("outline - restores and prunes persisted expanded IDs on init, coordinates narrow drawers, and falls back to window.scrollTo", async () => {
  const mockStore = new Map<string, string>()
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (k: string) => mockStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mockStore.set(k, v)
      },
    },
    configurable: true,
    writable: true,
  })

  // Pre-populate expanded IDs with one valid ("h1-root") and one stale ("stale-id")
  mockStore.set(
    "htdr_outline_expanded_doc_restore",
    JSON.stringify(["h1-root", "stale-id", "h2-leaf"]),
  )
  mockStore.set("htdr_outline_sidebar_open", "true")

  Object.defineProperty(window, "location", {
    value: {
      protocol: "file:",
      pathname: "/archive/documents/doc_restore/index.html",
      href: "file:///archive/documents/doc_restore/index.html",
      port: "",
      hostname: "",
    },
    configurable: true,
    writable: true,
  })

  window.__HTDR_DATA__ = {
    metadata: { id: "doc_restore" },
    annotations: [],
  }

  document.body.innerHTML = `
    <div id="h2-leaf">Outside duplicate ID</div>
    <article>
      <h1 id="h1-root">1 Root</h1>
      <h2 id="h2-leaf">1.1 Leaf</h2>
    </article>
  `

  Object.defineProperty(window, "innerWidth", {
    value: 380,
    configurable: true,
    writable: true,
  })

  await initReader()

  // Stale and non-expandable leaf IDs are pruned on init
  expect(outlineExpandedIds.value).toStrictEqual(["h1-root"])
  expect(loadPersistedOutlineExpandedIds("doc_restore")).toStrictEqual(["h1-root"])
  expect(isOutlineSidebarOpen.value).toStrictEqual(true)

  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  const links = shadowRoot.querySelectorAll<HTMLButtonElement>(".htdr-outline-link")
  expect(links.length).toStrictEqual(2)

  // Opening annotations sidebar on a 380px screen (200 + 300 + 48 > 380) auto-closes outline sidebar
  const annoToggle = shadowRoot.getElementById("htdr-sidebar-toggle") as HTMLButtonElement
  const outlineToggle = shadowRoot.getElementById("htdr-outline-toggle") as HTMLButtonElement
  expect(outlineToggle.classList.contains("open")).toStrictEqual(false)
  expect(outlineToggle.getAttribute("aria-pressed")).toStrictEqual("true")
  expect(outlineToggle.getAttribute("aria-hidden")).toBeNull()
  expect(outlineToggle.tabIndex).toStrictEqual(0)
  expect(annoToggle.classList.contains("open")).toStrictEqual(false)
  expect(annoToggle.tabIndex).toStrictEqual(0)

  annoToggle.click()
  await new Promise((r) => setTimeout(r, 15))
  expect(isSidebarOpen.value).toStrictEqual(true)
  expect(isOutlineSidebarOpen.value).toStrictEqual(false)
  expect(annoToggle.classList.contains("open")).toStrictEqual(false)
  expect(annoToggle.getAttribute("aria-pressed")).toStrictEqual("true")
  expect(annoToggle.getAttribute("aria-hidden")).toBeNull()
  expect(annoToggle.tabIndex).toStrictEqual(0)
  expect(outlineToggle.classList.contains("open")).toStrictEqual(false)
  expect(outlineToggle.tabIndex).toStrictEqual(0)

  // Re-open outline sidebar -> auto-closes annotations sidebar
  outlineToggle.click()
  await new Promise((r) => setTimeout(r, 15))
  expect(isOutlineSidebarOpen.value).toStrictEqual(true)
  expect(isSidebarOpen.value).toStrictEqual(false)
  expect(outlineToggle.classList.contains("open")).toStrictEqual(false)
  expect(outlineToggle.getAttribute("aria-pressed")).toStrictEqual("true")
  expect(annoToggle.classList.contains("open")).toStrictEqual(false)

  // Test scrollTo fallback when scrollIntoView is unavailable, and auto-close when drawer > 50% viewport
  const articleH2 = document.querySelector("article h2") as HTMLElement
  ;(articleH2 as unknown as { scrollIntoView?: unknown }).scrollIntoView = undefined
  articleH2.getBoundingClientRect = () => ({
    top: 240,
    left: 0,
    width: 100,
    height: 20,
    bottom: 260,
    right: 100,
    x: 0,
    y: 240,
    toJSON: () => {},
  })
  const scrollToSpy = vi.fn()
  window.scrollTo = scrollToSpy

  links[1].click()
  expect(scrollToSpy).toHaveBeenCalledWith({ top: 216, behavior: "smooth" })
  expect(isOutlineSidebarOpen.value).toStrictEqual(false)
})

test("state - free note detection, creation, body updates, markdown, and filtering", () => {
  const freeStringTarget = createFreeNoteAnnotation({
    id: "free-1",
    note: "  Overall paper summary  ",
    target: "https://arxiv.org/html/2402.08954v1",
    now: "2026-11-12T00:00:00.000Z",
  })

  expect(hasTextSelector(freeStringTarget)).toStrictEqual(false)
  expect(isFreeNoteAnnotation(freeStringTarget)).toStrictEqual(true)
  expect(extractQuoteText(freeStringTarget)).toStrictEqual("")
  expect(extractNoteText(freeStringTarget)).toStrictEqual("Overall paper summary")
  expect(formatAnnotationMarkdown(freeStringTarget)).toStrictEqual("Overall paper summary")
  expect(freeStringTarget.motivation).toStrictEqual("commenting")
  expect(freeStringTarget.target).toStrictEqual("https://arxiv.org/html/2402.08954v1")

  const freeSpecificResourceTarget: W3CAnnotation = {
    "@context": "http://www.w3.org/ns/anno.jsonld",
    id: "free-2",
    type: "Annotation",
    target: {
      type: "SpecificResource",
      source: "https://example.org/doc",
    },
    body: {
      type: "TextualBody",
      value: "Un-purposed page note",
    },
  }
  expect(hasTextSelector(freeSpecificResourceTarget)).toStrictEqual(false)
  expect(isFreeNoteAnnotation(freeSpecificResourceTarget)).toStrictEqual(true)
  expect(extractNoteText(freeSpecificResourceTarget)).toStrictEqual("Un-purposed page note")

  const updated = { ...freeSpecificResourceTarget }
  const nextBodies = applyAnnotationBodies(updated, {
    note: "Revised page note",
    includeHighlight: false,
  })
  expect(nextBodies.length).toStrictEqual(1)
  expect(nextBodies[0].purpose).toStrictEqual("commenting")
  expect(nextBodies[0].value).toStrictEqual("Revised page note")

  const anchored: W3CAnnotation = {
    id: "anchored-1",
    type: "Annotation",
    target: {
      source: "https://example.org/doc",
      selector: [{ type: "TextQuoteSelector", exact: "attention mechanism" }],
    },
    body: [{ type: "TextualBody", purpose: "highlighting", value: "yellow" }],
  }
  expect(hasTextSelector(anchored)).toStrictEqual(true)
  expect(isFreeNoteAnnotation(anchored)).toStrictEqual(false)

  annotations.value = [freeStringTarget, anchored]
  searchQuery.value = "summary"
  expect(filteredAnnotations.value.map((a) => a.id)).toStrictEqual(["free-1"])
})

test("reader - creates, edits, persists, and deletes unanchored free notes alongside highlights", async () => {
  Object.defineProperty(window, "location", {
    value: {
      protocol: "http:",
      pathname: "/read/doc_free_notes/index.html",
      href: "http://127.0.0.1:23742/read/doc_free_notes/index.html",
      origin: "http://127.0.0.1:23742",
      port: "23742",
      hostname: "127.0.0.1",
    },
    configurable: true,
    writable: true,
  })

  const initialAnchoredHighlight: W3CAnnotation = {
    "@context": "http://www.w3.org/ns/anno.jsonld",
    id: "existing-highlight-1",
    type: "Annotation",
    created: "2026-11-12T00:30:00.000Z",
    modified: "2026-11-12T00:30:00.000Z",
    target: {
      annotation: "existing-highlight-1",
      source: "https://arxiv.org/html/2402.08954v1",
      selector: [
        { type: "TextQuoteSelector", exact: "Sample paper", prefix: "", suffix: " body text" },
        { type: "TextPositionSelector", start: 0, end: 12 },
      ],
    },
    body: [
      {
        id: "existing-highlight-1-highlight",
        type: "TextualBody",
        purpose: "highlighting",
        value: "yellow",
      },
    ],
  }

  // Intentionally omits `id` and uses legacy `bodies` to verify fallback ID assignment & `bodies` cleanup
  const initialFreeNote = {
    "@context": "http://www.w3.org/ns/anno.jsonld",
    type: "Annotation",
    motivation: "commenting",
    created: "2026-11-12T01:00:00.000Z",
    modified: "2026-11-12T01:00:00.000Z",
    target: "https://arxiv.org/html/2402.08954v1",
    bodies: [
      {
        type: "TextualBody",
        purpose: "commenting",
        value: "Pre-existing document note",
      },
    ],
  } as unknown as W3CAnnotation

  const putBodies: W3CAnnotation[][] = []
  globalThis.fetch = vi
    .fn()
    .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (
        url.includes("/api/annotations/doc_free_notes") &&
        (!init?.method || init.method === "GET")
      ) {
        return new Response(JSON.stringify([initialAnchoredHighlight, initialFreeNote]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      if (url.includes("/api/annotations/doc_free_notes") && init?.method === "PUT") {
        const bodyText = typeof init.body === "string" ? init.body : "[]"
        putBodies.push(JSON.parse(bodyText) as W3CAnnotation[])
        return new Response(JSON.stringify({ ok: true, count: putBodies.at(-1)?.length ?? 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response(JSON.stringify({}), { status: 404 })
    })

  document.body.innerHTML = `<article><p>Sample paper body text for testing free notes.</p></article>`
  window.__HTDR_DATA__ = {
    metadata: { id: "doc_free_notes", sourceUrl: "https://arxiv.org/html/2402.08954v1" },
    annotations: [],
  }

  await initReader()

  expect(annotations.value.length).toStrictEqual(2)
  expect(extractQuoteText(annotations.value[0])).toStrictEqual("Sample paper")
  expect(isFreeNoteAnnotation(annotations.value[1])).toStrictEqual(true)
  expect(
    typeof annotations.value[1].id === "string" && annotations.value[1].id.length > 0,
  ).toStrictEqual(true)

  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  const addBtn = shadowRoot.getElementById("htdr-btn-add-free-note") as HTMLButtonElement | null
  expect(addBtn).not.toBeNull()

  // Escape closes composer without saving
  addBtn!.click()
  await new Promise((r) => setTimeout(r, 30))
  const firstInput = shadowRoot.getElementById("htdr-free-note-input") as HTMLTextAreaElement | null
  expect(firstInput).not.toBeNull()
  firstInput!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  await new Promise((r) => setTimeout(r, 10))
  expect(shadowRoot.getElementById("htdr-free-note-composer")).toBeNull()

  // Re-open composer, verify Save disabled when blank, then submit via Ctrl+Enter
  addBtn!.click()
  await new Promise((r) => setTimeout(r, 30))

  const input = shadowRoot.getElementById("htdr-free-note-input") as HTMLTextAreaElement
  const saveBtn = shadowRoot.getElementById("htdr-free-note-save") as HTMLButtonElement
  expect(saveBtn.disabled).toStrictEqual(true)

  input.value = "  My new free-floating note  "
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await new Promise((r) => setTimeout(r, 10))
  expect(saveBtn.disabled).toStrictEqual(false)

  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
  await vi.waitFor(() => expect(putBodies.length).toStrictEqual(1))

  // Newly created free note is prepended at index 0, keeping existing highlight & free note in order
  expect(annotations.value.length).toStrictEqual(3)
  expect(putBodies[0].length).toStrictEqual(3)
  const created = putBodies[0][0]
  expect(created.target).toStrictEqual("https://arxiv.org/html/2402.08954v1")
  expect(created.motivation).toStrictEqual("commenting")
  expect(extractNoteText(created)).toStrictEqual("My new free-floating note")
  expect(isFreeNoteAnnotation(created)).toStrictEqual(true)
  expect(extractQuoteText(putBodies[0][1])).toStrictEqual("Sample paper")
  expect(extractNoteText(putBodies[0][2])).toStrictEqual("Pre-existing document note")

  // Verify cards do not render a Document note pill
  const badges = shadowRoot.querySelectorAll(".htdr-card-badge")
  expect(badges.length).toStrictEqual(0)

  // Edit the pre-existing id-less free note (now at card index 2); verify empty-edit rejection and `bodies` cleanup
  const editBtns = shadowRoot.querySelectorAll<HTMLButtonElement>(
    ".htdr-sidebar-card .htdr-edit-btn",
  )
  expect(editBtns.length).toStrictEqual(3)
  editBtns[2].click()
  await new Promise((r) => setTimeout(r, 10))

  const editTextarea = shadowRoot.querySelector<HTMLTextAreaElement>(
    ".htdr-sidebar-edit-box textarea",
  )!
  const editSaveBtn = shadowRoot.querySelector<HTMLButtonElement>(
    ".htdr-sidebar-edit-actions .htdr-save-btn",
  )!
  editTextarea.value = "   "
  editTextarea.dispatchEvent(new Event("input", { bubbles: true }))
  await new Promise((r) => setTimeout(r, 10))
  expect(editSaveBtn.disabled).toStrictEqual(true)

  editTextarea.value = "Updated free note"
  editTextarea.dispatchEvent(new Event("input", { bubbles: true }))
  await new Promise((r) => setTimeout(r, 10))
  expect(editSaveBtn.disabled).toStrictEqual(false)
  editSaveBtn.click()
  await vi.waitFor(() => expect(putBodies.length).toStrictEqual(2))

  expect(extractNoteText(annotations.value[2])).toStrictEqual("Updated free note")
  const updatedPayload = putBodies[1][2] as W3CAnnotation & { bodies?: unknown }
  expect(updatedPayload.bodies).toBeUndefined()
  expect(Array.isArray(updatedPayload.body)).toStrictEqual(true)
  expect(
    (updatedPayload.body as Array<{ purpose?: string }>).every((b) => b.purpose === "commenting"),
  ).toStrictEqual(true)

  // Delete the newly created free note (at index 0); anchored highlight + edited free note remain
  const deleteBtns = shadowRoot.querySelectorAll<HTMLButtonElement>(
    ".htdr-sidebar-card .htdr-danger-btn",
  )
  deleteBtns[0].click()
  await vi.waitFor(() => expect(putBodies.length).toStrictEqual(3))

  expect(annotations.value.length).toStrictEqual(2)
  expect(extractQuoteText(annotations.value[0])).toStrictEqual("Sample paper")
  expect(extractNoteText(annotations.value[1])).toStrictEqual("Updated free note")
})

test("reader - offline read-only mode displays free notes without edit controls", async () => {
  Object.defineProperty(window, "location", {
    value: {
      protocol: "file:",
      pathname: "/docs/paper/index.html",
      href: "file:///docs/paper/index.html",
      port: "",
      hostname: "",
    },
    configurable: true,
    writable: true,
  })

  window.__HTDR_DATA__ = {
    metadata: { id: "doc_offline_free" },
    annotations: [
      createFreeNoteAnnotation({
        id: "offline-free-1",
        note: "Archived page note",
        target: "https://example.org/archived",
        now: "2026-11-12T00:00:00.000Z",
      }),
    ],
  }

  document.body.innerHTML = "<article><p>Offline paper text</p></article>"
  await initReader()

  const shadowRoot = document.getElementById("htdr-root")!.shadowRoot!
  expect(shadowRoot.getElementById("htdr-btn-add-free-note")).toBeNull()
  const cards = shadowRoot.querySelectorAll(".htdr-sidebar-card")
  expect(cards.length).toStrictEqual(1)
  expect(cards[0].querySelector(".htdr-card-badge")).toBeNull()
  expect(cards[0].classList.contains("htdr-sidebar-card-static")).toStrictEqual(true)
  expect(cards[0].textContent).toContain("Archived page note")
  expect(cards[0].querySelector(".htdr-edit-btn")).toBeNull()
  expect(cards[0].querySelector(".htdr-danger-btn")).toBeNull()
})

test("detectPaperSurfaceTheme detects dark and light paper backgrounds", () => {
  document.body.innerHTML = "<article><p>Sample</p></article>"
  const article = document.querySelector("article")!

  document.body.style.backgroundColor = "rgb(22, 20, 19)"
  expect(detectPaperSurfaceTheme(article, document)).toStrictEqual("dark")

  document.body.style.backgroundColor = "rgb(250, 249, 248)"
  expect(detectPaperSurfaceTheme(article, document)).toStrictEqual("light")

  // Semi-transparent light overlay over dark body stays dark
  document.body.style.backgroundColor = "rgb(20, 20, 20)"
  article.style.backgroundColor = "rgba(255, 255, 255, 0.08)"
  expect(detectPaperSurfaceTheme(article, document)).toStrictEqual("dark")

  document.body.style.backgroundColor = ""
  article.style.backgroundColor = ""
})

test("initReader marks dark paper surface independently of light htdr UI theme", async () => {
  document.body.style.backgroundColor = "rgb(22, 20, 19)"
  document.body.innerHTML = "<article><p>Dark welcome page</p></article>"
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (key: string) => (key === "htdr_theme" ? "light" : null),
      setItem: () => {},
      removeItem: () => {},
    },
    configurable: true,
    writable: true,
  })

  await initReader()

  const article = document.querySelector("article")!
  const hostEl = document.getElementById("htdr-root")!
  const lightDomStyle = document.getElementById("htdr-recogito-styles")!
  expect(hostEl.getAttribute("data-theme")).toStrictEqual("light")
  expect(article.getAttribute("data-htdr-surface")).toStrictEqual("dark")
  expect(paperSurfaceTheme.value).toStrictEqual("dark")
  expect(lightDomStyle.textContent).toContain(
    '.r6o-annotatable[data-htdr-surface="dark"] .r6o-span-highlight-layer',
  )
  expect(lightDomStyle.textContent).toContain("mix-blend-mode: screen;")
  expect(lightDomStyle.textContent).not.toContain("#htdr-root[data-theme=")

  // Highlight underline color uses dark-surface resolution even when UI theme is light
  readerSettings.value = null
  themeMode.value = "light"
  const darkSurfaceStyle = computeRecogitoHighlightStyle(
    { body: [{ purpose: "highlighting", value: "blue" }] },
    { color: "blue", mode: "fill-and-underline" },
  )
  paperSurfaceTheme.value = "light"
  const lightSurfaceStyle = computeRecogitoHighlightStyle(
    { body: [{ purpose: "highlighting", value: "blue" }] },
    { color: "blue", mode: "fill-and-underline" },
  )
  expect(darkSurfaceStyle.underlineColor).toBeDefined()
  expect(lightSurfaceStyle.underlineColor).toBeDefined()
  expect(darkSurfaceStyle.underlineColor).not.toStrictEqual(lightSurfaceStyle.underlineColor)

  document.body.style.backgroundColor = ""
})
