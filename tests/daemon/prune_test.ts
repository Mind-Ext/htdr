import { initializeLibrary } from "../../src/daemon/init.ts"
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import {
  collectStorageStats,
  formatBytes,
  isProtectedSharedAsset,
  LibraryValidationError,
  pruneSharedAssets,
  validateLibraryDir,
} from "../../src/daemon/storage_maintenance.ts"
import { createApp } from "../../src/daemon/server.ts"
import { parseCliArgs } from "../../src/daemon/main.ts"
import { readAssetsJson, updateAssetsJson } from "../../src/daemon/cas.ts"
import type { IngestionService } from "../../src/daemon/ingest_service.ts"

test("storage_maintenance - isProtectedSharedAsset protects system bundles, assets.json, and dotfiles", () => {
  expect(isProtectedSharedAsset("htdr-reader.js")).toStrictEqual(true)
  expect(isProtectedSharedAsset("assets.json")).toStrictEqual(true)
  expect(isProtectedSharedAsset(".gitkeep")).toStrictEqual(true)
  expect(isProtectedSharedAsset(".DS_Store")).toStrictEqual(true)
  expect(isProtectedSharedAsset("e2fc714c4e01a067.css")).toStrictEqual(false)
  expect(isProtectedSharedAsset("d41d8cd98f00b204.woff2")).toStrictEqual(false)
})

test("storage_maintenance - formatBytes formats byte sizes accurately", () => {
  expect(formatBytes(0)).toStrictEqual("0 B")
  expect(formatBytes(-10)).toStrictEqual("0 B")
  expect(formatBytes(512)).toStrictEqual("512 B")
  expect(formatBytes(1024)).toStrictEqual("1.00 KB")
  expect(formatBytes(2.5 * 1024 * 1024)).toStrictEqual("2.50 MB")
})

