import { signal } from "@preact/signals"
import { useEffect, useRef, useState } from "preact/hooks"
import { CaptionsIcon, CloseIcon, ZoomInIcon, ZoomOutIcon } from "../ui/icons.tsx"

export const MIN_STANDALONE_LONG_SIDE = 120
export const MIN_STANDALONE_SHORT_SIDE = 40
export const MIN_FIGURE_IMG_DIM = 32
export const MIN_VIEWER_WIDTH = 240
export const MIN_VIEWER_HEIGHT = 180
export const MIN_IMAGE_STAGE_HEIGHT = 96
export const MIN_CAPTION_HEIGHT = 40
export const DEFAULT_CAPTION_HEIGHT = 140
export const MAX_DEFAULT_CAPTION_HEIGHT = 180
export const CAPTION_RESIZER_HEIGHT = 6
export const MIN_ZOOM = 1
export const MAX_ZOOM = 8
export const ZOOM_BUTTON_STEP = 1.25
export const ZOOM_WHEEL_STEP = 1.15
const BASE_Z_INDEX = 1000010

export interface FigurePayload {
  kind: "img" | "svg"
  src?: string
  alt: string
  svgElement?: SVGSVGElement
  naturalWidth: number
  naturalHeight: number
  caption: string
}

export interface ViewerWindowState {
  id: string
  payload: FigurePayload
  x: number
  y: number
  width: number
  height: number
  zIndex: number
  zoom: number
  panX: number
  panY: number
  showCaption: boolean
  captionHeight: number
  hasCustomCaptionHeight?: boolean
  preCaptionHeight?: number
  preCaptionY?: number
}

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

export const viewerWindows = signal<ViewerWindowState[]>([])

let nextWindowSeq = 1
let topZIndex = BASE_Z_INDEX

const FIGURE_CONTAINER_SELECTOR = [
  "figure",
  '[role="figure"]',
  ".figure",
  ".fig",
  ".ltx_figure",
  ".article-figure",
  ".c-article-section__figure",
].join(",")

const CAPTION_SELECTOR = [
  "figcaption",
  ".figcaption",
  ".fig-caption",
  ".caption",
  ".ltx_caption",
  ".c-article-section__figure-description",
  '[data-test="figure-caption"]',
].join(",")

const EXCLUDED_ANCESTOR_SELECTOR = [
  "#htdr-root",
  ".katex",
  ".MathJax",
  "mjx-container",
  ".math",
  ".mwe-math-element",
].join(",")

function normalizeCaptionText(raw: string | null | undefined): string {
  if (!raw) return ""
  return raw.replace(/\s+/g, " ").trim()
}

function parseNumericAttr(value: string | null): number {
  if (!value) return 0
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function getElementDimensions(el: Element): { width: number; height: number } {
  const rect =
    typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : undefined
  let width = rect && rect.width > 0 ? rect.width : 0
  let height = rect && rect.height > 0 ? rect.height : 0

  if (el.tagName.toLowerCase() === "img") {
    const img = el as HTMLImageElement
    if (width <= 0) width = img.naturalWidth || parseNumericAttr(img.getAttribute("width"))
    if (height <= 0) height = img.naturalHeight || parseNumericAttr(img.getAttribute("height"))
    return { width, height }
  }

  if (el.tagName.toLowerCase() === "svg") {
    if (width <= 0) width = parseNumericAttr(el.getAttribute("width"))
    if (height <= 0) height = parseNumericAttr(el.getAttribute("height"))
    if (width <= 0 || height <= 0) {
      const vb = el.getAttribute("viewBox")
      if (vb) {
        const parts = vb
          .trim()
          .split(/[\s,]+/)
          .map(Number)
        if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
          if (width <= 0 && parts[2] > 0) width = parts[2]
          if (height <= 0 && parts[3] > 0) height = parts[3]
        }
      }
    }
  }

  return { width, height }
}

export function findFigureContainer(el: Element): Element | null {
  try {
    return el.closest(FIGURE_CONTAINER_SELECTOR)
  } catch {
    return null
  }
}

function meetsStandaloneFigureSize(width: number, height: number): boolean {
  return (
    Math.max(width, height) >= MIN_STANDALONE_LONG_SIDE &&
    Math.min(width, height) >= MIN_STANDALONE_SHORT_SIDE
  )
}

function findDirectCaption(figureContainer: Element): string {
  const captionCandidates = Array.from(figureContainer.querySelectorAll(CAPTION_SELECTOR))
  const parts: string[] = []
  for (const candidate of captionCandidates) {
    const closestFig = findFigureContainer(candidate)
    if (closestFig && closestFig !== figureContainer) continue
    const text = normalizeCaptionText(candidate.textContent)
    if (text && !parts.some((p) => p === text || p.includes(text))) {
      parts.push(text)
    }
  }
  return parts.join("\n")
}

