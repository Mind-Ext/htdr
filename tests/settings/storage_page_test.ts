// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, expect, test, vi } from "vitest"
import { StorageSection } from "../../src/settings/storage.tsx"
let root: HTMLDivElement
afterEach(() => {
  if (root) {
    render(null, root)
    root.remove()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
test("storage inspection shows metrics and pruning requires confirmation then refreshes stats", async () => {
  const stats = {
    archiveDir: "/library",
    documentsCount: 2,
    documentsSizeBytes: 2048,
    totalSharedAssetsCount: 3,
    totalSharedAssetsBytes: 1024,
    unreferencedCount: 1,
    unreferencedBytes: 512,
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
  const button = (text: string) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!
  button("Inspect storage").click()
  await vi.waitFor(() => expect(root.textContent).toContain("2.0 KB"))
  button("Prune unreferenced assets").click()
  expect(fetch).toHaveBeenCalledTimes(1)
  confirm.mockReturnValue(true)
  button("Prune unreferenced assets").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  expect(fetch.mock.calls[1]).toEqual([
    "/api/prune",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    },
  ])
  expect(root.textContent).toContain("Pruned 1 assets (512 B).")
})
