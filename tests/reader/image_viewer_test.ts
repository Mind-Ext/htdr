// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { h, render } from "preact"
import {
  attachFigureClickListener,
  closeAllImageViewers,
  estimateCaptionHeight,
  ImageViewerLayer,
  MIN_CAPTION_HEIGHT,
  MIN_IMAGE_STAGE_HEIGHT,
  MIN_VIEWER_HEIGHT,
  MIN_VIEWER_WIDTH,
  openImageViewer,
  resolveClickableFigure,
  viewerWindows,
} from "../../src/reader/image_viewer.tsx"

let mountedHosts: HTMLElement[] = []

function mountLayer(): HTMLDivElement {
  const host = document.createElement("div")
  host.id = "test-iv-host"
  document.body.appendChild(host)
  render(h(ImageViewerLayer, null), host)
  mountedHosts.push(host)
  return host
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  closeAllImageViewers()
  document.body.innerHTML = ""
})

afterEach(() => {
  for (const host of mountedHosts) {
    render(null, host)
  }
  mountedHosts = []
  closeAllImageViewers()
  document.body.innerHTML = ""
  vi.restoreAllMocks()
})

test("resolveClickableFigure - detects img inside <figure> and extracts <figcaption>", () => {
  document.body.innerHTML = `
    <figure>
      <a href="https://example.com/full.png">
        <img src="https://example.com/fig1.png" width="400" height="300" alt="Alt text" />
      </a>
      <figcaption>Figure 1.   Neural   activity over time.</figcaption>
    </figure>
  `
  const img = document.querySelector("img")!
  const match = resolveClickableFigure(img)
  expect(match).not.toBeNull()
  expect(match!.payload.kind).toBe("img")
  expect(match!.payload.src).toBe("https://example.com/fig1.png")
  expect(match!.payload.caption).toBe("Figure 1. Neural activity over time.")

  // Clicking figcaption text should NOT open the viewer
  const figcaption = document.querySelector("figcaption")!
  expect(resolveClickableFigure(figcaption)).toBeNull()
})

test("resolveClickableFigure - standalone img requires >= 120x40 and skips non-figure links", () => {
  document.body.innerHTML = `
    <img id="tiny" src="https://example.com/icon.png" width="24" height="24" />
    <img id="large" src="https://example.com/photo.png" width="320" height="200" alt="Standalone photo" />
    <a href="https://example.com/profile">
      <img id="linked-banner" src="https://example.com/banner.png" width="320" height="200" />
    </a>
    <a href="https://example.com/full.png">
      <img id="linked-img" src="https://example.com/thumb.png" width="320" height="200" />
    </a>
  `
  expect(resolveClickableFigure(document.getElementById("tiny"))).toBeNull()
  expect(resolveClickableFigure(document.getElementById("linked-banner"))).toBeNull()
  expect(resolveClickableFigure(document.getElementById("linked-img"))).not.toBeNull()

  const largeMatch = resolveClickableFigure(document.getElementById("large"))
  expect(largeMatch).not.toBeNull()
  expect(largeMatch!.payload.src).toBe("https://example.com/photo.png")
  expect(largeMatch!.payload.caption).toBe("Standalone photo")
})

test("resolveClickableFigure - detects large <svg> with nested <image> and ignores math/small SVGs", () => {
  document.body.innerHTML = `
    <figure id="svg-fig">
      <svg id="diagram" viewBox="0 0 400 250">
        <image href="https://example.com/panel-a.png" width="200" height="250" />
        <image href="https://example.com/panel-b.png" x="200" width="200" height="250" />
        <text x="10" y="20">Panel A</text>
      </svg>
      <figcaption>Figure 2. Composite SVG diagram.</figcaption>
    </figure>
    <span class="katex"><svg id="math-svg" viewBox="0 0 200 200"></svg></span>
    <svg id="icon-svg" viewBox="0 0 24 24"></svg>
  `
  const nestedImage = document.querySelector("#diagram image")!
  const match = resolveClickableFigure(nestedImage)
  expect(match).not.toBeNull()
  expect(match!.payload.kind).toBe("svg")
  expect(match!.payload.svgElement).toBeDefined()
  expect(match!.payload.svgElement!.getAttribute("viewBox")).toBe("0 0 400 250")
  expect(match!.payload.caption).toBe("Figure 2. Composite SVG diagram.")

  expect(resolveClickableFigure(document.getElementById("math-svg"))).toBeNull()
  expect(resolveClickableFigure(document.getElementById("icon-svg"))).toBeNull()
})

