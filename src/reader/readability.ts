import { Readability } from "@mozilla/readability"

export interface ReadabilityPruneResult {
  hiddenElements: Element[]
  visuallyHiddenSpriteHolders: Element[]
  layoutTarget: HTMLElement | null
  collapsedAncestors: HTMLElement[]
}

const SKIP_OUTER_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE"])
const STICKY_EXEMPT_TAGS = new Set([
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TH",
  "TD",
  "CAPTION",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
])
const SEMANTIC_CONTAINER_SELECTOR = "article, main, [role='main'], .ltx_document"
const INNER_CLUTTER_SELECTOR = "aside, nav, dialog, [role='dialog']"
const CHROME_ROLE_RE = /^(banner|navigation|contentinfo|complementary|search|dialog)$/i
const ACADEMIC_ASIDE_RE = /author|note|footnote|endnote|corresp|affil|info|abstract/i
const RID_ATTR = "data-htdr-rid"
const MIN_KEPT_TEXT_CHARS = 200
const MAX_ELEMS_TO_PARSE = 100_000

interface CachedPruneEntry {
  firstChild: Element | null
  lastChild: Element | null
  childCount: number
  result: ReadabilityPruneResult | null
}

const pruneCache = new WeakMap<Document, CachedPruneEntry>()

function isInjectedOrAnnotatorElement(el: Element): boolean {
  return (
    el.id === "htdr-root" ||
    el.getAttribute("data-htdr-injected") === "true" ||
    el.classList.contains("r6o-span-highlight-layer") ||
    el.closest("#htdr-root, [data-htdr-injected], .r6o-span-highlight-layer") !== null
  )
}

function isHiddenByStyle(el: Element, win: Window | null): boolean {
  if (el.hasAttribute("hidden")) return true
  if (!win) return false
  const cs = win.getComputedStyle(el)
  return cs.display === "none" || cs.visibility === "hidden"
}

function isSvgSpriteNode(el: Element): boolean {
  return el.tagName.toUpperCase() === "SVG" && el.querySelector("symbol, defs") !== null
}

function containsSvgSprite(el: Element): boolean {
  if (isSvgSpriteNode(el)) return true
  return el.querySelector("svg symbol, svg defs") !== null
}

function hasAnyDescendantIn(el: Element, set: ReadonlySet<Element>): boolean {
  for (const member of set) {
    if (el === member || el.contains(member)) {
      return true
    }
  }
  return false
}

function isAcademicAside(el: Element): boolean {
  const role = (el.getAttribute("role") || "").trim().toLowerCase()
  if (role.startsWith("doc-")) return true
  const clsId = `${typeof el.className === "string" ? el.className : ""} ${el.id || ""}`
  if (ACADEMIC_ASIDE_RE.test(clsId)) return true
  if (
    el.querySelector("sup") &&
    el.querySelector('a[href^="#"]') &&
    (el.textContent || "").trim().length < 600
  ) {
    return true
  }
  return false
}

function isChromeLikeSibling(el: Element): boolean {
  const tag = el.tagName.toUpperCase()
  const role = (el.getAttribute("role") || "").trim()
  if (role && CHROME_ROLE_RE.test(role)) {
    return !(tag === "ASIDE" && isAcademicAside(el))
  }
  if (tag === "NAV" || tag === "DIALOG" || tag === "FOOTER") return true
  if (tag === "ASIDE") return !isAcademicAside(el)
  if (tag === "HEADER") {
    return Array.from(el.querySelectorAll("nav")).some((n) => n.querySelectorAll("a").length >= 4)
  }
  return false
}

function findPrimaryH1(doc: Document, parsedTitle: string, win: Window | null): HTMLElement | null {
  const metaTitle = (
    doc.querySelector('meta[name="citation_title"]')?.getAttribute("content") ||
    parsedTitle ||
    ""
  )
    .trim()
    .toLowerCase()

  const h1s = Array.from(doc.querySelectorAll<HTMLElement>("h1")).filter(
    (h1) => !isInjectedOrAnnotatorElement(h1) && !isHiddenByStyle(h1, win),
  )
  if (h1s.length === 0) return null
  if (metaTitle && h1s.length > 1) {
    const matched = h1s.find((h1) => {
      const text = (h1.textContent || "").trim().toLowerCase()
      return text.length > 0 && (metaTitle.includes(text) || text.includes(metaTitle.slice(0, 30)))
    })
    if (matched) return matched
  }
  return h1s[0]
}

