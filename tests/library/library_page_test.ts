// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, expect, test, vi } from "vitest"
import { LibraryApp } from "../../src/library/index.tsx"
import type { LibrarySnapshot } from "../../src/shared/library.ts"
vi.mock("../../src/shared/settings_client.ts", () => ({ connectSettings: () => () => {} }))
let root: HTMLDivElement
const snapshot: LibrarySnapshot = {
  items: [
    {
      id: "alpha",
      path: "/tmp/htdr/documents/alpha",
      title: "Alpha paper",
      authors: ["Ada"],
      sourceUrl: "https://example.org/alpha",
      capturedAt: "2025-01-01T00:00:00Z",
      lastAnnotatedAt: "2026-02-01T00:00:00Z",
      annotationCount: 1,
      noteText: "Quantum apples",
    },
    {
      id: "beta",
      path: "/tmp/htdr/documents/beta",
      title: "Beta <script>",
      capturedAt: "2026-01-01T00:00:00Z",
      annotationCount: 0,
      noteText: "",
    },
  ],
  stats: {
    totalPapers: 2,
    annotatedPapers: 1,
    totalAnnotations: 1,
  },
  warnings: [],
}
async function mount(customSnapshot: LibrarySnapshot = snapshot) {
  root = document.createElement("div")
  document.body.append(root)
  render(h(LibraryApp, {}), root)
  await vi.waitFor(() =>
    expect(root.querySelectorAll("li")).toHaveLength(customSnapshot.items.length),
  )
}
afterEach(() => {
  if (root) {
    render(null, root)
    root.remove()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test("renders headerless Library heading with icon, Settings link, and no loading text", async () => {
  let resolveFetch!: (res: Response) => void
  const fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve
      }),
  )
  vi.stubGlobal("fetch", fetch)
  root = document.createElement("div")
  document.body.append(root)
  render(h(LibraryApp, {}), root)

  expect(root.querySelector("header")).toBeNull()
  expect(root.querySelector("ul")).toBeNull()
  const h1 = root.querySelector("h1")!
  expect(h1.textContent?.trim()).toBe("Library")
  expect(h1.querySelector("svg")).not.toBeNull()
  expect(root.textContent).not.toContain("Loading")
  const rescanBtn = root.querySelector<HTMLButtonElement>(".heading-actions button")!
  expect(rescanBtn.textContent?.trim()).toBe("Rescan")
  expect(rescanBtn.disabled).toBe(false)
  const settingsLink = root.querySelector<HTMLAnchorElement>('.heading-actions a[href="/settings"]')
  expect(settingsLink?.textContent?.trim()).toBe("Settings")

  await vi.waitFor(() => expect(resolveFetch).toBeTypeOf("function"))
  resolveFetch(new Response(JSON.stringify(snapshot)))
  await vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(2))
})

test("searches notes instantly, sorts papers, escapes titles, and focuses search with /", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(snapshot)))
  vi.stubGlobal("fetch", fetch)
  await mount()
  expect(root.querySelector("li h2")?.textContent).toBe("Beta <script>")
  expect(root.querySelector("script")).toBeNull()
  const sort = root.querySelector<HTMLSelectElement>("select")!
  sort.value = "title"
  sort.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(root.querySelector("li h2")?.textContent).toBe("Alpha paper"))
  const search = root.querySelector<HTMLInputElement>("input")!
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }),
  )
  expect(document.activeElement).toBe(search)
  search.value = "apples Ada"
  search.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(1))
  expect(root.textContent).toContain("Showing 1 of 2 papers")
  expect(fetch).toHaveBeenCalledTimes(1)
})