test("attachFigureClickListener - intercepts wrapping <a> and opens multiple copies on re-click", () => {
  document.body.innerHTML = `
    <figure>
      <a id="fig-link" href="https://example.com/full.png">
        <img id="fig-a" src="https://example.com/a.png" width="300" height="200" />
      </a>
      <img id="fig-b" src="https://example.com/b.png" width="300" height="200" />
      <figcaption>Multi-panel figure</figcaption>
    </figure>
  `
  const detach = attachFigureClickListener(document)
  try {
    const imgA = document.getElementById("fig-a")!
    const imgB = document.getElementById("fig-b")!

    const ev1 = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })
    imgA.dispatchEvent(ev1)
    expect(ev1.defaultPrevented).toBe(true)
    expect(viewerWindows.value).toHaveLength(1)
    expect(viewerWindows.value[0].payload.src).toBe("https://example.com/a.png")
    expect(viewerWindows.value[0].payload.caption).toBe("Multi-panel figure")

    // Re-clicking same figure opens another copy
    imgA.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }))
    expect(viewerWindows.value).toHaveLength(2)

    // Clicking sibling subfigure opens that specific image
    imgB.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }))
    expect(viewerWindows.value).toHaveLength(3)
    expect(viewerWindows.value[2].payload.src).toBe("https://example.com/b.png")
  } finally {
    detach()
  }
})

test("attachFigureClickListener - runs in capture phase before container listeners that call preventDefault", () => {
  document.body.innerHTML = `
    <article id="paper">
      <figure>
        <img id="fig-recogito" src="https://example.com/fig.png" width="300" height="200" />
        <figcaption>Figure caption</figcaption>
      </figure>
    </article>
  `
  // Simulate Recogito's container click listener calling preventDefault() on non-link clicks.
  const paper = document.getElementById("paper")!
  paper.addEventListener("click", (e) => {
    e.preventDefault()
  })

  const detach = attachFigureClickListener(document)
  try {
    const img = document.getElementById("fig-recogito")!
    img.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }))
    expect(viewerWindows.value).toHaveLength(1)
    expect(viewerWindows.value[0].payload.src).toBe("https://example.com/fig.png")
  } finally {
    detach()
  }
})