export function extractFigureCaption(targetEl: Element, figureContainer: Element | null): string {
  if (figureContainer) {
    const ownCaption = findDirectCaption(figureContainer)
    const parentFigure = figureContainer.parentElement
      ? findFigureContainer(figureContainer.parentElement)
      : null
    const parentCaption = parentFigure ? findDirectCaption(parentFigure) : ""

    if (ownCaption && parentCaption && ownCaption !== parentCaption) {
      return `${ownCaption}\n${parentCaption}`
    }
    if (ownCaption) return ownCaption
    if (parentCaption) return parentCaption
  } else {
    // LaTeXML sometimes places the graphic in a sibling .ltx_para next to <figure><figcaption> inside .ltx_logical-block.
    const logicalBlock = targetEl.closest(".ltx_logical-block")
    if (logicalBlock) {
      const siblingFigure = Array.from(logicalBlock.children).find(
        (child) => child.tagName.toLowerCase() === "figure",
      )
      if (siblingFigure) {
        const siblingCaption = findDirectCaption(siblingFigure)
        if (siblingCaption) return siblingCaption
      }
    }
  }

  const describedBy =
    targetEl.getAttribute("aria-describedby") || figureContainer?.getAttribute("aria-describedby")
  if (describedBy && targetEl.ownerDocument) {
    const parts = describedBy
      .trim()
      .split(/\s+/)
      .map((id) => normalizeCaptionText(targetEl.ownerDocument.getElementById(id)?.textContent))
      .filter(Boolean)
    if (parts.length > 0) return parts.join(" ")
  }

  if (targetEl.tagName.toLowerCase() === "img") {
    const alt = normalizeCaptionText(targetEl.getAttribute("alt"))
    if (alt) return alt
  }

  if (targetEl.tagName.toLowerCase() === "svg") {
    const desc = normalizeCaptionText(targetEl.querySelector("desc")?.textContent)
    if (desc) return desc
    const title = normalizeCaptionText(targetEl.querySelector("title")?.textContent)
    if (title) return title
  }

  return ""
}

const SVG_SHAPE_STYLE_PROPS = [
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "visibility",
  "color",
] as const

const SVG_TEXT_STYLE_PROPS = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "color",
  "text-align",
  "text-anchor",
  "dominant-baseline",
  "vertical-align",
  "white-space",
  "display",
  "align-items",
  "justify-content",
  "box-sizing",
  "margin",
  "padding",
  "fill",
  "stroke",
] as const

function copySvgDescendantStyles(origRoot: SVGSVGElement, cloneRoot: SVGSVGElement): void {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return

  try {
    const rootColor = window.getComputedStyle(origRoot).getPropertyValue("color")
    if (rootColor) cloneRoot.style.setProperty("color", rootColor)
  } catch {
    // ignore computed style errors
  }

  const origEls = origRoot.querySelectorAll("*")
  const cloneEls = cloneRoot.querySelectorAll("*")
  if (origEls.length !== cloneEls.length) return

  const svgNs = "http://www.w3.org/2000/svg"
  for (let i = 0; i < origEls.length; i++) {
    const orig = origEls[i]
    const clone = cloneEls[i] as HTMLElement | SVGElement
    const tag = orig.tagName.toLowerCase()
    const isHtmlInForeign = orig.namespaceURI !== svgNs
    const isSvgText = tag === "text" || tag === "tspan" || tag === "foreignobject"
    const props = isHtmlInForeign || isSvgText ? SVG_TEXT_STYLE_PROPS : SVG_SHAPE_STYLE_PROPS
    try {
      const cs = window.getComputedStyle(orig)
      for (const prop of props) {
        const val = cs.getPropertyValue(prop)
        if (val) clone.style.setProperty(prop, val)
      }
    } catch {
      // ignore computed style errors
    }
  }
}

function cloneSvgForViewer(svgEl: SVGSVGElement, width: number, height: number): SVGSVGElement {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  copySvgDescendantStyles(svgEl, clone)
  if (!clone.getAttribute("viewBox") && width > 0 && height > 0) {
    clone.setAttribute("viewBox", `0 0 ${width} ${height}`)
  }
  clone.removeAttribute("width")
  clone.removeAttribute("height")
  clone.style.removeProperty("width")
  clone.style.removeProperty("height")
  clone.style.removeProperty("max-width")
  clone.style.removeProperty("max-height")
  clone.classList.add("htdr-iv-svg")
  return clone
}

function findOutermostSvg(el: Element): SVGSVGElement | null {
  let current: Element | null = el
  let outermost: SVGSVGElement | null = null
  while (current) {
    if (current.tagName.toLowerCase() === "svg") {
      outermost = current as unknown as SVGSVGElement
    }
    current = current.parentElement
  }
  return outermost
}