function findMastheadRoot(
  doc: Document,
  primaryH1: HTMLElement,
  maximalRoots: readonly HTMLElement[],
): HTMLElement {
  let cur: HTMLElement = primaryH1
  let parent = cur.parentElement
  while (parent && parent !== doc.body && parent !== doc.documentElement) {
    const containsBody = maximalRoots.some(
      (root) => root !== parent && parent!.contains(root) && !root.contains(primaryH1),
    )
    if (containsBody) break
    const hasSiteNav = Array.from(parent.querySelectorAll("nav")).some(
      (nav) => nav.querySelectorAll("a").length >= 4,
    )
    if (hasSiteNav) break
    cur = parent
    parent = parent.parentElement
  }
  return cur
}

function findLowestCommonAncestor(doc: Document, nodes: readonly HTMLElement[]): HTMLElement {
  if (nodes.length === 0) return doc.body
  let lca: HTMLElement | null = nodes[0]
  while (lca && lca !== doc.body && lca !== doc.documentElement) {
    if (nodes.every((node) => lca === node || lca!.contains(node))) {
      return lca
    }
    lca = lca.parentElement
  }
  return doc.body
}

/**
 * Walks live and cloned element trees in lockstep, tagging only cloned elements with
 * `data-htdr-rid` (zero mutations to the live DOM) and stripping injected/annotator UI
 * from the clone before Readability runs.
 */
function tagClonedSubtree(
  liveRoot: Element,
  cloneRoot: Element,
  idToEl: Map<string, Element>,
): void {
  let nextId = 0
  const stack: Array<[Element, Element]> = [[liveRoot, cloneRoot]]
  while (stack.length > 0) {
    const [liveEl, cloneEl] = stack.pop()!
    const liveKids = Array.from(liveEl.children)
    const cloneKids = Array.from(cloneEl.children)
    const len = Math.min(liveKids.length, cloneKids.length)
    for (let i = len - 1; i >= 0; i--) {
      const liveChild = liveKids[i]
      const cloneChild = cloneKids[i]
      if (isInjectedOrAnnotatorElement(liveChild)) {
        cloneChild.remove()
        continue
      }
      const rid = String(nextId++)
      cloneChild.setAttribute(RID_ATTR, rid)
      idToEl.set(rid, liveChild)
      stack.push([liveChild, cloneChild])
    }
  }
}

/**
 * Hides an outer subtree while keeping any nested `<svg>` `<symbol>`/`<defs>` sprites
 * rendered and removing non-sprite sibling text/links from tab order and the a11y tree.
 */
function hideElementPreservingSprites(
  el: Element,
  hiddenSet: Set<Element>,
  spriteHolderSet: Set<Element>,
): void {
  if (hiddenSet.has(el) || spriteHolderSet.has(el)) return
  if (isSvgSpriteNode(el)) return

  if (!containsSvgSprite(el)) {
    hiddenSet.add(el)
    return
  }

  // Descend so non-sprite siblings inside the holder get `display: none` (not focusable),
  // while only the minimal wrapper around the sprite stays visually hidden.
  spriteHolderSet.add(el)
  for (const child of Array.from(el.children)) {
    if (SKIP_OUTER_TAGS.has(child.tagName.toUpperCase()) || isSvgSpriteNode(child)) continue
    if (!containsSvgSprite(child)) {
      hiddenSet.add(child)
    } else {
      hideElementPreservingSprites(child, hiddenSet, spriteHolderSet)
    }
  }
}

function isCacheEntryValid(body: HTMLElement, entry: CachedPruneEntry): boolean {
  if (
    entry.firstChild !== body.firstElementChild ||
    entry.lastChild !== body.lastElementChild ||
    entry.childCount !== body.childElementCount
  ) {
    return false
  }
  if (!entry.result) return true
  const { hiddenElements, visuallyHiddenSpriteHolders, layoutTarget, collapsedAncestors } =
    entry.result
  if (layoutTarget && !layoutTarget.isConnected) return false
  return (
    hiddenElements.every((el) => el.isConnected) &&
    visuallyHiddenSpriteHolders.every((el) => el.isConnected) &&
    collapsedAncestors.every((el) => el.isConnected)
  )
}