test("ImageViewerLayer - round controls: zoom in/out, caption toggle, close, and wheel zoom", async () => {
  const host = mountLayer()
  const win = openImageViewer({
    kind: "img",
    src: "https://example.com/fig1.png",
    alt: "Figure 1",
    naturalWidth: 500,
    naturalHeight: 350,
    caption: "Figure 1 caption text.",
  })
  await flush()

  const dialog = host.querySelector(`#${win.id}`) as HTMLElement
  expect(dialog).not.toBeNull()

  const zoomInBtn = dialog.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement
  const zoomOutBtn = dialog.querySelector('button[aria-label="Zoom out"]') as HTMLButtonElement
  const captionBtn = dialog.querySelector('button[aria-label="Show caption"]') as HTMLButtonElement
  const closeBtn = dialog.querySelector(
    'button[aria-label="Close image viewer"]',
  ) as HTMLButtonElement

  expect(zoomOutBtn.disabled).toBe(true)
  expect(dialog.querySelector(".htdr-iv-caption")).toBeNull()

  // Zoom in
  zoomInBtn.click()
  await flush()
  expect(viewerWindows.value[0].zoom).toBeGreaterThan(1)
  expect(zoomOutBtn.disabled).toBe(false)

  // Zoom out back to 1x
  zoomOutBtn.click()
  await flush()
  expect(viewerWindows.value[0].zoom).toBe(1)
  expect(zoomOutBtn.disabled).toBe(true)

  // Wheel zoom in
  const stage = dialog.querySelector(".htdr-iv-stage") as HTMLElement
  const wheelEvent = new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true })
  stage.dispatchEvent(wheelEvent)
  await flush()
  expect(wheelEvent.defaultPrevented).toBe(true)
  expect(viewerWindows.value[0].zoom).toBeGreaterThan(1)

  // Double-click resets zoom to 1x
  stage.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }))
  await flush()
  expect(viewerWindows.value[0].zoom).toBe(1)

  // Toggle caption open -> extends window height downward instead of shrinking image stage
  const heightBeforeCaption = viewerWindows.value[0].height
  captionBtn.click()
  await flush()
  const captionEl = dialog.querySelector(".htdr-iv-caption") as HTMLElement
  expect(captionEl).not.toBeNull()
  expect(captionEl.textContent).toBe("Figure 1 caption text.")
  expect(viewerWindows.value[0].height).toBeGreaterThan(heightBeforeCaption)

  // Toggle caption closed -> restores window height
  const hideCaptionBtn = dialog.querySelector(
    'button[aria-label="Hide caption"]',
  ) as HTMLButtonElement
  hideCaptionBtn.click()
  await flush()
  expect(dialog.querySelector(".htdr-iv-caption")).toBeNull()
  expect(viewerWindows.value[0].height).toBe(heightBeforeCaption)

  // Close window
  closeBtn.click()
  await flush()
  expect(viewerWindows.value).toHaveLength(0)
  expect(host.querySelector(`#${win.id}`)).toBeNull()
})

test("ImageViewerLayer - caption area is resizable via drag divider and clamped inside window", async () => {
  const host = mountLayer()
  const win = openImageViewer({
    kind: "img",
    src: "https://example.com/fig.png",
    alt: "Figure",
    naturalWidth: 500,
    naturalHeight: 400,
    caption: "Resizable caption content.",
  })
  await flush()

  const dialog = host.querySelector(`#${win.id}`) as HTMLElement
  const captionBtn = dialog.querySelector('button[aria-label="Show caption"]') as HTMLButtonElement
  captionBtn.click()
  await flush()

  const initialHeight = viewerWindows.value[0].captionHeight
  const resizer = dialog.querySelector(".htdr-iv-caption-resizer") as HTMLElement
  expect(resizer).not.toBeNull()

  // Drag divider upward by 50px -> caption grows by 50px
  resizer.dispatchEvent(new PointerEvent("pointerdown", { clientY: 400, button: 0, bubbles: true }))
  window.dispatchEvent(new PointerEvent("pointermove", { clientY: 350, bubbles: true }))
  window.dispatchEvent(new PointerEvent("pointerup", { clientY: 350, bubbles: true }))
  await flush()

  expect(viewerWindows.value[0].captionHeight).toBe(initialHeight + 50)

  // Drag divider way up -> clamped to leave MIN_IMAGE_STAGE_HEIGHT for image
  resizer.dispatchEvent(new PointerEvent("pointerdown", { clientY: 350, button: 0, bubbles: true }))
  window.dispatchEvent(new PointerEvent("pointermove", { clientY: -500, bubbles: true }))
  window.dispatchEvent(new PointerEvent("pointerup", { clientY: -500, bubbles: true }))
  await flush()

  const maxExpected = viewerWindows.value[0].height - MIN_IMAGE_STAGE_HEIGHT
  expect(viewerWindows.value[0].captionHeight).toBe(maxExpected)

  // Drag divider way down -> clamped to MIN_CAPTION_HEIGHT
  resizer.dispatchEvent(new PointerEvent("pointerdown", { clientY: 100, button: 0, bubbles: true }))
  window.dispatchEvent(new PointerEvent("pointermove", { clientY: 900, bubbles: true }))
  window.dispatchEvent(new PointerEvent("pointerup", { clientY: 900, bubbles: true }))
  await flush()

  expect(viewerWindows.value[0].captionHeight).toBe(MIN_CAPTION_HEIGHT)
})