function isLikelyFigureLinkHref(href: string | null): boolean {
  if (!href) return false
  return (
    /\.(png|jpe?g|gif|webp|avif|svg|tiff?)(\?.*|#.*)?$/i.test(href) || /\/figures?\//i.test(href)
  )
}

export function resolveClickableFigure(
  eventTarget: EventTarget | null,
): { element: Element; payload: FigurePayload } | null {
  if (!eventTarget || typeof (eventTarget as Element).closest !== "function") {
    return null
  }
  const el = eventTarget as Element
  if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) {
    return null
  }

  // Check enclosing <svg> first so composite SVGs containing <foreignObject><img> open as a single unit.
  const svgEl = findOutermostSvg(el)
  if (svgEl) {
    if (svgEl.closest(EXCLUDED_ANCESTOR_SELECTOR)) return null
    // Preserve interactive links inside SVG diagrams.
    const innerLink = el.closest("a")
    if (innerLink && svgEl.contains(innerLink)) return null
    const { width, height } = getElementDimensions(svgEl)
    if (meetsStandaloneFigureSize(width, height)) {
      const figureContainer = findFigureContainer(svgEl)
      const caption = extractFigureCaption(svgEl, figureContainer)
      return {
        element: svgEl,
        payload: {
          kind: "svg",
          alt: normalizeCaptionText(svgEl.getAttribute("aria-label")),
          svgElement: cloneSvgForViewer(svgEl, width, height),
          naturalWidth: width,
          naturalHeight: height,
          caption,
        },
      }
    }
  }

  // Check if clicking an <img> directly
  if (el.tagName.toLowerCase() === "img") {
    const img = el as HTMLImageElement
    const src = img.currentSrc || img.getAttribute("src") || img.src || ""
    if (!src) return null

    const figureContainer = findFigureContainer(img)
    const { width, height } = getElementDimensions(img)
    if (figureContainer) {
      if (
        (width > 0 && width < MIN_FIGURE_IMG_DIM) ||
        (height > 0 && height < MIN_FIGURE_IMG_DIM)
      ) {
        return null
      }
    } else {
      if (!meetsStandaloneFigureSize(width, height)) {
        return null
      }
      // Don't hijack navigation links on non-figure images (banners, logos, author cards, etc.).
      const wrappingLink = img.closest("a[href]")
      if (wrappingLink && !isLikelyFigureLinkHref(wrappingLink.getAttribute("href"))) {
        return null
      }
    }

    const caption = extractFigureCaption(img, figureContainer)
    return {
      element: img,
      payload: {
        kind: "img",
        src,
        alt: normalizeCaptionText(img.getAttribute("alt")),
        naturalWidth: img.naturalWidth || width || 600,
        naturalHeight: img.naturalHeight || height || 420,
        caption,
      },
    }
  }

  return null
}

function getViewportSize(): { width: number; height: number } {
  if (typeof window === "undefined") return { width: 1280, height: 800 }
  return {
    width: window.innerWidth > 0 ? window.innerWidth : 1280,
    height: window.innerHeight > 0 ? window.innerHeight : 800,
  }
}

export function clampCaptionHeight(captionHeight: number, windowHeight: number): number {
  const maxAllowed = Math.max(MIN_CAPTION_HEIGHT, windowHeight - MIN_IMAGE_STAGE_HEIGHT)
  return Math.round(Math.max(MIN_CAPTION_HEIGHT, Math.min(maxAllowed, captionHeight)))
}

export function estimateCaptionHeight(caption: string, windowWidth: number): number {
  const trimmed = caption.trim()
  if (!trimmed) return MIN_CAPTION_HEIGHT
  const innerWidth = Math.max(160, windowWidth - 32)
  const charsPerLine = Math.max(20, Math.floor(innerWidth / 7.6))
  const paragraphs = trimmed.split(/\n+/)
  let lines = 0
  for (const para of paragraphs) {
    lines += Math.max(1, Math.ceil(para.length / charsPerLine))
  }
  const estimated = lines * 22 + 28
  return Math.round(Math.max(MIN_CAPTION_HEIGHT, Math.min(MAX_DEFAULT_CAPTION_HEIGHT, estimated)))
}

export function clampZoom(zoom: number): number {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom))
  return Math.round(clamped * 1000) / 1000
}