test("paper actions offer icon-only Read and Reveal, plus 3-dot menu with Copy path and Delete", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(snapshot)))
  vi.stubGlobal("fetch", fetch)
  await mount()
  const [betaItem, alphaItem] = Array.from(root.querySelectorAll("li"))
  const titleLink = alphaItem.querySelector<HTMLAnchorElement>('h2 a[href="/read/alpha/"]')!
  expect(titleLink.getAttribute("target")).toBe("_blank")
  expect(titleLink.getAttribute("rel")).toBe("noopener noreferrer")
  const readLink = alphaItem.querySelector<HTMLAnchorElement>('.actions a[href="/read/alpha/"]')!
  expect(readLink.textContent?.trim()).toBe("")
  expect(readLink.getAttribute("aria-label")).toBe("Read Alpha paper")
  expect(readLink.getAttribute("title")).toBe("Read")
  expect(readLink.getAttribute("target")).toBe("_blank")
  expect(readLink.getAttribute("rel")).toBe("noopener noreferrer")
  expect(readLink.innerHTML).toContain("M16 12h2")
  expect(alphaItem.querySelector(".actions")?.textContent).not.toContain("Open original")

  const hostLink = alphaItem.querySelector<HTMLAnchorElement>(".meta a")!
  expect(hostLink.textContent).toBe("example.org")
  expect(hostLink.querySelector("svg")).toBeNull()
  expect(hostLink.getAttribute("href")).toBe("https://example.org/alpha")
  expect(hostLink.getAttribute("target")).toBe("_blank")
  expect(hostLink.getAttribute("rel")).toBe("noopener noreferrer")

  expect(betaItem.querySelector(".meta")).toBeNull()

  render(null, root)
  const extraSnapshot: LibrarySnapshot = {
    ...snapshot,
    items: [
      {
        ...snapshot.items[0],
        id: "unsafe",
        title: "Unsafe paper",
        authors: undefined,
        sourceUrl: "javascript:alert(1)",
        arxivId: "2607.13639v1",
      },
      {
        ...snapshot.items[0],
        id: "arxiv",
        title: "arXiv paper",
        authors: undefined,
        date: "2025/06/23",
        sourceUrl: "https://arxiv.org/html/2607.13639v1",
        arxivId: "2607.13639v1",
      },
    ],
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(extraSnapshot))),
  )
  render(h(LibraryApp, {}), root)
  await vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(2))
  const [arxivCard, unsafeCard] = Array.from(root.querySelectorAll("li"))
  expect(unsafeCard.querySelector(".meta a")).toBeNull()
  expect(unsafeCard.querySelector(".meta")?.textContent).toBe("arXiv 2607.13639v1")
  expect(arxivCard.querySelector(".meta")?.textContent).toBe("arxiv.org2607.13639v1·2025-06-23")
  expect(arxivCard.querySelectorAll(".meta .meta-sep")).toHaveLength(1)
  vi.stubGlobal("fetch", fetch)
  render(null, root)
  render(h(LibraryApp, {}), root)
  await vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(2))

  const revealBtn = root.querySelector<HTMLButtonElement>('[aria-label="Reveal Alpha paper"]')!
  expect(revealBtn).not.toBeNull()
  expect(revealBtn.textContent?.trim()).toBe("")
  expect(revealBtn.getAttribute("title")).toBe("Reveal in folder")
  revealBtn.click()
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/library/alpha/open", { method: "POST" }),
  )
})