test("ImageViewerLayer - window resize, drag, focus stacking, and Escape closes topmost", async () => {
  const host = mountLayer()
  const win1 = openImageViewer({
    kind: "img",
    src: "https://example.com/1.png",
    alt: "One",
    naturalWidth: 400,
    naturalHeight: 300,
    caption: "",
  })
  const win2 = openImageViewer({
    kind: "img",
    src: "https://example.com/2.png",
    alt: "Two",
    naturalWidth: 400,
    naturalHeight: 300,
    caption: "",
  })
  await flush()

  expect(viewerWindows.value[1].zIndex).toBeGreaterThan(viewerWindows.value[0].zIndex)

  // Clicking win1 brings it to front
  const dialog1 = host.querySelector(`#${win1.id}`) as HTMLElement
  dialog1.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))
  await flush()
  const updated1 = viewerWindows.value.find((w) => w.id === win1.id)!
  const updated2 = viewerWindows.value.find((w) => w.id === win2.id)!
  expect(updated1.zIndex).toBeGreaterThan(updated2.zIndex)

  // Resize win1 via SE handle
  const origW = updated1.width
  const origH = updated1.height
  const seHandle = dialog1.querySelector('[data-resize-edge="se"]') as HTMLElement
  seHandle.dispatchEvent(
    new PointerEvent("pointerdown", { clientX: 200, clientY: 200, button: 0, bubbles: true }),
  )
  window.dispatchEvent(
    new PointerEvent("pointermove", { clientX: 280, clientY: 260, bubbles: true }),
  )
  window.dispatchEvent(new PointerEvent("pointerup", { clientX: 280, clientY: 260, bubbles: true }))
  await flush()

  const resized1 = viewerWindows.value.find((w) => w.id === win1.id)!
  expect(resized1.width).toBe(origW + 80)
  expect(resized1.height).toBe(origH + 60)

  // Shrinking below minimum clamps to MIN_VIEWER_WIDTH / MIN_VIEWER_HEIGHT
  seHandle.dispatchEvent(
    new PointerEvent("pointerdown", { clientX: 500, clientY: 500, button: 0, bubbles: true }),
  )
  window.dispatchEvent(
    new PointerEvent("pointermove", { clientX: -500, clientY: -500, bubbles: true }),
  )
  window.dispatchEvent(
    new PointerEvent("pointerup", { clientX: -500, clientY: -500, bubbles: true }),
  )
  await flush()

  const minResized1 = viewerWindows.value.find((w) => w.id === win1.id)!
  expect(minResized1.width).toBe(MIN_VIEWER_WIDTH)
  expect(minResized1.height).toBe(MIN_VIEWER_HEIGHT)

  // Escape closes topmost window (win1) first, leaving win2 open
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  await flush()
  expect(viewerWindows.value.map((w) => w.id)).toEqual([win2.id])
})

test("ImageViewerLayer - caption button is disabled when figure has no caption", async () => {
  const host = mountLayer()
  const win = openImageViewer({
    kind: "img",
    src: "https://example.com/no-caption.png",
    alt: "",
    naturalWidth: 400,
    naturalHeight: 300,
    caption: "",
  })
  await flush()

  const dialog = host.querySelector(`#${win.id}`) as HTMLElement
  const captionBtn = dialog.querySelector('button[aria-label="Show caption"]') as HTMLButtonElement
  expect(captionBtn.disabled).toBe(true)
})