export function openImageViewer(payload: FigurePayload): ViewerWindowState {
  const vp = getViewportSize()
  const maxW = Math.max(MIN_VIEWER_WIDTH, Math.min(1120, Math.round(vp.width * 0.84)))
  const maxH = Math.max(MIN_VIEWER_HEIGHT, Math.min(820, Math.round(vp.height * 0.82)))

  const natW = payload.naturalWidth > 0 ? payload.naturalWidth : 800
  const natH = payload.naturalHeight > 0 ? payload.naturalHeight : 560
  const aspect = natW / natH

  // Scale generously so figure details are clearly readable on open.
  const targetW = Math.max(680, Math.round(natW * 1.4) + 32)
  let width = Math.min(maxW, targetW)
  let height = Math.round(width / aspect)
  if (height > maxH) {
    height = maxH
    width = Math.round(height * aspect)
  } else if (height < 360 && maxH >= 360) {
    height = Math.min(maxH, Math.max(height, 360))
  }
  width = Math.max(MIN_VIEWER_WIDTH, Math.min(maxW, width))
  height = Math.max(MIN_VIEWER_HEIGHT, Math.min(maxH, height))

  const offsetIndex = viewerWindows.value.length % 6
  const cascade = offsetIndex * 28
  const baseX = Math.max(16, Math.round((vp.width - width) / 2) + cascade - 40)
  const baseY = Math.max(48, Math.round((vp.height - height) / 2) + cascade - 40)
  const x = Math.max(12, Math.min(Math.max(12, vp.width - width - 12), baseX))
  const y = Math.max(12, Math.min(Math.max(12, vp.height - height - 12), baseY))

  topZIndex += 1
  const win: ViewerWindowState = {
    id: `htdr-iv-${nextWindowSeq++}`,
    payload,
    x,
    y,
    width,
    height,
    zIndex: topZIndex,
    zoom: 1,
    panX: 0,
    panY: 0,
    showCaption: false,
    captionHeight: estimateCaptionHeight(payload.caption, width),
    hasCustomCaptionHeight: false,
  }

  viewerWindows.value = [...viewerWindows.value, win]
  return win
}

export function closeImageViewer(id: string): void {
  viewerWindows.value = viewerWindows.value.filter((w) => w.id !== id)
}

export function closeTopImageViewer(): boolean {
  const list = viewerWindows.value
  if (list.length === 0) return false
  let top = list[0]
  for (const item of list) {
    if (item.zIndex >= top.zIndex) top = item
  }
  closeImageViewer(top.id)
  return true
}

export function closeAllImageViewers(): void {
  viewerWindows.value = []
}

export function focusImageViewer(id: string): void {
  const list = viewerWindows.value
  const target = list.find((w) => w.id === id)
  if (!target) return
  if (target.zIndex === topZIndex) return
  topZIndex += 1
  viewerWindows.value = list.map((w) => (w.id === id ? { ...w, zIndex: topZIndex } : w))
}

export function updateImageViewer(id: string, patch: Partial<ViewerWindowState>): void {
  viewerWindows.value = viewerWindows.value.map((w) => {
    if (w.id !== id) return w
    const nextHeight = patch.height ?? w.height
    const nextShowCaption = patch.showCaption ?? w.showCaption
    const shouldClampCaption =
      patch.captionHeight !== undefined || (patch.height !== undefined && nextShowCaption)
    const nextCaptionHeight = shouldClampCaption
      ? clampCaptionHeight(patch.captionHeight ?? w.captionHeight, nextHeight)
      : w.captionHeight
    return {
      ...w,
      ...patch,
      captionHeight: nextCaptionHeight,
    }
  })
}

function resolveOverlaidFigureAtPoint(
  eventTarget: EventTarget | null,
  clientX: number,
  clientY: number,
): { element: Element; payload: FigurePayload } | null {
  if (!eventTarget || typeof (eventTarget as Element).closest !== "function") {
    return null
  }
  const el = eventTarget as Element
  if (el.closest(EXCLUDED_ANCESTOR_SELECTOR) || el.closest(CAPTION_SELECTOR)) {
    return null
  }
  const figureContainer = findFigureContainer(el)
  if (!figureContainer) return null

  const mediaCandidates = Array.from(figureContainer.querySelectorAll("svg, img"))
  for (const candidate of mediaCandidates) {
    if (typeof candidate.getBoundingClientRect !== "function") continue
    const rect = candidate.getBoundingClientRect()
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const resolved = resolveClickableFigure(candidate)
      if (resolved) return resolved
    }
  }
  return null
}

export function attachFigureClickListener(doc: Document = document): () => void {
  const onClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }

    const selection = typeof window !== "undefined" ? window.getSelection() : null
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return
    }

    const match =
      resolveClickableFigure(event.target) ??
      resolveOverlaidFigureAtPoint(event.target, event.clientX, event.clientY)
    if (!match) return

    // Intercept wrapping links so clicking a figure opens the viewer instead of navigating away.
    event.preventDefault()
    event.stopPropagation()
    openImageViewer(match.payload)
  }

  // Use capture phase so figure clicks run before Recogito's container click listener
  // (which calls preventDefault() on non-link clicks) and before publisher lightboxes.
  doc.addEventListener("click", onClick, true)
  return () => {
    doc.removeEventListener("click", onClick, true)
  }
}

