/**
 * Dynamic two-state favicon badging for htdr reader tabs.
 *
 * Overlays a top-flush swallowtail bookmark ribbon (x=21, y=-2, w=9, h=15, notch=3.5)
 * with a 2px outer white border onto a 32x32 canvas over the publisher's original favicon:
 * - Unannotated (0 annotations): Open Color Yellow 7 (#f59f00)
 * - Annotated (>=1 annotations): Open Color Lime 7 (#74b816)
 */

export const FAVICON_RIBBON_UNANNOTATED = "#f59f00" // oc-yellow-7
export const FAVICON_RIBBON_ANNOTATED = "#74b816" // oc-lime-7
export const FAVICON_SIZE = 32

const ORIGINAL_FAVICON_ATTR = "data-htdr-original-favicon"
const FAVICON_STATE_ATTR = "data-htdr-favicon-state"
const FAVICON_COLOR_ATTR = "data-htdr-favicon-color"

/** Cache of loaded original publisher favicon images keyed by resolved href. */
const imageCache = new Map<string, HTMLImageElement | null>()

/** Latest requested annotation state per Document to prevent stale async image loads from overwriting newer state. */
const latestStateByDoc = new WeakMap<Document, boolean>()

/**
 * Clears the in-memory favicon image cache (primarily for unit tests).
 */
export function resetFaviconCache(): void {
  imageCache.clear()
}

/**
 * Draws the top-flush swallowtail ribbon with a 2px outer white cutout border
 * onto a 32x32 2D canvas context.
 */
export function drawSwallowtailRibbon(ctx: CanvasRenderingContext2D, ribbonColor: string): void {
  const x = 21
  const y = -2
  const w = 9
  const h = 15
  const notch = 3.5

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x + w / 2, y + h - notch)
  ctx.lineTo(x, y + h)
  ctx.closePath()

  // 1. Stroke FIRST with lineWidth=4 so the outer 2px forms a crisp white
  //    cutout border at x=[19..21] and x=[30..32] without clipping.
  ctx.lineWidth = 4
  ctx.lineJoin = "round"
  ctx.strokeStyle = "#FFFFFF"
  ctx.stroke()

  // 2. Fill SECOND on top of the inner half of the stroke so the full
  //    9px ribbon body [21..30] is 100% solid color.
  ctx.fillStyle = ribbonColor
  ctx.fill()
  ctx.restore()
}

/**
 * Selects the best existing favicon `<link>` element or creates one in `<head>`.
 */
function resolveIconLinks(doc: Document): {
  primary: HTMLLinkElement
  all: HTMLLinkElement[]
  originalHref: string
} {
  const selectors = [
    "link[rel*='icon'][type='image/svg+xml']",
    "link[rel*='icon'][type='image/png']",
    "link[rel*='icon']",
    "link[rel='apple-touch-icon']",
  ]

  let primary: HTMLLinkElement | null = null
  for (const sel of selectors) {
    const found = doc.querySelector<HTMLLinkElement>(sel)
    if (found) {
      primary = found
      break
    }
  }

  if (!primary) {
    primary = doc.createElement("link")
    primary.rel = "icon"
    primary.type = "image/png"
    primary.setAttribute(ORIGINAL_FAVICON_ATTR, "")
    ;(doc.head || doc.documentElement).appendChild(primary)
  } else if (!primary.hasAttribute(ORIGINAL_FAVICON_ATTR)) {
    const rawHref = primary.getAttribute("href")?.trim() ?? ""
    primary.setAttribute(ORIGINAL_FAVICON_ATTR, rawHref)
  }

  const allIconLinks = Array.from(doc.querySelectorAll<HTMLLinkElement>("link[rel*='icon']"))
  if (!allIconLinks.includes(primary)) {
    allIconLinks.push(primary)
  }
  for (const link of allIconLinks) {
    if (!link.hasAttribute(ORIGINAL_FAVICON_ATTR)) {
      link.setAttribute(ORIGINAL_FAVICON_ATTR, link.getAttribute("href")?.trim() ?? "")
    }
  }

  const originalHref = primary.getAttribute(ORIGINAL_FAVICON_ATTR) ?? ""
  return { primary, all: allIconLinks, originalHref }
}

/**
 * Renders the composite favicon (optional base image + swallowtail ribbon)
 * and returns a PNG data URL, or null if 2D canvas is unsupported.
 * Automatically falls back to a standalone ribbon if the base image taints the canvas.
 */
