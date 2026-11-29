import { BIORXIV_MEDRXIV_HOSTS, splitRuleHosts } from "../shared/settings.ts"

const DISCLOSURE_ACTION = /^(?:show|see|read|view|display|reveal|expand)\b/
const CAPTION_LABEL = /\b(?:captions?|legends?)\b/
const TABLE_LABEL = /\b(?:tables?|rows?)\b/
const GENERIC_DISCLOSURE =
  /^(?:(?:show|see|read|view|display|reveal) (?:more|all|the rest)(?: (?:text|details))?|expand(?: for more| all| text| details)?)$/
const OTHER_ACTION = /\b(?:less|zoom|enlarge|viewer|lightbox|full[- ]siz(?:e|ed))\b/
const LOADING_TEXT = /^(?:loading|please wait)(?:[.\s…]*)$/i
const expandedWithoutAria = new WeakMap<HTMLButtonElement, DisclosureState>()

function getLabel(button: HTMLButtonElement): string {
  const labelledBy = button.getAttribute("aria-labelledby")?.trim().split(/\s+/)
  const referencedText = labelledBy
    ?.map((id) => button.ownerDocument.getElementById(id)?.textContent?.trim())
    .join(" ")
    .trim()
  return (referencedText || button.getAttribute("aria-label")?.trim() || button.innerText || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/(?:\.{1,3}|…)$/, "")
    .trimEnd()
}

function findContentForButton(button: HTMLButtonElement): HTMLElement | null {
  const figure = button.closest("figure")
  const view = button.ownerDocument.defaultView
  const expanded = button.getAttribute("aria-expanded")
  if (
    !figure ||
    !view ||
    expanded === "true" ||
    button.matches(':disabled, [aria-disabled="true"], [popovertarget], [commandfor]') ||
    button.closest('[inert], [aria-hidden="true"], details:not([open])') ||
    button.parentElement?.closest('a[href], [role="link"], label, summary') ||
    (button.form && button.type !== "button") ||
    (button.hasAttribute("aria-haspopup") && button.getAttribute("aria-haspopup") !== "false") ||
    !button.getClientRects().length ||
    /^(?:hidden|collapse)$/.test(view.getComputedStyle(button).visibility)
  ) {
    return null
  }

  const label = getLabel(button)
  if (!DISCLOSURE_ACTION.test(label) || OTHER_ACTION.test(label)) return null
  const explicitCaption = CAPTION_LABEL.test(label)
  const explicitTable = TABLE_LABEL.test(label)
  if (!explicitCaption && !explicitTable && !GENERIC_DISCLOSURE.test(label)) return null

  const targetId = button.getAttribute("aria-controls")?.trim()
  const target = targetId ? button.ownerDocument.getElementById(targetId) : null
  if (targetId && (!target || !figure.contains(target))) return null

  const containingCaption = button.closest<HTMLElement>("figcaption")
  const caption = containingCaption?.closest("figure") === figure ? containingCaption : null

  if (expanded !== "false" || !target) {
    return !target && (explicitCaption || label === "see more") ? caption : null
  }

  if (!explicitCaption) {
    const table = target.closest("table") ?? target.querySelector("table")
    if (table?.closest("figure") === figure) return table
    if (explicitTable) return null
  }
  const parentCaption = target.closest<HTMLElement>("figcaption")
  if (parentCaption?.closest("figure") === figure) return parentCaption
  return (
    Array.from(target.querySelectorAll<HTMLElement>("figcaption")).find(
      (caption) => caption.closest("figure") === figure,
    ) ?? null
  )
}

interface DisclosureState {
  textLength: number
  visibleHeight: number
  loading: boolean
}

function readContent(content: HTMLElement, figure: HTMLElement): DisclosureState {
  const view = content.ownerDocument.defaultView!
  const { SHOW_ELEMENT, SHOW_TEXT, FILTER_REJECT, FILTER_ACCEPT, FILTER_SKIP } = view.NodeFilter
  const busyAncestor = content.closest('[aria-busy="true"]')
  let loading = Boolean(busyAncestor && figure.contains(busyAncestor))
  const walker = content.ownerDocument.createTreeWalker(content, SHOW_ELEMENT | SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === node.TEXT_NODE) return FILTER_ACCEPT
      const element = node as Element
      if (element.matches('button, [role="button"], figure, script, style')) return FILTER_REJECT
      if (element.getAttribute("aria-busy") === "true") loading = true
      return FILTER_SKIP
    },
  })
  const text: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? ""
    if (LOADING_TEXT.test(value.trim())) {
      loading = true
    } else {
      text.push(value)
    }
  }
  const textLength = text.join("").replace(/\s+/g, " ").trim().length

  const bounds = content.getBoundingClientRect()
  let { top, bottom } = bounds
  // A wrapper can clip the content without changing its own height.
  for (let parent = content.parentElement; parent; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent)
    if (/^(?:hidden|clip|auto|scroll)$/.test(style.overflowY)) {
      const clipTop = parent.getBoundingClientRect().top + parent.clientTop
      top = Math.max(top, clipTop)
      bottom = Math.min(bottom, clipTop + parent.clientHeight)
    }
    if (parent === figure) break
  }
  return { textLength, visibleHeight: Math.max(0, Math.round(bottom - top)), loading }
}

function grew(before: DisclosureState, after: DisclosureState): boolean {
  return after.textLength > before.textLength || after.visibleHeight > before.visibleHeight + 2
}