test("3-dot menu copies paper path and confirms before moving paper to trash", async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  })
  const afterDeleteSnapshot: LibrarySnapshot = {
    items: [snapshot.items[1]],
    stats: { totalPapers: 1, annotatedPapers: 0, totalAnnotations: 0 },
    warnings: [],
  }
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/library/alpha" && options?.method === "DELETE") {
      return new Response(JSON.stringify({ ok: true, id: "alpha", snapshot: afterDeleteSnapshot }))
    }
    return new Response(JSON.stringify(snapshot))
  })
  vi.stubGlobal("fetch", fetch)
  await mount()

  const moreBtn = root.querySelector<HTMLButtonElement>(
    '[aria-label="More actions for Alpha paper"]',
  )!
  expect(moreBtn.getAttribute("aria-expanded")).toBe("false")
  moreBtn.click()
  await vi.waitFor(() => expect(root.querySelector('[role="menu"]')).not.toBeNull())
  expect(moreBtn.getAttribute("aria-expanded")).toBe("true")

  const menuItems = Array.from(root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
  expect(menuItems.map((b) => b.textContent?.trim())).toEqual(["Copy path", "Delete"])

  // Copy path
  menuItems[0].click()
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("/tmp/htdr/documents/alpha"))
  expect(root.querySelector('[role="menu"]')).toBeNull()
  await vi.waitFor(() =>
    expect(root.querySelector(".status")?.textContent).toContain("Copied path for “Alpha paper”."),
  )

  // Open menu and trigger Delete -> opens confirmation dialog
  moreBtn.click()
  await vi.waitFor(() => expect(root.querySelector('[role="menu"]')).not.toBeNull())
  const deleteMenuItem = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ).find((b) => b.textContent?.trim() === "Delete")!
  deleteMenuItem.click()

  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).not.toBeNull())
  const dialog = root.querySelector('[role="dialog"]')!
  expect(dialog.textContent).toContain("Move paper to trash?")
  expect(dialog.textContent).toContain("Alpha paper")

  // Cancel closes dialog without deleting
  const cancelBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent?.trim() === "Cancel",
  )!
  cancelBtn.click()
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull())
  expect(fetch).not.toHaveBeenCalledWith("/api/library/alpha", { method: "DELETE" })

  // Reopen and confirm delete
  moreBtn.click()
  await vi.waitFor(() => expect(root.querySelector('[role="menu"]')).not.toBeNull())
  Array.from(root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    .find((b) => b.textContent?.trim() === "Delete")!
    .click()
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).not.toBeNull())
  const confirmBtn = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ).find((b) => b.textContent?.trim() === "Move to trash")!
  confirmBtn.click()

  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/library/alpha", { method: "DELETE" }),
  )
  await vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(1))
  expect(root.querySelector('[role="dialog"]')).toBeNull()
  expect(root.querySelector(".status")?.textContent).toContain("Moved “Alpha paper” to trash.")
})

test("formats relative dates up to 7 days and shows annotated date only when sorted by recently annotated", async () => {
  const now = new Date("2026-03-15T12:00:00Z").getTime()
  vi.spyOn(Date, "now").mockReturnValue(now)
  const datedSnapshot: LibrarySnapshot = {
    items: [
      {
        id: "newer",
        title: "Newer saved paper",
        capturedAt: "2026-03-14T12:00:00Z",
        lastAnnotatedAt: "2026-03-12T12:00:00Z",
        annotationCount: 1,
        noteText: "",
      },
      {
        id: "seven",
        title: "Seven days paper",
        capturedAt: "2026-03-08T12:00:00Z",
        lastAnnotatedAt: "2026-03-14T12:00:00Z",
        annotationCount: 2,
        noteText: "",
      },
      {
        id: "eight",
        title: "Eight days paper",
        capturedAt: "2026-03-07T12:00:00Z",
        annotationCount: 0,
        noteText: "",
      },
    ],
    stats: {
      totalPapers: 3,
      annotatedPapers: 2,
      totalAnnotations: 3,
    },
    warnings: [],
  }
  const fetch = vi.fn(async () => new Response(JSON.stringify(datedSnapshot)))
  vi.stubGlobal("fetch", fetch)
  await mount(datedSnapshot)

  const cards = Array.from(root.querySelectorAll("li"))
  expect(cards.map((c) => c.querySelector("h2")?.textContent)).toEqual([
    "Newer saved paper",
    "Seven days paper",
    "Eight days paper",
  ])
  expect(cards[0].querySelector(".activity")?.textContent).toContain("Saved yesterday·1 annotation")
  expect(cards[1].querySelector(".activity")?.textContent).toContain(
    "Saved 7 days ago·2 annotations",
  )
  expect(cards[1].querySelector(".htdr-badge")).toBeNull()
  expect(cards[1].textContent).not.toContain("Annotated")
  expect(cards[2].textContent).toContain(
    `Saved ${new Date("2026-03-07T12:00:00Z").toLocaleDateString()}`,
  )
  expect(cards[2].textContent).not.toContain("0 annotations")
  expect(cards[2].textContent).not.toContain("8 days ago")

  const sort = root.querySelector<HTMLSelectElement>("select")!
  sort.value = "annotated"
  sort.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(root.querySelector("li h2")?.textContent).toBe("Seven days paper"))
  const sortedCards = Array.from(root.querySelectorAll("li"))
  expect(sortedCards.map((c) => c.querySelector("h2")?.textContent)).toEqual([
    "Seven days paper",
    "Newer saved paper",
    "Eight days paper",
  ])
  expect(sortedCards[0].textContent).toContain("Saved 7 days ago")
  expect(sortedCards[0].textContent).toContain("Annotated yesterday")
  expect(sortedCards[1].textContent).toContain("Annotated 3 days ago")
  expect(sortedCards[2].textContent).not.toContain("Annotated")
})

