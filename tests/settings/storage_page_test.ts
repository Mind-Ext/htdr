// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, expect, test, vi } from "vitest"
import { LibraryFolderCard, StorageSection } from "../../src/settings/storage.tsx"

let root: HTMLDivElement

afterEach(() => {
  if (root) {
    render(null, root)
    root.remove()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test("storage inspection shows metrics breakdown, uses BroomIcon, and pruning requires confirmation then refreshes stats", async () => {
  const stats = {
    archiveDir: "/library",
    documentsCount: 2,
    documentsSizeBytes: 2048,
    totalSharedAssetsCount: 3,
    totalSharedAssetsBytes: 1024,
    unreferencedCount: 1,
    unreferencedBytes: 512,
    totalBytes: 3584,
    sharedAssetsBytes: 1024,
    privateAssetsBytes: 0,
    privateAssetsCount: 0,
    htmlPapersBytes: 2048,
    metadataAnnotationsBytes: 512,
    metadataAnnotationsCount: 4,
  }
  const fetch = vi.fn(
    async (_url: string, options?: RequestInit) =>
      new Response(
        JSON.stringify(
          options?.method === "POST"
            ? { result: { prunedCount: 1, reclaimedBytes: 512, failedFiles: [] } }
            : { stats },
        ),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
  root = document.createElement("div")
  document.body.append(root)
  render(h(StorageSection, { archiveDir: "/library" }), root)

  // Auto-scans on mount
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  await vi.waitFor(() => expect(root.textContent).toContain("3.5 KB")) // Total
  expect(root.textContent).toContain("Shared assets (3)")
  expect(root.textContent).toContain("Private assets (0)")
  expect(root.textContent).toContain("HTML papers (2)")
  expect(root.textContent).toContain("Paper metadata & annotations (4)")
  expect(root.textContent).toContain("Unreferenced assets eligible for pruning (1)")

  const button = (text: string) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!

  // Verify prune button exists and has BroomIcon
  const pruneBtn = button("Prune unreferenced assets")
  expect(pruneBtn).toBeDefined()
  const broomSvg = pruneBtn.querySelector("svg")
  expect(broomSvg).not.toBeNull()
  expect(broomSvg?.innerHTML).toContain("M13.5 10.5 22 2")

  // Click Refresh storage stats
  button("Refresh storage stats").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(button("Refresh storage stats").disabled).toBe(false))

  // Pruning without confirmation does nothing
  pruneBtn.click()
  expect(fetch).toHaveBeenCalledTimes(2)

  // Pruning with confirmation executes POST and refreshes stats
  confirm.mockReturnValue(true)
  pruneBtn.click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4))
  expect(fetch.mock.calls[2]).toEqual([
    "/api/prune",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    },
  ])
  expect(root.textContent).toContain("Pruned 1 assets (512 B).")
})

test("LibraryFolderCard supports Browse, Confirm with library change callback, and Open Folder", async () => {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/init/pick-folder") {
      return new Response(JSON.stringify({ ok: true, path: "/new-library-picked" }))
    }
    if (url === "/api/init") {
      const body = (options?.body ? JSON.parse(options.body as string) : {}) as {
        archiveDir?: string
      }
      return new Response(JSON.stringify({ ok: true, archiveDir: body.archiveDir }))
    }
    if (url === "/api/init/open-folder") {
      return new Response(JSON.stringify({ ok: true, path: "/library" }))
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404 })
  })
  vi.stubGlobal("fetch", fetch)

  const onLibraryChange = vi.fn()
  root = document.createElement("div")
  document.body.append(root)
  render(
    h(LibraryFolderCard, {
      archiveDir: "/library",
      theme: "dark",
      onLibraryChange,
    }),
    root,
  )

  expect(root.querySelector("#library-folder h3")?.textContent).toBe("Library folder")
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Library folder path"]')!
  expect(input.value).toBe("/library")

  const button = (text: string) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!

  // 1. Browse button calls /api/init/pick-folder and updates input
  button("Browse…").click()
  await vi.waitFor(() => expect(input.value).toBe("/new-library-picked"))
  expect(fetch).toHaveBeenCalledWith("/api/init/pick-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initialDir: "/library" }),
  })

  // 2. Confirm button calls /api/init and calls onLibraryChange
  button("Confirm").click()
  await vi.waitFor(() => expect(onLibraryChange).toHaveBeenCalledTimes(1))
  expect(fetch).toHaveBeenCalledWith("/api/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ archiveDir: "/new-library-picked", theme: "dark" }),
  })
  expect(root.textContent).toContain("✓ Library initialized at /new-library-picked")

  // 3. Open Folder button calls /api/init/open-folder
  button("Open Folder").click()
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/init/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archiveDir: "/new-library-picked" }),
    }),
  )
})
