// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest"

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
  currentDocId,
  daemonBaseUrl,
  detectDocId,
  detectLiveDaemon,
  docMetadata,
  extractAnnotationColor,
  extractNoteText,
  extractQuoteText,
  fetchInitialAnnotations,
  filteredAnnotations,
  formatAnnotationMarkdown,
  highlightStyleConfig,
  isBannerCollapsed,
  isDaemonOnline,
  isReadOnlyMode,
  isSidebarOpen,
  loadPersistedSidebarWidth,
  minimapRightOffset,
  minimapTicks,
  OVERLAY_SCROLLBAR_SAFE_OFFSET,
  resolveMinimapScrollbarOffset,
  searchQuery,
  setSidebarWidth,
  sidebarWidth,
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
  isBannerCollapsed.value = false
  isReadOnlyMode.value = false
  isDaemonOnline.value = null
  daemonBaseUrl.value = "http://127.0.0.1:23742"
  searchQuery.value = ""
  highlightStyleConfig.value = { color: "yellow", mode: "fill-and-underline" }
  minimapTicks.value = []
  minimapRightOffset.value = 0
  window.__HTDR_READER_ACTIVE__ = false
  window.__HTDR_DATA__ = undefined
  resetFaviconCache()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

afterEach(() => {
  if (originalLocationDesc) {
    Object.defineProperty(window, "location", originalLocationDesc)
  }
  if (originalLocalStorageDesc) {
    Object.defineProperty(window, "localStorage", originalLocalStorageDesc)
  }
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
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

test("state - computeRecogitoHighlightStyle supports fill, underline, wavy, and fill-and-underline", () => {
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

  const wavyStyle = computeRecogitoHighlightStyle(anno, { color: "yellow", mode: "wavy" })
  expect(wavyStyle.underlineStyle).toStrictEqual("wavy")

  const bothStyle = computeRecogitoHighlightStyle(anno, {
    color: "yellow",
    mode: "fill-and-underline",
  })
  expect(bothStyle.fill).toStrictEqual("#ff922b")
  expect(bothStyle.underlineStyle).toStrictEqual("solid")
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
  const settingsLink = host.shadowRoot!.getElementById(
    "htdr-sidebar-settings",
  ) as HTMLAnchorElement | null
  expect(settingsLink).not.toBeNull()
  expect(settingsLink?.getAttribute("href")).toStrictEqual("/settings")
  expect(settingsLink?.getAttribute("target")).toStrictEqual("_blank")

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