test("decouples Rescan Scanning state from Reveal buttons and silent focus refreshes", async () => {
  let resolveFocus!: (res: Response) => void
  let resolveRescan!: (res: Response) => void
  let resolveReveal!: (res: Response) => void
  let phase: "initial" | "focus" = "initial"
  const fetch = vi.fn((url: string) => {
    if (url === "/api/library/rescan") {
      return new Promise<Response>((resolve) => {
        resolveRescan = resolve
      })
    }
    if (url === "/api/library/alpha/open") {
      return new Promise<Response>((resolve) => {
        resolveReveal = resolve
      })
    }
    if (phase === "focus") {
      return new Promise<Response>((resolve) => {
        resolveFocus = resolve
      })
    }
    return Promise.resolve(new Response(JSON.stringify(snapshot)))
  })
  vi.stubGlobal("fetch", fetch)
  await mount()

  const rescanBtn = root.querySelector<HTMLButtonElement>(".heading-actions button")!
  const revealAlpha = root.querySelector<HTMLButtonElement>('[aria-label="Reveal Alpha paper"]')!
  const revealBeta = root.querySelector<HTMLButtonElement>('[aria-label="Reveal Beta <script>"]')!

  // 1. Focus refresh stays silent and keeps Rescan and Reveal enabled
  phase = "focus"
  window.dispatchEvent(new Event("focus"))
  await vi.waitFor(() => expect(resolveFocus).toBeTypeOf("function"))
  expect(rescanBtn.textContent?.trim()).toBe("Rescan")
  expect(rescanBtn.disabled).toBe(false)
  expect(revealAlpha.disabled).toBe(false)
  resolveFocus(new Response(JSON.stringify(snapshot)))
  await new Promise((resolve) => setTimeout(resolve, 0))

  // 2. Manual rescan shows "Scanning" and disables Rescan, without disabling Reveal
  rescanBtn.click()
  await vi.waitFor(() => expect(rescanBtn.textContent?.trim()).toBe("Scanning"))
  expect(rescanBtn.disabled).toBe(true)
  expect(revealAlpha.disabled).toBe(false)
  expect(revealBeta.disabled).toBe(false)
  resolveRescan(new Response(JSON.stringify(snapshot)))
  await vi.waitFor(() => expect(rescanBtn.textContent?.trim()).toBe("Rescan"))
  expect(rescanBtn.disabled).toBe(false)

  // 3. Reveal only disables its own button and leaves Rescan and other Reveals enabled
  revealAlpha.click()
  await vi.waitFor(() => expect(revealAlpha.disabled).toBe(true))
  expect(revealBeta.disabled).toBe(false)
  expect(rescanBtn.textContent?.trim()).toBe("Rescan")
  expect(rescanBtn.disabled).toBe(false)
  resolveReveal(new Response(JSON.stringify({ ok: true })))
  await vi.waitFor(() => expect(revealAlpha.disabled).toBe(false))
})

test("normalizes Last, First author names in library display", async () => {
  const arxivSnapshot: LibrarySnapshot = {
    items: [
      {
        id: "arxiv-paper",
        title: "Attention Is All You Need",
        authors: ["Vaswani, Ashish", "Shazeer, Noam"],
        sourceUrl: "https://arxiv.org/html/1706.03762",
        arxivId: "1706.03762",
        capturedAt: "2026-01-01T00:00:00Z",
        annotationCount: 0,
        noteText: "",
      },
    ],
    stats: { totalPapers: 1, annotatedPapers: 0, totalAnnotations: 0 },
    warnings: [],
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(arxivSnapshot)))),
  )
  await mount(arxivSnapshot)

  const authorsEl = root.querySelector<HTMLSpanElement>(".authors")!
  expect(authorsEl.textContent).toBe("Ashish Vaswani, Noam Shazeer")
  expect(authorsEl.title).toBe("Ashish Vaswani, Noam Shazeer")
})