test("resolveClickableFigure - clicking <img> inside <svg><foreignObject> opens whole SVG and finds sibling LaTeXML caption", () => {
  document.body.innerHTML = `
    <div class="ltx_logical-block">
      <div class="ltx_para">
        <svg id="composite" viewBox="0 0 400 200">
          <foreignObject width="400" height="83">
            <span><img id="nested-img" src="./assets/panel.png" width="400" height="83" /></span>
          </foreignObject>
        </svg>
      </div>
      <figure id="S4.F6" class="ltx_figure">
        <figcaption class="ltx_caption">Figure 6: Qualitative comparison.</figcaption>
      </figure>
    </div>
  `
  const nestedImg = document.getElementById("nested-img")!
  const match = resolveClickableFigure(nestedImg)
  expect(match).not.toBeNull()
  expect(match!.payload.kind).toBe("svg")
  expect(match!.payload.svgElement!.getAttribute("viewBox")).toBe("0 0 400 200")
  expect(match!.payload.caption).toBe("Figure 6: Qualitative comparison.")
})

test("estimateCaptionHeight - uses compact height for short captions and caps long ones", () => {
  const shortH = estimateCaptionHeight("Figure 1: Overview.", 680)
  const longH = estimateCaptionHeight("Detailed experimental caption text. ".repeat(30), 680)
  expect(shortH).toBeLessThan(80)
  expect(longH).toBeGreaterThan(shortH)
  expect(longH).toBeLessThanOrEqual(180)
})

test("attachFigureClickListener - intercepts stretched link overlay over figure image and combines caption parts", () => {
  document.body.innerHTML = `
    <figure>
      <figcaption><b>Fig. 1: Title text.</b></figcaption>
      <div class="c-article-section__figure-content">
        <div class="c-article-section__figure-item">
          <picture><img id="nature-img" src="./assets/fig1.png" width="685" height="512" /></picture>
          <div class="c-article-section__figure-link">
            <a id="stretched-link" href="https://www.nature.com/articles/example/figures/1">Full size image</a>
          </div>
        </div>
        <div class="c-article-section__figure-description"><p>A Detailed description.</p></div>
      </div>
    </figure>
  `
  const img = document.getElementById("nature-img")!
  vi.spyOn(img, "getBoundingClientRect").mockReturnValue({
    left: 100,
    top: 100,
    right: 785,
    bottom: 612,
    width: 685,
    height: 512,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  })

  const detach = attachFigureClickListener(document)
  try {
    const link = document.getElementById("stretched-link")!
    // Click on the stretched link overlay at coordinates over the image -> intercepted & opens viewer
    const evOverImg = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 250,
      clientY: 250,
    })
    link.dispatchEvent(evOverImg)
    expect(evOverImg.defaultPrevented).toBe(true)
    expect(viewerWindows.value).toHaveLength(1)
    expect(viewerWindows.value[0].payload.caption).toBe(
      "Fig. 1: Title text.\nA Detailed description.",
    )

    // Click on the link button itself below the image -> not intercepted
    const evBelowImg = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 250,
      clientY: 640,
    })
    link.dispatchEvent(evBelowImg)
    expect(evBelowImg.defaultPrevented).toBe(false)
    expect(viewerWindows.value).toHaveLength(1)
  } finally {
    detach()
  }
})

test("ImageViewerLayer - Escape inside a shadow-DOM textarea does not close the viewer", async () => {
  mountLayer()
  openImageViewer({
    kind: "img",
    src: "https://example.com/fig.png",
    alt: "Figure",
    naturalWidth: 400,
    naturalHeight: 300,
    caption: "",
  })
  await flush()

  const shadowHost = document.createElement("div")
  document.body.appendChild(shadowHost)
  const sr = shadowHost.attachShadow({ mode: "open" })
  const textarea = document.createElement("textarea")
  sr.appendChild(textarea)

  textarea.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
  )
  await flush()

  expect(viewerWindows.value).toHaveLength(1)
})