function SvgViewerContent({ svgElement }: { svgElement: SVGSVGElement }) {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    host.replaceChildren(svgElement.cloneNode(true))
    return () => {
      host.replaceChildren()
    }
  }, [svgElement])

  return <div ref={hostRef} class="htdr-iv-svg-host" />
}

const RESIZE_EDGES: ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"]

function ImageViewerWindow({ win }: { win: ViewerWindowState }) {
  const [isDragging, setIsDragging] = useState(false)
  const [isResizing, setIsResizing] = useState(false)
  const [isResizingCaption, setIsResizingCaption] = useState(false)

  const hasCaption = win.payload.caption.length > 0
  const captionOpen = win.showCaption && hasCaption
  const effectiveCaptionHeight = captionOpen ? clampCaptionHeight(win.captionHeight, win.height) : 0

  const startWindowMove = (e: PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    focusImageViewer(win.id)
    setIsDragging(true)

    const startX = e.clientX
    const startY = e.clientY
    const originX = win.x
    const originY = win.y
    const winW = win.width
    const winH = win.height

    const onPointerMove = (moveEvent: PointerEvent) => {
      const vp = getViewportSize()
      const nextX = Math.max(
        -winW + 64,
        Math.min(vp.width - 64, originX + (moveEvent.clientX - startX)),
      )
      const nextY = Math.max(
        0,
        Math.min(vp.height - Math.min(48, winH), originY + (moveEvent.clientY - startY)),
      )
      updateImageViewer(win.id, { x: Math.round(nextX), y: Math.round(nextY) })
    }

    const onPointerUp = () => {
      setIsDragging(false)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerUp)
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerUp)
  }

  const startImagePan = (e: PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    focusImageViewer(win.id)
    setIsDragging(true)

    const startX = e.clientX
    const startY = e.clientY
    const originPanX = win.panX
    const originPanY = win.panY

    const onPointerMove = (moveEvent: PointerEvent) => {
      updateImageViewer(win.id, {
        panX: Math.round(originPanX + (moveEvent.clientX - startX)),
        panY: Math.round(originPanY + (moveEvent.clientY - startY)),
      })
    }

    const onPointerUp = () => {
      setIsDragging(false)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerUp)
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerUp)
  }

  const handleStagePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    if (win.zoom > MIN_ZOOM) {
      startImagePan(e)
    } else {
      startWindowMove(e)
    }
  }

  const applyZoom = (computeNext: (currentZoom: number) => number) => {
    const current = viewerWindows.value.find((w) => w.id === win.id) ?? win
    const nextZoom = clampZoom(computeNext(current.zoom))
    if (nextZoom <= MIN_ZOOM) {
      updateImageViewer(win.id, { zoom: MIN_ZOOM, panX: 0, panY: 0 })
    } else {
      const ratio = nextZoom / current.zoom
      updateImageViewer(win.id, {
        zoom: nextZoom,
        panX: Math.round(current.panX * ratio),
        panY: Math.round(current.panY * ratio),
      })
    }
  }

  const handleZoomIn = () => {
    focusImageViewer(win.id)
    applyZoom((z) => z * ZOOM_BUTTON_STEP)
  }

  const handleZoomOut = () => {
    focusImageViewer(win.id)
    applyZoom((z) => z / ZOOM_BUTTON_STEP)
  }

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault()
    e.stopPropagation()
    focusImageViewer(win.id)
    if (e.deltaY < 0) {
      applyZoom((z) => z * ZOOM_WHEEL_STEP)
    } else if (e.deltaY > 0) {
      applyZoom((z) => z / ZOOM_WHEEL_STEP)
    }
  }

  const handleDoubleClick = (e: MouseEvent) => {
    e.preventDefault()
    focusImageViewer(win.id)
    applyZoom((z) => (z > MIN_ZOOM ? MIN_ZOOM : 2))
  }

  const handleToggleCaption = () => {
    focusImageViewer(win.id)
    if (!hasCaption) return

    if (!win.showCaption) {
      // Extend the window downward by the caption height so the image stage stays the same size.
      const vp = getViewportSize()
      const desiredCaptionHeight = win.hasCustomCaptionHeight
        ? win.captionHeight
        : estimateCaptionHeight(win.payload.caption, win.width)
      const extra = desiredCaptionHeight + CAPTION_RESIZER_HEIGHT
      const maxWinH = Math.max(MIN_VIEWER_HEIGHT, vp.height - 24)
      const nextHeight = Math.min(maxWinH, win.height + extra)
      const overflowBottom = win.y + nextHeight - (vp.height - 12)
      const nextY = overflowBottom > 0 ? Math.max(12, win.y - overflowBottom) : win.y
      updateImageViewer(win.id, {
        showCaption: true,
        captionHeight: desiredCaptionHeight,
        height: nextHeight,
        y: nextY,
        preCaptionHeight: win.height,
        preCaptionY: win.y,
      })
    } else {
      const shrink = effectiveCaptionHeight + CAPTION_RESIZER_HEIGHT
      const nextHeight =
        win.preCaptionHeight !== undefined
          ? win.preCaptionHeight
          : Math.max(MIN_VIEWER_HEIGHT, win.height - shrink)
      updateImageViewer(win.id, {
        showCaption: false,
        height: nextHeight,
        y: win.preCaptionY ?? win.y,
        preCaptionHeight: undefined,
        preCaptionY: undefined,
      })
    }
  }

  const handleResizeEdgeStart = (edge: ResizeEdge) => (e: PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    focusImageViewer(win.id)
    setIsResizing(true)

    const startX = e.clientX
    const startY = e.clientY
    const originX = win.x
    const originY = win.y
    const originW = win.width
    const originH = win.height

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY

      let nextX = originX
      let nextY = originY
      let nextW = originW
      let nextH = originH

      if (edge.includes("e")) {
        nextW = Math.max(MIN_VIEWER_WIDTH, originW + dx)
      }
      if (edge.includes("s")) {
        nextH = Math.max(MIN_VIEWER_HEIGHT, originH + dy)
      }
      if (edge.includes("w")) {
        const proposedW = originW - dx
        if (proposedW >= MIN_VIEWER_WIDTH) {
          nextW = proposedW
          nextX = originX + dx
        } else {
          nextW = MIN_VIEWER_WIDTH
          nextX = originX + (originW - MIN_VIEWER_WIDTH)
        }
      }
      if (edge.includes("n")) {
        const proposedH = originH - dy
        if (proposedH >= MIN_VIEWER_HEIGHT) {
          nextH = proposedH
          nextY = Math.max(0, originY + dy)
        } else {
          nextH = MIN_VIEWER_HEIGHT
          nextY = originY + (originH - MIN_VIEWER_HEIGHT)
        }
      }

      updateImageViewer(win.id, {
        x: Math.round(nextX),
        y: Math.round(nextY),
        width: Math.round(nextW),
        height: Math.round(nextH),
        preCaptionHeight: undefined,
        preCaptionY: undefined,
      })
    }

    const onPointerUp = () => {
      setIsResizing(false)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerUp)
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerUp)
  }

  const handleCaptionResizeStart = (e: PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    focusImageViewer(win.id)
    setIsResizingCaption(true)

    const startY = e.clientY
    const originCaptionH = effectiveCaptionHeight
    const winH = win.height

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dy = startY - moveEvent.clientY
      const nextCaptionH = clampCaptionHeight(originCaptionH + dy, winH)
      updateImageViewer(win.id, { captionHeight: nextCaptionH, hasCustomCaptionHeight: true })
    }

    const onPointerUp = () => {
      setIsResizingCaption(false)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerUp)
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerUp)
  }

  const handleCaptionResizerKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 32 : 12
    if (e.key === "ArrowUp") {
      e.preventDefault()
      updateImageViewer(win.id, {
        captionHeight: clampCaptionHeight(effectiveCaptionHeight + step, win.height),
        hasCustomCaptionHeight: true,
      })
    } else if (e.key === "ArrowDown") {
      e.preventDefault()
      updateImageViewer(win.id, {
        captionHeight: clampCaptionHeight(effectiveCaptionHeight - step, win.height),
        hasCustomCaptionHeight: true,
      })
    }
  }

  const dialogLabel = win.payload.alt || "Figure viewer"

  return (
    <div
      id={win.id}
      class={`htdr-iv-window${isDragging ? " dragging" : ""}${isResizing ? " resizing" : ""}`}
      role="dialog"
      aria-label={dialogLabel}
      style={{
        left: `${win.x}px`,
        top: `${win.y}px`,
        width: `${win.width}px`,
        height: `${win.height}px`,
        zIndex: win.zIndex,
      }}
      onPointerDown={() => focusImageViewer(win.id)}
    >
      <div
        class={`htdr-iv-stage${win.zoom > MIN_ZOOM ? " zoomed" : ""}`}
        onPointerDown={handleStagePointerDown}
        onWheel={handleWheel}
        onDblClick={handleDoubleClick}
      >
        <div
          class="htdr-iv-drag-handle"
          title="Drag to move window"
          onPointerDown={startWindowMove}
        >
          <span class="htdr-iv-drag-pill" aria-hidden="true" />
        </div>

        <div
          class="htdr-iv-controls"
          onPointerDown={(e) => e.stopPropagation()}
          onDblClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            class="htdr-iv-round-btn"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={win.zoom >= MAX_ZOOM}
            onClick={handleZoomIn}
          >
            <ZoomInIcon size={14} />
          </button>
          <button
            type="button"
            class="htdr-iv-round-btn"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={win.zoom <= MIN_ZOOM}
            onClick={handleZoomOut}
          >
            <ZoomOutIcon size={14} />
          </button>
          <button
            type="button"
            class={`htdr-iv-round-btn${captionOpen ? " active" : ""}`}
            aria-label={captionOpen ? "Hide caption" : "Show caption"}
            aria-pressed={captionOpen}
            title={
              hasCaption ? (captionOpen ? "Hide caption" : "Show caption") : "No caption available"
            }
            disabled={!hasCaption}
            onClick={handleToggleCaption}
          >
            <CaptionsIcon size={14} />
          </button>
          <button
            type="button"
            class="htdr-iv-round-btn"
            aria-label="Close image viewer"
            title="Close"
            onClick={() => closeImageViewer(win.id)}
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div
          class="htdr-iv-media"
          style={{
            transform: `translate(${win.panX}px, ${win.panY}px) scale(${win.zoom})`,
          }}
        >
          {win.payload.kind === "svg" && win.payload.svgElement ? (
            <SvgViewerContent svgElement={win.payload.svgElement} />
          ) : (
            <img
              src={win.payload.src}
              alt={win.payload.alt}
              class="htdr-iv-img"
              draggable={false}
            />
          )}
        </div>
      </div>

      {captionOpen && (
        <>
          <div
            class={`htdr-iv-caption-resizer${isResizingCaption ? " dragging" : ""}`}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize caption area"
            tabIndex={0}
            onPointerDown={handleCaptionResizeStart}
            onKeyDown={handleCaptionResizerKeyDown}
          />
          <div
            class="htdr-iv-caption"
            style={{ height: `${effectiveCaptionHeight}px` }}
            onPointerDown={(e) => {
              e.stopPropagation()
              focusImageViewer(win.id)
            }}
          >
            {win.payload.caption}
          </div>
        </>
      )}

      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          class={`htdr-iv-resize-handle htdr-iv-resize-${edge}`}
          data-resize-edge={edge}
          onPointerDown={handleResizeEdgeStart(edge)}
        />
      ))}
    </div>
  )
}

