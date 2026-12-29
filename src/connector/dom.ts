/**
 * In-memory DOM cloning, form state synchronization, structural DOM pruning,
 * canvas rasterization, and declarative shadow DOM serialization.
 */

import { DEFAULT_SETTINGS } from "../shared/settings.ts"
import type { DomCloneOptions } from "./types.ts"

export interface CanvasSnapshot {
  id: string
  dataUrl: string
  buffer: Uint8Array
  contentType: string
}

export interface PreparedDomResult {
  root: HTMLElement
  html: string
  canvasSnapshots: CanvasSnapshot[]
}

export const DEFAULT_PRUNE_SELECTORS = DEFAULT_SETTINGS.pruneSelectors

/**
 * Converts a Base64 data: URI to a binary Uint8Array and extracted MIME type.
 */
export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; contentType: string } {
  const parts = dataUrl.split(",")
  const mimeMatch = parts[0]?.match(/:(.*?);/)
  const contentType = mimeMatch ? mimeMatch[1] : "image/png"
  const base64Data = parts[1] || ""
  const binaryString = atob(base64Data)
  const bytes = new Uint8Array(binaryString.length)
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i)
  }
  return { bytes, contentType }
}

/**
 * Recursively serializes open shadow roots into Declarative Shadow DOM templates.
 * Skips connector UI hosts and keeps children aligned 1-to-1.
 */
export function serializeShadowRoots(liveElement: Element, clonedElement: Element): void {
  // Exclude connector UI elements from both sides to prevent UI leaks
  if (
    liveElement.id === "htdr-connector-host" ||
    liveElement.hasAttribute("data-htdr-connector-ui") ||
    clonedElement.id === "htdr-connector-host" ||
    clonedElement.hasAttribute("data-htdr-connector-ui")
  ) {
    return
  }

  if ("shadowRoot" in liveElement && liveElement.shadowRoot) {
    const shadowRoot = liveElement.shadowRoot
    if (shadowRoot.mode === "open") {
      const template = clonedElement.ownerDocument.createElement("template")
      template.setAttribute("shadowrootmode", "open")
      for (const child of Array.from(shadowRoot.childNodes)) {
        template.content.appendChild(clonedElement.ownerDocument.importNode(child, true))
      }
      clonedElement.prepend(template)
    }
  }

  const isConnector = (el: Element) =>
    el.id === "htdr-connector-host" || el.hasAttribute("data-htdr-connector-ui")

  // Exclude connector UI elements from live children
  const liveChildren = Array.from(liveElement.children).filter((el) => !isConnector(el))

  // Exclude injected <template shadowrootmode> and connector UI from cloned children
  // to maintain exact index parity with liveChildren
  const clonedChildren = Array.from(clonedElement.children).filter(
    (el) => !isConnector(el) && !(el.tagName === "TEMPLATE" && el.hasAttribute("shadowrootmode")),
  )

  const minLen = Math.min(liveChildren.length, clonedChildren.length)
  for (let i = 0; i < minLen; i++) {
    serializeShadowRoots(liveChildren[i], clonedChildren[i])
  }
}

/**
 * Clones the live DOM in-memory, preserves dynamic states, prunes clutter,
 * promotes lazy images, and captures canvas elements.
 */
