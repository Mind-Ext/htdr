import { LibraryIndex } from "../../src/daemon/library.ts"
import { serializeHtdrData } from "../../src/daemon/storage.ts"
import { filterLibrary, type LibrarySnapshot } from "../../src/shared/library.ts"
import { mkdir, mkdtemp, symlink, rm, writeFile, rename } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { expect, test, vi } from "vitest"
import { createApp } from "../../src/daemon/server.ts"
import { initializeLibrary } from "../../src/daemon/init.ts"

test("folder reveal and trash confine paths and update the index", async () => {
  const dir = await mkdtemp(join(tmpdir(), "htdr-library-"))
  try {
    await initializeLibrary(dir, { seedSample: false, saveGlobalPointer: false })
    const doc = join(dir, "documents", "paper")
    await mkdir(doc)
    await writeFile(join(doc, "index.html"), "<title>Paper</title>")
    await symlink(tmpdir(), join(dir, "documents", "escape"))
    const openFolder = vi.fn(async () => true)
    const trashFolder = vi.fn(async (targetPath: string) => {
      await rm(targetPath, { recursive: true, force: true })
      return { ok: true }
    })
    const app = createApp({ archiveDir: dir, openFolder, trashFolder })
    for (const id of ["escape", "missing", "%2E%2E%5Coutside", "%2Ftmp"]) {
      expect((await app.request(`/api/library/${id}/open`, { method: "POST" })).status).toBe(404)
      expect((await app.request(`/api/library/${id}`, { method: "DELETE" })).status).toBe(404)
    }
    expect(openFolder).not.toHaveBeenCalled()
    expect(trashFolder).not.toHaveBeenCalled()
    expect((await app.request("/api/library/paper/open", { method: "POST" })).status).toBe(200)
    expect(openFolder).toHaveBeenCalledWith(doc)

    const before = (await (await app.request("/api/library")).json()) as LibrarySnapshot
    expect(before.items.find((i) => i.id === "paper")?.path).toBe(doc)

    const deleted = await app.request("/api/library/paper", { method: "DELETE" })
    expect(deleted.status).toBe(200)
    expect(trashFolder).toHaveBeenCalledWith(doc)
    const deletedBody = (await deleted.json()) as {
      ok: boolean
      id: string
      path: string
      snapshot: LibrarySnapshot
    }
    expect(deletedBody.ok).toBe(true)
    expect(deletedBody.id).toBe("paper")
    expect(deletedBody.path).toBe(doc)
    expect(deletedBody.snapshot.items).toHaveLength(0)
    expect((await app.request("/api/library/paper")).status).toBe(404)

    // Unsupported trash returns 501 and keeps document intact
    const doc2 = join(dir, "documents", "paper2")
    await mkdir(doc2)
    await writeFile(join(doc2, "index.html"), "<title>Paper 2</title>")
    const appUnsupported = createApp({
      archiveDir: dir,
      trashFolder: async () => ({
        ok: false,
        unsupported: true,
        error: "No system trash utility found.",
      }),
    })
    const unsupportedRes = await appUnsupported.request("/api/library/paper2", { method: "DELETE" })
    expect(unsupportedRes.status).toBe(501)
    expect((await appUnsupported.request("/api/library/paper2")).status).toBe(200)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("library scans metadata and notes, tolerates bad files, and rescans external changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "htdr-index-"))
  try {
    await initializeLibrary(dir, { seedSample: false, saveGlobalPointer: false })
    const paper = join(dir, "documents", "paper")
    await mkdir(paper)
    await mkdir(join(paper, "assets", "nested"), { recursive: true })
    await symlink(join(paper, "missing-target"), join(paper, "assets", "broken-asset"))
    await writeFile(join(paper, "index.html"), "<title>Fallback title</title>")
    await writeFile(
      join(paper, "htdr-data.js"),
      serializeHtdrData({
        metadata: {
          title: "Quantum <script>",
          authors: ["Ada"],
          capturedAt: "Thu, 02 Jan 2025 00:00:00 GMT",
          doi: "10.1234/abc",
          sourceUrl: "https://example.org/paper",
        },
        annotations: [
          {
            created: "2025-01-03T00:00:00.000Z",
            modified: "2025-01-05T12:00:00.000Z",
            body: [
              { purpose: "highlighting", value: "yellow" },
              { purpose: "commenting", value: "A searchable thought" },
            ],
          },
          {
            target: {
              created: "2025-01-04T00:00:00.000Z",
              updated: "2025-01-06T09:00:00.000Z",
            },
            body: [{ purpose: "highlighting", value: "green" }],
          },
        ],
      }),
    )
    for (const id of [".staging_work", "malformed", "incomplete"])
      await mkdir(join(dir, "documents", id))
    await writeFile(
      join(dir, "documents", "malformed", "index.html"),
      "<title>Recovery title</title>",
    )
    await writeFile(join(dir, "documents", "malformed", "htdr-data.js"), "bad JS; throw Error()")
    await symlink(paper, join(dir, "documents", "linked"))
    const app = createApp({ archiveDir: dir })
    const snapshot = async () =>
      (await (await app.request("/api/library")).json()) as LibrarySnapshot
    expect(
      (await app.request("/api/library", { headers: { Origin: "https://evil.example" } })).status,
    ).toBe(403)
    expect(
      (await app.request("/api/library/paper", { headers: { "Sec-Fetch-Site": "cross-site" } }))
        .status,
    ).toBe(403)
    let result = await snapshot()
    expect(result.stats).toEqual({ totalPapers: 2, annotatedPapers: 1, totalAnnotations: 2 })
    expect(result.items.find((i) => i.id === "paper")).toMatchObject({
      title: "Quantum <script>",
      capturedAt: "2025-01-02T00:00:00.000Z",
      lastAnnotatedAt: "2025-01-06T09:00:00.000Z",
      noteText: "A searchable thought",
      authors: ["Ada"],
    })
    expect(result.items.find((i) => i.id === "malformed")?.title).toBe("Recovery title")
    expect(result.warnings).toHaveLength(1)
    expect(filterLibrary(result.items, "searchable Ada")).toHaveLength(1)
    expect(filterLibrary(result.items, "yellow")).toHaveLength(0)
    const response = await app.request("/api/annotations/paper", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([
        {
          modified: "2025-02-10T08:30:00.000Z",
          body: { purpose: "commenting", value: "New note" },
        },
        {},
      ]),
    })
    expect(response.status).toBe(200)
    result = await snapshot()
    expect(result.items.find((i) => i.id === "paper")).toMatchObject({
      annotationCount: 2,
      lastAnnotatedAt: "2025-02-10T08:30:00.000Z",
      noteText: "New note",
    })
    expect((await app.request("/api/annotations/paper", { method: "DELETE" })).status).toBe(200)
    const clearedPaper = (await snapshot()).items.find((i) => i.id === "paper")
    expect(clearedPaper).toMatchObject({
      annotationCount: 0,
      noteText: "",
    })
    expect(clearedPaper?.lastAnnotatedAt).toBeUndefined()
    await rename(paper, join(dir, "documents", ".trash_paper"))
    expect((await snapshot()).stats.totalPapers).toBe(2)
    expect((await app.request("/api/library/rescan", { method: "POST" })).status).toBe(200)
    expect((await snapshot()).stats.totalPapers).toBe(1)
    expect((await app.request("/api/library/paper")).status).toBe(404)
    expect((await app.request("/api/library/malformed")).status).toBe(200)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("successful ingest refreshes the index without a rescan", async () => {
  const dir = await mkdtemp(join(tmpdir(), "htdr-index-ingest-"))
  try {
    await initializeLibrary(dir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: dir })
    const captured = await app.request("/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://example.org/new-paper",
        html: "<html><head><title>Captured paper</title></head><body>Paper</body></html>",
        assetManifest: [],
        newAssetBlobs: [],
      }),
    })
    expect(captured.status).toBe(200)
    const { docId } = (await captured.json()) as { docId: string }
    const snapshot = (await (await app.request("/api/library")).json()) as LibrarySnapshot
    expect(snapshot.items.map((i) => i.id)).toEqual([docId])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("annotation responses do not wait for queued index work, and init helpers do not rescan", async () => {
  const dir = await mkdtemp(join(tmpdir(), "htdr-refresh-"))
  const scan = vi.spyOn(LibraryIndex.prototype, "rescan")
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const update = vi.spyOn(LibraryIndex.prototype, "updateAnnotations").mockReturnValue(held)
  try {
    await initializeLibrary(dir, { seedSample: false, saveGlobalPointer: false })
    const id = "100% paper"
    const paper = join(dir, "documents", id)
    await mkdir(paper)
    await writeFile(join(paper, "index.html"), "<title>Paper</title>")
    const app = createApp({ archiveDir: dir, openFolder: async () => true })
    await app.request("/api/library")
    const before = scan.mock.calls.length
    const response = await Promise.race([
      app.request(`/api/annotations/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: "[]",
      }),
      new Promise<never>((_, reject) => {
        const timer = setTimeout(() => reject(new Error("Save waited for index work")), 1000)
        timer.unref()
      }),
    ])
    expect(response.status).toBe(200)
    expect(update).toHaveBeenCalledWith(id)
    expect((await app.request("/api/init/open-folder", { method: "POST" })).status).toBe(200)
    expect(scan).toHaveBeenCalledTimes(before)
  } finally {
    release()
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  }
})