/**
 * Runs Mozilla Readability on a tagged clone of the document and inverts the selection
 * into non-destructive keep-path hiding (outer-only spine pruning + conservative inner
 * chrome hiding) along with the main layout target and collapsible grid/flex wrappers.
 */
export function computeReadabilityPrune(doc: Document): ReadabilityPruneResult | null {
  const body = doc.body
  if (!body) return null

  const cached = pruneCache.get(doc)
  if (cached && isCacheEntryValid(body, cached)) {
    return cached.result
  }

  const result = computeReadabilityPruneUncached(doc, body)
  pruneCache.set(doc, {
    firstChild: body.firstElementChild,
    lastChild: body.lastElementChild,
    childCount: body.childElementCount,
    result,
  })
  return result
}

function computeReadabilityPruneUncached(
  doc: Document,
  body: HTMLElement,
): ReadabilityPruneResult | null {
  const win = doc.defaultView
  const idToEl = new Map<string, Element>()

  let parsed: ReturnType<Readability["parse"]> = null
  try {
    const docClone = doc.cloneNode(true) as Document
    if (!docClone.body) return null
    tagClonedSubtree(body, docClone.body, idToEl)
    const reader = new Readability(docClone, {
      keepClasses: true,
      charThreshold: MIN_KEPT_TEXT_CHARS,
      maxElemsToParse: MAX_ELEMS_TO_PARSE,
    })
    parsed = reader.parse()
  } catch {
    return null
  }

  if (!parsed?.content) return null

  const tpl = doc.createElement("template")
  tpl.innerHTML = parsed.content
  const survivedEls = new Set<HTMLElement>()
  tpl.content.querySelectorAll(`[${RID_ATTR}]`).forEach((node) => {
    const rid = node.getAttribute(RID_ATTR)
    if (!rid) return
    const liveEl = idToEl.get(rid)
    if (liveEl instanceof HTMLElement) survivedEls.add(liveEl)
  })

  if (survivedEls.size === 0) return null

  // 1. Maximal (non-nested) roots among survived elements
  const maximalRoots: HTMLElement[] = []
  for (const el of survivedEls) {
    let hasSurvivedAncestor = false
    let parent = el.parentElement
    while (parent && parent !== body && parent !== doc.documentElement) {
      if (survivedEls.has(parent)) {
        hasSurvivedAncestor = true
        break
      }
      parent = parent.parentElement
    }
    if (!hasSurvivedAncestor) maximalRoots.push(el)
  }

  if (maximalRoots.length === 0) return null

  // 2. Anchor primary H1 & masthead if Readability stripped it into parsed.title
  const keepRoots: HTMLElement[] = [...maximalRoots]
  const primaryH1 = findPrimaryH1(doc, parsed.title ?? "", win)
  const h1Covered =
    primaryH1 !== null && keepRoots.some((root) => root === primaryH1 || root.contains(primaryH1))
  let mastheadRoot: HTMLElement | null = null
  if (primaryH1 && !h1Covered) {
    mastheadRoot = findMastheadRoot(doc, primaryH1, maximalRoots)
    keepRoots.push(mastheadRoot)
  }

  // Safety check: ensure the kept roots contain meaningful article text
  const keptTextLen = keepRoots.reduce(
    (sum, root) => sum + (root.textContent || "").trim().length,
    0,
  )
  if (keptTextLen < MIN_KEPT_TEXT_CHARS) return null

  // 3. Build ancestor spine set from keepRoots up to body
  const spineSet = new Set<HTMLElement>([body])
  const keepRootSet = new Set<HTMLElement>(keepRoots)
  for (const root of keepRoots) {
    let cur: HTMLElement | null = root
    while (cur && cur !== doc.documentElement) {
      spineSet.add(cur)
      cur = cur.parentElement
    }
  }

  // Find the nearest enclosing semantic article container (<article>, <main>, [role=main], .ltx_document)
  // At or below it, only hide chrome-like siblings so sibling abstracts, references, and appendices stay intact.
  const lca = findLowestCommonAncestor(doc, keepRoots)
  const semanticBoundary =
    lca !== body ? lca.closest<HTMLElement>(SEMANTIC_CONTAINER_SELECTOR) : null

  // 4. Outer-only spine pruning: mark non-spine siblings along the spine for hiding
  const hiddenSet = new Set<Element>()
  const spriteHolderSet = new Set<Element>()

  for (const anc of spineSet) {
    if (anc === doc.documentElement || keepRootSet.has(anc)) continue
    const insideSemanticBoundary =
      semanticBoundary !== null && (anc === semanticBoundary || semanticBoundary.contains(anc))

    for (const child of Array.from(anc.children)) {
      if (child instanceof HTMLElement && spineSet.has(child)) continue
      if (isInjectedOrAnnotatorElement(child)) continue
      if (SKIP_OUTER_TAGS.has(child.tagName.toUpperCase())) continue
      if (isSvgSpriteNode(child)) continue
      if (insideSemanticBoundary && !isChromeLikeSibling(child)) continue
      hideElementPreservingSprites(child, hiddenSet, spriteHolderSet)
    }
  }

  // 5. Conservative inner clutter pass: hide Readability-dropped nav/dialog/non-academic aside
  //    and non-full-height fixed/sticky bars inside body keepRoots (skipping the masthead root)
  const viewportHeight = win?.innerHeight || doc.documentElement?.clientHeight || 0
  for (const root of keepRoots) {
    if (root === mastheadRoot) continue

    for (const el of Array.from(root.querySelectorAll<HTMLElement>(INNER_CLUTTER_SELECTOR))) {
      if (isInjectedOrAnnotatorElement(el)) continue
      if (primaryH1 && (el === primaryH1 || el.contains(primaryH1))) continue
      if (el.tagName.toUpperCase() === "ASIDE" && isAcademicAside(el)) continue
      if (hasAnyDescendantIn(el, survivedEls)) continue
      hideElementPreservingSprites(el, hiddenSet, spriteHolderSet)
    }

    if (win) {
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        if (hiddenSet.has(el) || spriteHolderSet.has(el)) continue
        if (isInjectedOrAnnotatorElement(el)) continue
        if (STICKY_EXEMPT_TAGS.has(el.tagName.toUpperCase())) continue
        if (primaryH1 && (el === primaryH1 || el.contains(primaryH1))) continue
        const cs = win.getComputedStyle(el)
        if (cs.position !== "fixed" && cs.position !== "sticky") continue
        if (hasAnyDescendantIn(el, survivedEls)) continue
        const rect =
          typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null
        if (viewportHeight > 0 && rect && rect.height >= viewportHeight * 0.5) continue
        hideElementPreservingSprites(el, hiddenSet, spriteHolderSet)
      }
    }
  }

  // 6. Compute layout target and collapsible single-child wrappers along the spine
  const layoutTarget =
    semanticBoundary && semanticBoundary !== body ? semanticBoundary : lca !== body ? lca : null
  const collapsedAncestors: HTMLElement[] = []

  if (layoutTarget && win) {
    const viewportWidth = doc.documentElement?.clientWidth || win.innerWidth || 0
    let anc = layoutTarget.parentElement
    while (anc && anc !== body && anc !== doc.documentElement) {
      const remainingVisibleChildren = Array.from(anc.children).filter((ch) => {
        if (SKIP_OUTER_TAGS.has(ch.tagName.toUpperCase())) return false
        if (isInjectedOrAnnotatorElement(ch)) return false
        if (hiddenSet.has(ch) || spriteHolderSet.has(ch)) return false
        return !isHiddenByStyle(ch, win)
      })
      if (remainingVisibleChildren.length === 1) {
        const cs = win.getComputedStyle(anc)
        const isFlexGrid = /flex|grid/.test(cs.display)
        const isFloated = Boolean(cs.float && cs.float !== "none")
        const rect =
          typeof anc.getBoundingClientRect === "function" ? anc.getBoundingClientRect() : null
        const isNarrow =
          viewportWidth > 0 && rect !== null && rect.width > 0 && rect.width < viewportWidth * 0.9
        if (isFlexGrid || isFloated || isNarrow) {
          collapsedAncestors.push(anc)
        }
      }
      anc = anc.parentElement
    }
  }

  if (hiddenSet.size === 0 && spriteHolderSet.size === 0 && !layoutTarget) {
    return null
  }

  return {
    hiddenElements: Array.from(hiddenSet),
    visuallyHiddenSpriteHolders: Array.from(spriteHolderSet),
    layoutTarget,
    collapsedAncestors,
  }
}