export function ImageViewerLayer() {
  const windows = viewerWindows.value

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (viewerWindows.value.length === 0) return
      const realTarget = (
        typeof event.composedPath === "function" ? event.composedPath()[0] : event.target
      ) as HTMLElement | null
      const tag = realTarget?.tagName?.toLowerCase()
      if (tag === "input" || tag === "textarea" || realTarget?.isContentEditable) return
      event.preventDefault()
      closeTopImageViewer()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])

  if (windows.length === 0) return null

  return (
    <div id="htdr-image-viewer-layer" class="htdr-iv-layer">
      {windows.map((win) => (
        <ImageViewerWindow key={win.id} win={win} />
      ))}
    </div>
  )
}

export const IMAGE_VIEWER_LIGHT_DOM_CSS = `
figure img,
figure svg,
[role="figure"] img,
[role="figure"] svg,
.ltx_figure img,
.ltx_figure svg,
.ltx_p > img.ltx_graphics,
.ltx_text > img.ltx_graphics,
.ltx_logical-block img.ltx_graphics,
.ltx_logical-block svg.ltx_picture {
  cursor: zoom-in;
}
.ltx_figure img:active,
.ltx_p > img.ltx_graphics:active,
.ltx_text > img.ltx_graphics:active {
  transform: none !important;
  transition: none !important;
}
.c-article-section__figure-item a::before,
.c-article-section__figure-item a::after {
  pointer-events: none !important;
}
`

