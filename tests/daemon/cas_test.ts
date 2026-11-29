import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import {
  computeHash16,
  detectMagicExtension,
  ensureSharedReaderBundle,
  findSharedAssetByHash,
  isSharedAsset,
  linkOrCopyAsset,
  readAssetsJson,
  resolveAssetExtension,
  saveSharedAsset,
  updateAssetsJson,
} from "../../src/daemon/cas.ts"

test("cas - computeHash16 produces 16-hex character prefix", async () => {
  const hash1 = await computeHash16("test content")
  const hash2 = await computeHash16("test content")
  const hash3 = await computeHash16("different content")

  expect(hash1.length).toStrictEqual(16)
  expect(hash1).toStrictEqual(hash2)
  expect(hash1 !== hash3).toStrictEqual(true)
  expect(/^[0-9a-f]{16}$/.test(hash1)).toStrictEqual(true)
})

test("cas - detectMagicExtension identifies magic bytes", () => {
  // PNG: \x89PNG
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
  expect(detectMagicExtension(pngHeader)).toStrictEqual(".png")

  // JPEG: \xFF\xD8\xFF
  const jpgHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
  expect(detectMagicExtension(jpgHeader)).toStrictEqual(".jpg")

  // GIF: GIF8
  const gifHeader = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  expect(detectMagicExtension(gifHeader)).toStrictEqual(".gif")

  // WOFF2: wOF2
  const woff2Header = new Uint8Array([0x77, 0x4f, 0x46, 0x32])
  expect(detectMagicExtension(woff2Header)).toStrictEqual(".woff2")

  expect(detectMagicExtension(new TextEncoder().encode("OTTO"))).toBe(".otf")
  const trueType = new Uint8Array(28)
  trueType.set([0x00, 0x01, 0x00, 0x00, 0x00, 0x01])
  expect(detectMagicExtension(trueType)).toBe(".ttf")
  trueType.set(new TextEncoder().encode("true"))
  expect(detectMagicExtension(trueType)).toBe(".ttf")
  expect(detectMagicExtension(new TextEncoder().encode("true story"))).toBeNull()

  // SVG text
  const svgData = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")
  expect(detectMagicExtension(svgData)).toStrictEqual(".svg")
})

test("cas - resolveAssetExtension resolves mime, magic and url hints", () => {
  expect(resolveAssetExtension("text/css; charset=utf-8")).toStrictEqual(".css")
  expect(resolveAssetExtension("font/woff2")).toStrictEqual(".woff2")
  expect(resolveAssetExtension("image/png")).toStrictEqual(".png")
  expect(
    resolveAssetExtension(undefined, undefined, "https://example.com/style.css?v=1"),
  ).toStrictEqual(".css")
  expect(
    resolveAssetExtension("application/octet-stream", new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
  ).toStrictEqual(".png")
  expect(resolveAssetExtension(undefined, undefined, "unknown_file")).toStrictEqual(".bin")
})

test("cas - isSharedAsset respects Unified 8 KB rule", () => {
  // CSS is always shared, even if large
  expect(isSharedAsset({ contentType: "text/css", size: 50000 })).toStrictEqual(true)

  // WebFont is always shared, even if large
  expect(isSharedAsset({ contentType: "font/woff2", size: 100000 })).toStrictEqual(true)
  expect(isSharedAsset({ urlOrName: "katex.woff2", size: 80000 })).toStrictEqual(true)

  // Favicon is always shared
  expect(isSharedAsset({ urlOrName: "favicon.ico", size: 12000 })).toStrictEqual(true)

  // Small external image (<= 8 KB) is shared
  expect(isSharedAsset({ contentType: "image/svg+xml", size: 2100 })).toStrictEqual(true)
  expect(isSharedAsset({ contentType: "image/png", size: 8192 })).toStrictEqual(true)

  // Large external image (> 8 KB) is NOT shared (doc-specific)
  expect(isSharedAsset({ contentType: "image/png", size: 8193 })).toStrictEqual(false)
  expect(isSharedAsset({ contentType: "image/jpeg", size: 500000 })).toStrictEqual(false)

  // Dynamic canvas snapshots or blob: URLs are NOT shared
  expect(
    isSharedAsset({ contentType: "image/png", size: 500, isCanvasOrBlob: true }),
  ).toStrictEqual(false)
})

test("cas - saveSharedAsset, findSharedAssetByHash, and hardlinking", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const data = new TextEncoder().encode("body { margin: 0; }")
    const hash = await computeHash16(data)

    // Save CAS asset
    const savedName = await saveSharedAsset(tmpDir, hash, ".css", data)
    expect(savedName).toStrictEqual(`${hash}.css`)

    // Find CAS asset
    const found = await findSharedAssetByHash(tmpDir, hash)
    expect(found).toStrictEqual(`${hash}.css`)

    // Hardlink/copy into document directory
    const targetDocShared = join(tmpDir, "documents", "doc1", "shared_assets", savedName)
    const srcPath = join(tmpDir, "shared_assets", savedName)
    const mode = await linkOrCopyAsset(srcPath, targetDocShared)
    expect(["link", "copy"].includes(mode)).toStrictEqual(true)

    // Content matches
    const targetData = await readFile(targetDocShared, "utf8")
    expect(targetData).toStrictEqual("body { margin: 0; }")

    // Ensure reader bundle
    const readerPath = await ensureSharedReaderBundle(tmpDir)
    const readerStat = await stat(readerPath)
    expect(readerStat.isFile()).toStrictEqual(true)

    // Hardlink reader bundle into a document folder and verify forceRefresh preserves inode
    const docReaderLink = join(tmpDir, "documents", "doc1", "shared_assets", "htdr-reader.js")
    await linkOrCopyAsset(readerPath, docReaderLink)
    const statBefore = await stat(docReaderLink)

    // Calling ensureSharedReaderBundle(tmpDir, true) when unchanged preserves mtime and inode
    await ensureSharedReaderBundle(tmpDir, true)
    const statAfter = await stat(docReaderLink)
    expect(statAfter.ino).toStrictEqual(statBefore.ino)
    expect(statAfter.mtimeMs).toStrictEqual(statBefore.mtimeMs)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("cas - readAssetsJson and updateAssetsJson atomic updates", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const initial = await readAssetsJson(tmpDir)
    expect(initial).toStrictEqual({})

    await updateAssetsJson(tmpDir, {
      "https://example.com/style.css": "1234567890abcdef.css",
    })

    const updated = await readAssetsJson(tmpDir)
    expect(updated["https://example.com/style.css"]).toStrictEqual("1234567890abcdef.css")

    await updateAssetsJson(tmpDir, {
      "https://example.com/font.woff2": "abcdef1234567890.woff2",
    })

    const merged = await readAssetsJson(tmpDir)
    expect(merged["https://example.com/style.css"]).toStrictEqual("1234567890abcdef.css")
    expect(merged["https://example.com/font.woff2"]).toStrictEqual("abcdef1234567890.woff2")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