export function cloneAndPrepareDom(doc: Document, options?: DomCloneOptions): PreparedDomResult {
  const hostname =
    options?.hostname ||
    (typeof globalThis !== "undefined" ? globalThis.location?.hostname || "" : "")

  // 1. Tag dynamic elements in live DOM to reliably sync values into cloned DOM
  const dynamicElements = doc.querySelectorAll("input, textarea, select, details, canvas")
  dynamicElements.forEach((el, index) => {
    el.setAttribute("data-htdr-sync-id", String(index))
  })

  // 2. Perform deep clone
  const clone = doc.documentElement.cloneNode(true) as HTMLElement

  // 3. Serialize Declarative Shadow DOM before removing connector host,
  // matching live and cloned trees accurately
  try {
    serializeShadowRoots(doc.documentElement, clone)
  } catch {
    // Ignore if not supported in test environment
  }

  // 4. Remove injected connector UI from clone
  const connectorHosts = clone.querySelectorAll("#htdr-connector-host, [data-htdr-connector-ui]")
  connectorHosts.forEach((el) => el.remove())

  // 5. Synchronize dynamic form and details states
  const canvasSnapshots: CanvasSnapshot[] = []
  let canvasCounter = 0

  const clonedDynamic = clone.querySelectorAll("[data-htdr-sync-id]")
  clonedDynamic.forEach((clonedEl) => {
    const syncId = clonedEl.getAttribute("data-htdr-sync-id")
    if (!syncId) return

    const liveEl =
      doc.querySelector(`[data-htdr-sync-id="${syncId}"]`) || dynamicElements[parseInt(syncId, 10)]
    if (!liveEl) return

    const tagName = clonedEl.tagName.toUpperCase()
    if (tagName === "INPUT") {
      const input = liveEl as HTMLInputElement
      const type = (input.type || "text").toLowerCase()
      if (type === "checkbox" || type === "radio") {
        if (input.checked) {
          clonedEl.setAttribute("checked", "")
        } else {
          clonedEl.removeAttribute("checked")
        }
      } else {
        clonedEl.setAttribute("value", input.value || "")
      }
    } else if (tagName === "TEXTAREA") {
      const textarea = liveEl as HTMLTextAreaElement
      clonedEl.textContent = textarea.value || ""
      clonedEl.setAttribute("value", textarea.value || "")
    } else if (tagName === "SELECT") {
      const select = liveEl as HTMLSelectElement
      const selectedIndex = select.selectedIndex
      const optList = clonedEl.querySelectorAll("option")
      optList.forEach((opt, idx) => {
        if (idx === selectedIndex) {
          opt.setAttribute("selected", "")
        } else {
          opt.removeAttribute("selected")
        }
      })
    } else if (tagName === "DETAILS") {
      const details = liveEl as HTMLDetailsElement
      if (details.open) {
        clonedEl.setAttribute("open", "")
      } else {
        clonedEl.removeAttribute("open")
      }
    } else if (tagName === "CANVAS") {
      const canvas = liveEl as HTMLCanvasElement
      try {
        if (typeof canvas.toDataURL === "function") {
          const dataUrl = canvas.toDataURL("image/png")
          if (dataUrl && dataUrl.startsWith("data:image/")) {
            const canvasId = `canvas_${canvasCounter++}`
            const { bytes, contentType } = dataUrlToBytes(dataUrl)
            canvasSnapshots.push({
              id: canvasId,
              dataUrl,
              buffer: bytes,
              contentType,
            })

            // Replace <canvas> with <img> pointing to canvas:// ID so it renders offline seamlessly
            const img = clone.ownerDocument.createElement("img")
            for (let a = 0; a < clonedEl.attributes.length; a++) {
              const attr = clonedEl.attributes[a]
              if (attr.name !== "data-htdr-sync-id") {
                img.setAttribute(attr.name, attr.value)
              }
            }
            img.setAttribute("src", `canvas://${canvasId}`)
            img.setAttribute("data-htdr-canvas", canvasId)
            img.setAttribute("data-htdr-original-tag", "canvas")
            clonedEl.replaceWith(img)
          }
        }
      } catch {
        // Tainted canvas or toDataURL not supported
      }
    }
  })

  // Clean up sync IDs in live DOM and cloned DOM now that sync is complete
  dynamicElements.forEach((el) => {
    el.removeAttribute("data-htdr-sync-id")
  })
  clone.querySelectorAll("[data-htdr-sync-id]").forEach((el) => {
    el.removeAttribute("data-htdr-sync-id")
  })

  // 6. Structural DOM Pruning (Pre-Fetch Cleansing)
  const pruneSelectorsMap = options?.pruneSelectors ?? DEFAULT_PRUNE_SELECTORS

  const activeSelectors: string[] = []
  if (pruneSelectorsMap["*"]) {
    activeSelectors.push(...pruneSelectorsMap["*"])
  }

  for (const [hostPattern, selectors] of Object.entries(pruneSelectorsMap)) {
    if (hostPattern === "*") continue
    if (hostname === hostPattern || hostname.endsWith("." + hostPattern)) {
      activeSelectors.push(...selectors)
    }
  }

  for (const selector of activeSelectors) {
    try {
      const targets = clone.querySelectorAll(selector)
      targets.forEach((target) => target.remove())
    } catch {
      // Ignore invalid CSS selector
    }
  }

  // 7. Promote lazy images to eager & resolve lazy sources
  const images = clone.querySelectorAll("img")
  images.forEach((img) => {
    if (img.getAttribute("loading") === "lazy") {
      img.setAttribute("loading", "eager")
    }

    // Check data-src, data-original, or data-srcset
    const currentSrc = img.getAttribute("src") || ""
    const lazySrc =
      img.getAttribute("data-src") ||
      img.getAttribute("data-original") ||
      img.getAttribute("data-lazy-src")
    if (
      lazySrc &&
      (!currentSrc ||
        currentSrc.startsWith("data:image/gif") ||
        currentSrc.startsWith("data:image/svg"))
    ) {
      img.setAttribute("src", lazySrc)
    }

    const lazySrcset = img.getAttribute("data-srcset")
    if (lazySrcset && !img.getAttribute("srcset")) {
      img.setAttribute("srcset", lazySrcset)
    }
  })

  // 8. Media usability, autoplay neutralization & ephemeral blob: sanitization
  const mediaControls = clone.querySelectorAll("video, audio")
  mediaControls.forEach((el) => {
    if (!el.hasAttribute("controls")) {
      el.setAttribute("controls", "")
    }
    el.removeAttribute("autoplay")
    el.setAttribute("preload", "metadata")
  })

  const mediaWithSrc = clone.querySelectorAll("video[src], audio[src], source[src]")
  mediaWithSrc.forEach((el) => {
    const src = el.getAttribute("src")
    if (src && src.trim().toLowerCase().startsWith("blob:")) {
      el.setAttribute("data-htdr-original-src", src)
      el.removeAttribute("src")
      el.setAttribute("data-htdr-blob-skipped", "true")
    }
  })

  const html = "<!DOCTYPE html>\n" + clone.outerHTML

  return {
    root: clone,
    html,
    canvasSnapshots,
  }
}