export const IMAGE_VIEWER_CSS = `
/* Floating Image Viewer */
.htdr-iv-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: ${BASE_Z_INDEX};
}
.htdr-iv-window {
  /* Keep light theme so dark-ink paper figures and SVGs stay crisp even in dark mode */
  color-scheme: light;
  --htdr-bg-canvas: #ffffff;
  --htdr-bg-surface: #ffffff;
  --htdr-bg-overlay: rgba(255, 255, 255, 0.94);
  --htdr-bg-subtle: var(--htdr-taupe-100);
  --htdr-bg-surface-hover: var(--htdr-taupe-200);
  --htdr-border: var(--htdr-taupe-300);
  --htdr-text-primary: var(--htdr-taupe-900);
  --htdr-text-muted: var(--htdr-taupe-700);
  --htdr-text-dim: var(--htdr-taupe-600);
  --htdr-accent-primary: var(--htdr-taupe-250);
  --htdr-accent-text: var(--htdr-taupe-925);
  --htdr-accent-border: var(--htdr-taupe-400);
  --htdr-shadow-sm: 0 2px 8px rgba(36, 32, 30, 0.12), 0 1px 2px rgba(36, 32, 30, 0.08);
  --htdr-shadow-md: 0 10px 30px rgba(36, 32, 30, 0.22), 0 2px 8px rgba(36, 32, 30, 0.12);
  position: fixed;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: 10px;
  box-shadow: var(--htdr-shadow-md);
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
}
.htdr-iv-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: ${MIN_IMAGE_STAGE_HEIGHT}px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: var(--htdr-bg-canvas);
  cursor: grab;
  padding: 12px;
}
.htdr-iv-window.dragging .htdr-iv-stage {
  cursor: grabbing;
}
.htdr-iv-drag-handle {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  z-index: 3;
}
.htdr-iv-window.dragging .htdr-iv-drag-handle {
  cursor: grabbing;
}
.htdr-iv-drag-pill {
  width: 34px;
  height: 4px;
  border-radius: 9999px;
  background: var(--htdr-text-dim);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.htdr-iv-stage.zoomed .htdr-iv-drag-pill,
.htdr-iv-window:hover .htdr-iv-drag-pill {
  opacity: 0.4;
}
.htdr-iv-drag-handle:hover .htdr-iv-drag-pill,
.htdr-iv-window.dragging .htdr-iv-drag-pill {
  opacity: 0.7;
}
.htdr-iv-controls {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  z-index: 4;
}
.htdr-iv-round-btn {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid var(--htdr-border);
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  box-shadow: var(--htdr-shadow-sm);
  backdrop-filter: blur(8px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease, transform 0.1s ease;
}
.htdr-iv-round-btn:hover:not(:disabled) {
  background: var(--htdr-bg-surface-hover);
}
.htdr-iv-round-btn:active:not(:disabled) {
  transform: scale(0.95);
}
.htdr-iv-round-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.htdr-iv-round-btn.active {
  background: var(--htdr-accent-primary);
  color: var(--htdr-accent-text);
  border-color: var(--htdr-accent-border);
}
.htdr-iv-media {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: center center;
  will-change: transform;
}
.htdr-iv-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  pointer-events: none;
}
.htdr-iv-svg-host {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.htdr-iv-svg {
  max-width: 100%;
  max-height: 100%;
  width: 100%;
  height: 100%;
  display: block;
}
.htdr-iv-caption-resizer {
  flex: 0 0 6px;
  cursor: row-resize;
  background: var(--htdr-border);
  position: relative;
  transition: background 0.12s ease;
}
.htdr-iv-caption-resizer::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 32px;
  height: 2px;
  border-radius: 9999px;
  background: var(--htdr-text-dim);
  opacity: 0.6;
}
.htdr-iv-caption-resizer:hover,
.htdr-iv-caption-resizer.dragging,
.htdr-iv-caption-resizer:focus-visible {
  background: var(--htdr-accent-primary);
}
.htdr-iv-caption {
  flex: 0 0 auto;
  overflow-y: auto;
  padding: 12px 16px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface);
  user-select: text;
  -webkit-user-select: text;
  white-space: pre-line;
  word-break: break-word;
}
.htdr-iv-resize-handle {
  position: absolute;
  z-index: 5;
}
.htdr-iv-resize-n {
  top: 0;
  left: 8px;
  right: 8px;
  height: 5px;
  cursor: ns-resize;
}
.htdr-iv-resize-s {
  bottom: 0;
  left: 8px;
  right: 8px;
  height: 5px;
  cursor: ns-resize;
}
.htdr-iv-resize-e {
  top: 8px;
  bottom: 8px;
  right: 0;
  width: 5px;
  cursor: ew-resize;
}
.htdr-iv-resize-w {
  top: 8px;
  bottom: 8px;
  left: 0;
  width: 5px;
  cursor: ew-resize;
}
.htdr-iv-resize-ne {
  top: 0;
  right: 0;
  width: 10px;
  height: 10px;
  cursor: nesw-resize;
}
.htdr-iv-resize-nw {
  top: 0;
  left: 0;
  width: 10px;
  height: 10px;
  cursor: nwse-resize;
}
.htdr-iv-resize-se {
  bottom: 0;
  right: 0;
  width: 10px;
  height: 10px;
  cursor: nwse-resize;
}
.htdr-iv-resize-sw {
  bottom: 0;
  left: 0;
  width: 10px;
  height: 10px;
  cursor: nesw-resize;
}
`