function resolveContent(original: HTMLElement, originalFigure: HTMLElement): HTMLElement | null {
  if (original.isConnected && original.closest("figure") === originalFigure) return original
  const doc = original.ownerDocument
  const figure = originalFigure.isConnected ? originalFigure : doc.getElementById(originalFigure.id)
  if (figure?.localName !== "figure") return null

  const byId = doc.getElementById(original.id)
  if (byId?.localName === original.localName && byId.closest("figure") === figure) return byId
  const owned = Array.from(figure.querySelectorAll<HTMLElement>(original.localName)).filter(
    (el) => el.closest("figure") === figure,
  )
  return owned.length === 1 ? owned[0] : null
}

interface Expansion {
  button: HTMLButtonElement
  figure: HTMLElement
  before: DisclosureState
  last: DisclosureState
  changedAt: number
  label: string
  restoring: boolean
}

/**
 * Activates figure caption and table disclosures on the publisher page before it is cloned.
 * Waits briefly for inserted text or newly visible content to settle.
 */
export async function expandFigureDisclosures(doc: Document): Promise<void> {
  const pending = new Map<HTMLElement, Expansion>()
  const clicked = new Set<HTMLButtonElement>()
  let needsRescan = false
  for (let pass = 0; pass === 0 || (pass === 1 && needsRescan); pass++) {
    const batch = new Map<HTMLElement, Expansion>()
    const pendingContent = new Set(
      Array.from(pending, ([content, entry]) => resolveContent(content, entry.figure)),
    )
    for (const button of doc.querySelectorAll<HTMLButtonElement>("figure button")) {
      const content = findContentForButton(button)
      const figure = content?.closest("figure")
      if (
        !content ||
        !figure ||
        clicked.has(button) ||
        batch.has(content) ||
        pendingContent.has(content)
      ) {
        continue
      }
      const before = readContent(content, figure)
      const known = expandedWithoutAria.get(button)
      if (known && !grew(before, known)) continue
      batch.set(content, {
        button,
        figure,
        before,
        last: before,
        changedAt: 0,
        label: getLabel(button),
        restoring: false,
      })
    }
    for (const [content, expansion] of batch) {
      const { button } = expansion
      if (!button.isConnected || !content.isConnected) {
        needsRescan = true
        continue
      }
      if (findContentForButton(button) !== content) continue
      clicked.add(button)
      button.click()
      expansion.changedAt = Date.now()
      pending.set(content, expansion)
    }
  }

  const deadline = Date.now() + 1000
  while (pending.size && Date.now() < deadline) {
    const now = Date.now()
    for (const [content, expansion] of pending) {
      const currentContent = resolveContent(content, expansion.figure)
      const figure = currentContent?.closest("figure")
      if (!currentContent || !figure) continue
      const { before, last, button, label } = expansion
      const current = readContent(currentContent, figure)
      if (
        current.textLength !== last.textLength ||
        current.visibleHeight !== last.visibleHeight ||
        current.loading !== last.loading
      ) {
        expansion.last = current
        expansion.changedAt = now
      }
      if (current.loading || now - expansion.changedAt < 150) continue
      const unchangedUnmarkedToggle =
        button.isConnected && !button.hasAttribute("aria-expanded") && getLabel(button) === label
      if (grew(before, current) || (expansion.restoring && !grew(current, before))) {
        if (unchangedUnmarkedToggle) expandedWithoutAria.set(button, current)
        pending.delete(content)
      } else if (
        !expansion.restoring &&
        unchangedUnmarkedToggle &&
        grew(current, before) &&
        findContentForButton(button) === currentContent
      ) {
        // Some controls keep the same label when they close an already-open caption.
        button.click()
        expansion.restoring = true
        expansion.changedAt = now
      }
    }
    if (pending.size) await new Promise<void>((resolve) => setTimeout(resolve, 40))
  }
}

// Both sites insert lazy-loaded table images inside .table-expansion below the original wrapper.
const HIGHWIRE_TABLE_CONTENT =
  ".table-expansion :is(table tr, img.fragment-table[src], img.fragment-table[data-src])"
const HIGHWIRE_TABLE_HOSTS = splitRuleHosts(BIORXIV_MEDRXIV_HOSTS)

/** Load bioRxiv and medRxiv inline table markup before cloning the publisher page. */
export async function expandHighWireTables(doc: Document, hostname: string): Promise<void> {
  if (!HIGHWIRE_TABLE_HOSTS.some((host) => hostname === host || hostname.endsWith("." + host))) {
    return
  }

  const pending = new Set<Element>()
  for (const link of doc.querySelectorAll<HTMLAnchorElement>(
    ".article.fulltext-view .table.pos-float a.table-expand-inline.highwireTablesMarkupProcessor-processed[data-table-url]",
  )) {
    const container = link.closest(".table.pos-float")
    if (!container || !link.getClientRects().length || pending.has(container)) continue

    const label = link.textContent.trim().toLowerCase().replace(/\s+/g, " ")
    if (label === "view inline") {
      link.click()
      pending.add(container)
    } else if (label === "collapse inline" && !container.querySelector(HIGHWIRE_TABLE_CONTENT)) {
      // The user may have opened the table just before starting capture.
      pending.add(container)
    }
  }

  const deadline = Date.now() + 3000
  while (pending.size) {
    for (const container of pending) {
      const current = container.isConnected ? container : doc.getElementById(container.id)
      if (
        (!container.isConnected && !container.id) ||
        (current?.matches(".article.fulltext-view .table.pos-float") &&
          current.querySelector(HIGHWIRE_TABLE_CONTENT))
      ) {
        pending.delete(container)
      }
    }
    if (Date.now() >= deadline) break
    if (pending.size) await new Promise<void>((resolve) => setTimeout(resolve, 40))
  }
  if (pending.size) {
    console.debug("[htdr] Inline tables still pending after the capture deadline:", pending.size)
  }
}