function renderFaviconDataUrl(
  doc: Document,
  baseImg: HTMLImageElement | null,
  ribbonColor: string,
): string | null {
  try {
    const canvas = doc.createElement("canvas")
    canvas.width = FAVICON_SIZE
    canvas.height = FAVICON_SIZE
    const ctx = canvas.getContext("2d")
    if (!ctx) return null

    ctx.clearRect(0, 0, FAVICON_SIZE, FAVICON_SIZE)
    if (baseImg) {
      try {
        ctx.drawImage(baseImg, 0, 0, FAVICON_SIZE, FAVICON_SIZE)
        drawSwallowtailRibbon(ctx, ribbonColor)
        return canvas.toDataURL("image/png")
      } catch {
        // SecurityError (tainted canvas on file:/// or cross-origin icon) -> fall back to clean canvas
        const fallbackCanvas = doc.createElement("canvas")
        fallbackCanvas.width = FAVICON_SIZE
        fallbackCanvas.height = FAVICON_SIZE
        const fallbackCtx = fallbackCanvas.getContext("2d")
        if (!fallbackCtx) return null
        fallbackCtx.clearRect(0, 0, FAVICON_SIZE, FAVICON_SIZE)
        drawSwallowtailRibbon(fallbackCtx, ribbonColor)
        return fallbackCanvas.toDataURL("image/png")
      }
    }

    drawSwallowtailRibbon(ctx, ribbonColor)
    return canvas.toDataURL("image/png")
  } catch {
    return null
  }
}

function applyFaviconToLinks(
  links: HTMLLinkElement[],
  state: "annotated" | "unannotated",
  ribbonColor: string,
  dataUrl: string | null,
): void {
  for (const link of links) {
    link.setAttribute(FAVICON_STATE_ATTR, state)
    link.setAttribute(FAVICON_COLOR_ATTR, ribbonColor)
    if (dataUrl) {
      link.type = "image/png"
      link.href = dataUrl
    }
  }
}

function loadFaviconImage(href: string): Promise<HTMLImageElement | null> {
  if (!href || typeof Image === "undefined") {
    return Promise.resolve(null)
  }
  if (imageCache.has(href)) {
    return Promise.resolve(imageCache.get(href) ?? null)
  }

  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      imageCache.set(href, result)
      resolve(result)
    }

    const timer = setTimeout(() => finish(null), 1500)
    img.onload = () => finish(img)
    img.onerror = () => finish(null)
    img.src = href
  })
}

/**
 * Updates the document's favicon in-place with the two-state swallowtail ribbon.
 */
export async function updateFaviconBadge(
  hasAnnotations: boolean,
  doc: Document = document,
): Promise<void> {
  if (!doc || (!doc.head && !doc.documentElement)) return

  latestStateByDoc.set(doc, hasAnnotations)
  const state = hasAnnotations ? "annotated" : "unannotated"
  const ribbonColor = hasAnnotations ? FAVICON_RIBBON_ANNOTATED : FAVICON_RIBBON_UNANNOTATED

  const { all, originalHref } = resolveIconLinks(doc)

  // If the original image is already cached (or empty), render immediately and synchronously
  if (!originalHref || imageCache.has(originalHref)) {
    const cachedImg = originalHref ? (imageCache.get(originalHref) ?? null) : null
    const dataUrl = renderFaviconDataUrl(doc, cachedImg, ribbonColor)
    applyFaviconToLinks(all, state, ribbonColor, dataUrl)
    return
  }

  // Render an immediate standalone ribbon first so the tab state is never delayed
  const initialDataUrl = renderFaviconDataUrl(doc, null, ribbonColor)
  applyFaviconToLinks(all, state, ribbonColor, initialDataUrl)

  // Load the publisher's original favicon image and composite once ready
  const loadedImg = await loadFaviconImage(originalHref)
  if (!loadedImg) return

  // Re-check latest state for this document in case annotations changed while image was loading
  const currentHasAnnotations = latestStateByDoc.get(doc) ?? hasAnnotations
  const currentState = currentHasAnnotations ? "annotated" : "unannotated"
  const currentColor = currentHasAnnotations ? FAVICON_RIBBON_ANNOTATED : FAVICON_RIBBON_UNANNOTATED

  const compositedDataUrl = renderFaviconDataUrl(doc, loadedImg, currentColor)
  applyFaviconToLinks(all, currentState, currentColor, compositedDataUrl)
}