test("storage_maintenance - validateLibraryDir validates library structure", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-prune-"))
  try {
    // 1. Non-existent path
    await expect(validateLibraryDir(join(tmpDir, "does-not-exist"))).rejects.toThrow(
      LibraryValidationError,
    )

    // 2. Regular file instead of directory
    const filePath = join(tmpDir, "not-a-dir.txt")
    await writeFile(filePath, "test", "utf8")
    await expect(validateLibraryDir(filePath)).rejects.toThrow(LibraryValidationError)

    // 3. Directory without any htdr markers
    const emptyDir = join(tmpDir, "empty")
    await mkdir(emptyDir, { recursive: true })
    await expect(validateLibraryDir(emptyDir)).rejects.toThrow(LibraryValidationError)

    // 4. Directory with documents/ is valid
    const validWithDocs = join(tmpDir, "valid-docs")
    await mkdir(join(validWithDocs, "documents"), { recursive: true })
    await expect(validateLibraryDir(validWithDocs)).resolves.toBeUndefined()

    // 5. Directory with shared_assets/ is valid
    const validWithShared = join(tmpDir, "valid-shared")
    await mkdir(join(validWithShared, "shared_assets"), { recursive: true })
    await expect(validateLibraryDir(validWithShared)).resolves.toBeUndefined()

    // 6. Directory with settings.json is valid
    const validWithSettings = join(tmpDir, "valid-settings")
    await mkdir(validWithSettings, { recursive: true })
    await writeFile(join(validWithSettings, "settings.json"), "{}", "utf8")
    await expect(validateLibraryDir(validWithSettings)).resolves.toBeUndefined()
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("storage_maintenance - collectStorageStats and pruneSharedAssets with dry-run and actual deletion", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-prune-"))
  try {
    const sharedDir = join(tmpDir, "shared_assets")
    const docsDir = join(tmpDir, "documents")
    await mkdir(sharedDir, { recursive: true })
    await mkdir(docsDir, { recursive: true })

    // Create shared assets
    const activeCss = "active.css"
    const activeFont = "active.woff2"
    const orphanedImage = "orphaned.png"
    const readerBundle = "htdr-reader.js"
    const dotGitkeep = ".gitkeep"

    await writeFile(join(sharedDir, activeCss), "body { color: red; }", "utf8")
    await writeFile(join(sharedDir, activeFont), "FONT_DATA", "utf8")
    await writeFile(join(sharedDir, orphanedImage), "ORPHANED_DATA_BYTES", "utf8")
    await writeFile(join(sharedDir, readerBundle), "console.log('reader');", "utf8")
    await writeFile(join(sharedDir, dotGitkeep), "", "utf8")

    // Age the files so grace period doesn't exclude them
    const past = new Date(Date.now() - 120_000)
    for (const f of [activeCss, activeFont, orphanedImage, readerBundle, dotGitkeep]) {
      await utimes(join(sharedDir, f), past, past)
    }

    // Create document referencing activeCss and activeFont (demonstrating filename matching even for copy/CoW)
    const doc1Shared = join(docsDir, "paper_1", "shared_assets")
    await mkdir(doc1Shared, { recursive: true })
    await writeFile(join(doc1Shared, activeCss), "body { color: red; /* cow rewritten */ }", "utf8")
    await writeFile(join(doc1Shared, activeFont), "FONT_DATA", "utf8")

    // Initialize assets.json
    await updateAssetsJson(tmpDir, {
      "https://example.com/active.css": activeCss,
      "https://example.com/active.woff2": activeFont,
      "https://example.com/orphaned.png": orphanedImage,
    })

    // 1. Check stats
    const stats = await collectStorageStats(tmpDir)
    expect(stats.documentsCount).toStrictEqual(1)
    expect(stats.totalSharedAssetsCount).toStrictEqual(5)
    expect(stats.unreferencedCount).toStrictEqual(1)
    expect(stats.unreferencedFiles).toEqual([orphanedImage])
    expect(stats.unreferencedBytes).toStrictEqual("ORPHANED_DATA_BYTES".length)
    expect(stats.totalBytes).toStrictEqual(
      stats.sharedAssetsBytes +
        stats.privateAssetsBytes +
        stats.htmlPapersBytes +
        stats.metadataAnnotationsBytes +
        stats.libraryMetadataBytes,
    )

    // 2. Run Dry-Run
    const dryRunResult = await pruneSharedAssets(tmpDir, { dryRun: true })
    expect(dryRunResult.dryRun).toStrictEqual(true)
    expect(dryRunResult.prunedCount).toStrictEqual(1)
    expect(dryRunResult.prunedFiles).toEqual([orphanedImage])
    expect(dryRunResult.reclaimedBytes).toStrictEqual("ORPHANED_DATA_BYTES".length)
    expect(dryRunResult.remainingCount).toStrictEqual(5)

    // Verify orphaned file was NOT deleted during dryRun
    const orphanedStatAfterDry = await stat(join(sharedDir, orphanedImage))
    expect(orphanedStatAfterDry.isFile()).toStrictEqual(true)

    // Verify assets.json was untouched during dryRun
    const assetsJsonAfterDry = await readAssetsJson(tmpDir)
    expect(assetsJsonAfterDry["https://example.com/orphaned.png"]).toStrictEqual(orphanedImage)

    // 3. Run Actual Prune
    const realResult = await pruneSharedAssets(tmpDir, { dryRun: false })
    expect(realResult.dryRun).toStrictEqual(false)
    expect(realResult.prunedCount).toStrictEqual(1)
    expect(realResult.prunedFiles).toEqual([orphanedImage])
    expect(realResult.cleanedAssetsJsonEntries).toStrictEqual(1)
    expect(realResult.remainingCount).toStrictEqual(4)

    // Verify orphaned file is NOW removed from disk
    let orphanedExists = true
    try {
      await stat(join(sharedDir, orphanedImage))
    } catch {
      orphanedExists = false
    }
    expect(orphanedExists).toStrictEqual(false)

    // Verify referenced files, protected bundle, and dotfile remain on disk
    expect((await stat(join(sharedDir, activeCss))).isFile()).toStrictEqual(true)
    expect((await stat(join(sharedDir, activeFont))).isFile()).toStrictEqual(true)
    expect((await stat(join(sharedDir, readerBundle))).isFile()).toStrictEqual(true)
    expect((await stat(join(sharedDir, dotGitkeep))).isFile()).toStrictEqual(true)

    // Verify assets.json was cleaned up
    const assetsJsonAfterReal = await readAssetsJson(tmpDir)
    expect(assetsJsonAfterReal["https://example.com/orphaned.png"]).toBeUndefined()
    expect(assetsJsonAfterReal["https://example.com/active.css"]).toStrictEqual(activeCss)
    expect(assetsJsonAfterReal["https://example.com/active.woff2"]).toStrictEqual(activeFont)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("storage_maintenance - documents/.staging_* and documents/.trash_* protect in-flight assets without inflating documentsCount", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-prune-"))
  try {
    const sharedDir = join(tmpDir, "shared_assets")
    const docsDir = join(tmpDir, "documents")
    await mkdir(sharedDir, { recursive: true })
    await mkdir(docsDir, { recursive: true })

    const stagingAsset = "staging_asset.woff2"
    const trashAsset = "trash_asset.woff2"
    await writeFile(join(sharedDir, stagingAsset), "FONT_STAGING", "utf8")
    await writeFile(join(sharedDir, trashAsset), "FONT_TRASH", "utf8")

    const past = new Date(Date.now() - 120_000)
    await utimes(join(sharedDir, stagingAsset), past, past)
    await utimes(join(sharedDir, trashAsset), past, past)

    // Staging and trash dirs located under documents/
    const stagingDir = join(docsDir, ".staging_doc1_12345", "shared_assets")
    const trashDir = join(docsDir, ".trash_doc2_67890", "shared_assets")
    await mkdir(stagingDir, { recursive: true })
    await mkdir(trashDir, { recursive: true })

    await writeFile(join(stagingDir, stagingAsset), "FONT_STAGING", "utf8")
    await writeFile(join(trashDir, trashAsset), "FONT_TRASH", "utf8")

    const stats = await collectStorageStats(tmpDir)
    // Staging and trash should NOT be counted as active documents
    expect(stats.documentsCount).toStrictEqual(0)
    // But their assets MUST be recognized as referenced
    expect(stats.unreferencedCount).toStrictEqual(0)
    expect(stats.unreferencedFiles).toEqual([])

    const pruneResult = await pruneSharedAssets(tmpDir)
    expect(pruneResult.prunedCount).toStrictEqual(0)

    expect((await stat(join(sharedDir, stagingAsset))).isFile()).toStrictEqual(true)
    expect((await stat(join(sharedDir, trashAsset))).isFile()).toStrictEqual(true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("storage_maintenance - gracePeriodMs protects newly written CAS blobs", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-prune-"))
  try {
    const sharedDir = join(tmpDir, "shared_assets")
    const docsDir = join(tmpDir, "documents")
    await mkdir(sharedDir, { recursive: true })
    await mkdir(docsDir, { recursive: true })

    const freshBlob = "fresh_unlinked.woff2"
    await writeFile(join(sharedDir, freshBlob), "FRESH_DATA", "utf8")

    // With default grace period (60s), newly created file is protected
    const statsWithGrace = await collectStorageStats(tmpDir, { gracePeriodMs: 60_000 })
    expect(statsWithGrace.unreferencedCount).toStrictEqual(0)
    expect(statsWithGrace.unreferencedFiles).toEqual([])

    // With gracePeriodMs: 0, it is identified as unreferenced
    const statsNoGrace = await collectStorageStats(tmpDir, { gracePeriodMs: 0 })
    expect(statsNoGrace.unreferencedCount).toStrictEqual(1)
    expect(statsNoGrace.unreferencedFiles).toEqual([freshBlob])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("api - /api/prune origin verification, body validation, and ingest concurrency check", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-prune-"))
  try {
    const sharedDir = join(tmpDir, "shared_assets")
    const docsDir = join(tmpDir, "documents")
    await mkdir(sharedDir, { recursive: true })
    await mkdir(docsDir, { recursive: true })

    const orphaned = "orphaned.css"
    await writeFile(join(sharedDir, orphaned), "/* unused */", "utf8")
    const past = new Date(Date.now() - 120_000)
    await utimes(join(sharedDir, orphaned), past, past)

    let mockInFlight = false
    const mockIngestService = {
      hasInFlightIngestions: () => mockInFlight,
    } as unknown as IngestionService

    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir, ingestService: mockIngestService })

    // 1. GET /api/prune -> preview stats
    const getRes = await app.request("http://localhost/api/prune")
    expect(getRes.status).toStrictEqual(200)
    const getData = (await getRes.json()) as {
      ok: boolean
      stats: { unreferencedCount: number; unreferencedFiles: string[] }
    }
    expect(getData.ok).toStrictEqual(true)
    expect(getData.stats.unreferencedCount).toStrictEqual(1)

    // 2. POST /api/prune rejects cross-origin requests from untrusted sites
    const forbiddenRes = await app.request("http://localhost/api/prune", {
      method: "POST",
      headers: {
        Origin: "https://evil-site.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true }),
    })
    expect(forbiddenRes.status).toStrictEqual(403)
    expect(
      (
        await app.request("http://localhost/api/prune", {
          method: "POST",
          headers: { Origin: "http://127.0.0.1:23742", "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true }),
        })
      ).status,
    ).toBe(403)

    // 3. POST /api/prune rejects missing/invalid body
    const badBodyRes = await app.request("http://localhost/api/prune", {
      method: "POST",
    })
    expect(badBodyRes.status).toStrictEqual(400)

    const noConfirmRes = await app.request("http://localhost/api/prune", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    expect(noConfirmRes.status).toStrictEqual(400)

    // 4. POST /api/prune returns 409 Conflict when ingestion is in progress
    mockInFlight = true
    const conflictRes = await app.request("http://localhost/api/prune", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    })
    expect(conflictRes.status).toStrictEqual(409)
    mockInFlight = false

    // 5. POST /api/prune with dryRun: true succeeds and does not delete
    const dryRunPost = await app.request("http://localhost/api/prune", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    })
    expect(dryRunPost.status).toStrictEqual(200)
    const dryData = (await dryRunPost.json()) as {
      ok: boolean
      result: { dryRun: boolean; prunedCount: number }
    }
    expect(dryData.result.dryRun).toStrictEqual(true)
    expect((await stat(join(sharedDir, orphaned))).isFile()).toStrictEqual(true)

    // 6. POST /api/prune with confirm: true successfully deletes
    const realPost = await app.request("http://localhost/api/prune", {
      method: "POST",
      headers: {
        Origin: "http://localhost",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true }),
    })
    expect(realPost.status).toStrictEqual(200)
    let exists = true
    try {
      await stat(join(sharedDir, orphaned))
    } catch {
      exists = false
    }
    expect(exists).toStrictEqual(false)

    // 7. Uninitialized library directory returns the common setup-required error
    const invalidApp = createApp({ archiveDir: join(tmpDir, "invalid-dir") })
    const badGet = await invalidApp.request("http://localhost/api/prune")
    expect(badGet.status).toStrictEqual(409)

    // 8. POST /api/prune with mismatched archiveDir returns 400
    const mismatchPost = await app.request("http://localhost/api/prune", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, archiveDir: "/tmp/some-other-library" }),
    })
    expect(mismatchPost.status).toStrictEqual(400)
    const mismatchData = (await mismatchPost.json()) as { ok: boolean; error: string }
    expect(mismatchData.ok).toStrictEqual(false)
    expect(mismatchData.error).toContain("Daemon is serving archive")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("cli - parseCliArgs recognizes prune command and flags", () => {
  const parsed1 = parseCliArgs(["prune"])
  expect(parsed1.command).toStrictEqual("prune")
  expect(parsed1.dryRun).toStrictEqual(false)

  const parsed2 = parseCliArgs(["prune", "--dry-run", "-d", "/tmp/my-library"])
  expect(parsed2.command).toStrictEqual("prune")
  expect(parsed2.dryRun).toStrictEqual(true)
  expect(parsed2.archiveDir).toStrictEqual("/tmp/my-library")

  const parsed3 = parseCliArgs(["prune", "-n"])
  expect(parsed3.command).toStrictEqual("prune")
  expect(parsed3.dryRun).toStrictEqual(true)
})

test("storage_maintenance - storage breakdown accurately categorizes shared, private, html, and metadata bytes", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-breakdown-"))
  try {
    const sharedDir = join(tmpDir, "shared_assets")
    const docsDir = join(tmpDir, "documents")
    await mkdir(sharedDir, { recursive: true })
    await mkdir(docsDir, { recursive: true })

    // Shared assets (excluding assets.json)
    const cssContent = "body { margin: 0; }"
    const fontContent = "WOFF2_SAMPLE_FONT_DATA"
    await writeFile(join(sharedDir, "style.css"), cssContent, "utf8")
    await writeFile(join(sharedDir, "font.woff2"), fontContent, "utf8")
    const expectedSharedBytes = Buffer.byteLength(cssContent) + Buffer.byteLength(fontContent)

    // Root metadata files
    const assetsJsonContent = JSON.stringify(
      { "https://example.com/style.css": "style.css" },
      null,
      2,
    )
    const settingsJsonContent = JSON.stringify({ theme: "dark" }, null, 2)
    const agentsMdContent = "# Guide\n"
    await writeFile(join(sharedDir, "assets.json"), assetsJsonContent, "utf8")
    await writeFile(join(tmpDir, "settings.json"), settingsJsonContent, "utf8")
    await writeFile(join(tmpDir, "AGENTS.md"), agentsMdContent, "utf8")

    // Document 1: paper_alpha
    const doc1Dir = join(docsDir, "paper_alpha")
    const doc1Assets = join(doc1Dir, "assets")
    const doc1Shared = join(doc1Dir, "shared_assets")
    await mkdir(doc1Assets, { recursive: true })
    await mkdir(doc1Shared, { recursive: true })

    const doc1Html =
      "<!doctype html><html><head><title>Alpha</title></head><body><h1>Paper Alpha</h1></body></html>"
    const doc1Data = "window.__HTDR_DATA__ = { metadata: { title: 'Alpha' } };"
    const doc1Figure = "PNG_PIXEL_DATA_12345"
    const doc1Notes = "Private research notes"
    await writeFile(join(doc1Dir, "index.html"), doc1Html, "utf8")
    await writeFile(join(doc1Dir, "htdr-data.js"), doc1Data, "utf8")
    await writeFile(join(doc1Assets, "figure.png"), doc1Figure, "utf8")
    await writeFile(join(doc1Dir, "notes.txt"), doc1Notes, "utf8")
    await writeFile(join(doc1Shared, "style.css"), cssContent, "utf8") // hardlink simulation

    // Document 2: paper_beta
    const doc2Dir = join(docsDir, "paper_beta")
    const doc2Assets = join(doc2Dir, "assets")
    await mkdir(doc2Assets, { recursive: true })

    const doc2Html = "<!doctype html><html><body>Beta</body></html>"
    const doc2Chart = "<svg><circle /></svg>"
    await writeFile(join(doc2Dir, "paper.htm"), doc2Html, "utf8")
    await writeFile(join(doc2Assets, "chart.svg"), doc2Chart, "utf8")

    // In-flight staging directory (should be excluded from documentsCount and breakdown sizes)
    const stagingDir = join(docsDir, ".staging_in_flight")
    await mkdir(stagingDir, { recursive: true })
    await writeFile(join(stagingDir, "index.html"), "<h1>Staging</h1>", "utf8")

    const expectedHtmlBytes = Buffer.byteLength(doc1Html) + Buffer.byteLength(doc2Html)
    const expectedPrivateBytes =
      Buffer.byteLength(doc1Figure) + Buffer.byteLength(doc1Notes) + Buffer.byteLength(doc2Chart)
    const expectedMetadataBytes =
      Buffer.byteLength(assetsJsonContent) +
      Buffer.byteLength(settingsJsonContent) +
      Buffer.byteLength(agentsMdContent) +
      Buffer.byteLength(doc1Data)
    const expectedTotal =
      expectedSharedBytes + expectedPrivateBytes + expectedHtmlBytes + expectedMetadataBytes

    const stats = await collectStorageStats(tmpDir)

    expect(stats.documentsCount).toStrictEqual(2)
    expect(stats.sharedAssetsBytes).toStrictEqual(expectedSharedBytes)
    expect(stats.htmlPapersBytes).toStrictEqual(expectedHtmlBytes)
    expect(stats.privateAssetsBytes).toStrictEqual(expectedPrivateBytes)
    expect(stats.privateAssetsCount).toBe(3)
    expect(stats.metadataAnnotationsBytes).toBe(Buffer.byteLength(doc1Data))
    expect(stats.metadataAnnotationsCount).toBe(1)
    expect(stats.libraryMetadataBytes).toBe(expectedMetadataBytes - Buffer.byteLength(doc1Data))
    expect(stats.totalBytes).toStrictEqual(expectedTotal)
    expect(stats.totalBytes).toStrictEqual(
      stats.sharedAssetsBytes +
        stats.privateAssetsBytes +
        stats.htmlPapersBytes +
        stats.metadataAnnotationsBytes +
        stats.libraryMetadataBytes,
    )
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
