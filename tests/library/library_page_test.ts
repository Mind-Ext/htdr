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
      title: "Alpha paper",
      authors: ["Ada"],
      capturedAt: "2025-01-01T00:00:00Z",
      annotationCount: 1,
      noteText: "Quantum apples",
      diskSizeBytes: 0,
    },
    {
      id: "beta",
      title: "Beta <script>",
      capturedAt: "2026-01-01T00:00:00Z",
      annotationCount: 0,
      noteText: "",
      diskSizeBytes: 0,
    },
  ],
  stats: {
    totalPapers: 2,
    annotatedPapers: 1,
    totalAnnotations: 1,
    totalStorageBytes: 0,
    casStorageBytes: 0,
    estimatedSpaceSavedBytes: 0,
  },
  warnings: [],
}
async function mount() {
  root = document.createElement("div")
  document.body.append(root)
  render(h(LibraryApp, {}), root)
  await vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(2))
}
afterEach(() => {
  if (root) {
    render(null, root)
    root.remove()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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
test("paper actions offer reveal and copy links without in-app deletion", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(snapshot)))
  vi.stubGlobal("fetch", fetch)
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue()
  await mount()
  expect(root.querySelector('[aria-label="Move Alpha paper to trash"]')).toBeNull()
  expect(root.querySelector('[aria-label="Reveal Alpha paper"]')).not.toBeNull()
  root.querySelector<HTMLButtonElement>('[aria-label="Copy link to Alpha paper"]')!.click()
  await vi.waitFor(() =>
    expect(copy).toHaveBeenCalledWith(new URL("/read/alpha/", window.location.origin).href),
  )
})
