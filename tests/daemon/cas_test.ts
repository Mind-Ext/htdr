import { assertEquals } from "@std/assert"
import { join } from "@std/path"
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

Deno.test("cas - computeHash16 produces 16-hex character prefix", async () => {
  const hash1 = await computeHash16("test content")
  const hash2 = await computeHash16("test content")
  const hash3 = await computeHash16("different content")

  assertEquals(hash1.length, 16)
  assertEquals(hash1, hash2)
  assertEquals(hash1 !== hash3, true)
  assertEquals(/^[0-9a-f]{16}$/.test(hash1), true)
})

Deno.test("cas - detectMagicExtension identifies magic bytes", () => {
  // PNG: \x89PNG
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
  assertEquals(detectMagicExtension(pngHeader), ".png")

  // JPEG: \xFF\xD8\xFF
  const jpgHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
  assertEquals(detectMagicExtension(jpgHeader), ".jpg")

  // GIF: GIF8
  const gifHeader = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  assertEquals(detectMagicExtension(gifHeader), ".gif")

  // WOFF2: wOF2
  const woff2Header = new Uint8Array([0x77, 0x4f, 0x46, 0x32])
  assertEquals(detectMagicExtension(woff2Header), ".woff2")

  // SVG text
  const svgData = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")
  assertEquals(detectMagicExtension(svgData), ".svg")
})

Deno.test("cas - resolveAssetExtension resolves mime, magic and url hints", () => {
  assertEquals(resolveAssetExtension("text/css; charset=utf-8"), ".css")
  assertEquals(resolveAssetExtension("font/woff2"), ".woff2")
  assertEquals(resolveAssetExtension("image/png"), ".png")
  assertEquals(
    resolveAssetExtension(undefined, undefined, "https://example.com/style.css?v=1"),
    ".css",
  )
  assertEquals(
    resolveAssetExtension("application/octet-stream", new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
    ".png",
  )
  assertEquals(resolveAssetExtension(undefined, undefined, "unknown_file"), ".bin")
})

Deno.test("cas - isSharedAsset respects Unified 8 KB rule", () => {
  // CSS is always shared, even if large
  assertEquals(isSharedAsset({ contentType: "text/css", size: 50000 }), true)

  // WebFont is always shared, even if large
  assertEquals(isSharedAsset({ contentType: "font/woff2", size: 100000 }), true)
  assertEquals(isSharedAsset({ urlOrName: "katex.woff2", size: 80000 }), true)

  // Favicon is always shared
  assertEquals(isSharedAsset({ urlOrName: "favicon.ico", size: 12000 }), true)

  // Small external image (<= 8 KB) is shared
  assertEquals(isSharedAsset({ contentType: "image/svg+xml", size: 2100 }), true)
  assertEquals(isSharedAsset({ contentType: "image/png", size: 8192 }), true)

  // Large external image (> 8 KB) is NOT shared (doc-specific)
  assertEquals(isSharedAsset({ contentType: "image/png", size: 8193 }), false)
  assertEquals(isSharedAsset({ contentType: "image/jpeg", size: 500000 }), false)

  // Dynamic canvas snapshots or blob: URLs are NOT shared
  assertEquals(isSharedAsset({ contentType: "image/png", size: 500, isCanvasOrBlob: true }), false)
})

Deno.test("cas - saveSharedAsset, findSharedAssetByHash, and hardlinking", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const data = new TextEncoder().encode("body { margin: 0; }")
    const hash = await computeHash16(data)

    // Save CAS asset
    const savedName = await saveSharedAsset(tmpDir, hash, ".css", data)
    assertEquals(savedName, `${hash}.css`)

    // Find CAS asset
    const found = await findSharedAssetByHash(tmpDir, hash)
    assertEquals(found, `${hash}.css`)

    // Hardlink/copy into document directory
    const targetDocShared = join(tmpDir, "documents", "doc1", "shared_assets", savedName)
    const srcPath = join(tmpDir, ".shared_assets", savedName)
    const mode = await linkOrCopyAsset(srcPath, targetDocShared)
    assertEquals(["link", "copy"].includes(mode), true)

    // Content matches
    const targetData = await Deno.readTextFile(targetDocShared)
    assertEquals(targetData, "body { margin: 0; }")

    // Ensure reader bundle
    const readerPath = await ensureSharedReaderBundle(tmpDir)
    const readerStat = await Deno.stat(readerPath)
    assertEquals(readerStat.isFile, true)
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})

Deno.test("cas - readAssetsJson and updateAssetsJson atomic updates", async () => {
  const tmpDir = await Deno.makeTempDir()
  try {
    const initial = await readAssetsJson(tmpDir)
    assertEquals(initial, {})

    await updateAssetsJson(tmpDir, {
      "https://example.com/style.css": "1234567890abcdef.css",
    })

    const updated = await readAssetsJson(tmpDir)
    assertEquals(updated["https://example.com/style.css"], "1234567890abcdef.css")

    await updateAssetsJson(tmpDir, {
      "https://example.com/font.woff2": "abcdef1234567890.woff2",
    })

    const merged = await readAssetsJson(tmpDir)
    assertEquals(merged["https://example.com/style.css"], "1234567890abcdef.css")
    assertEquals(merged["https://example.com/font.woff2"], "abcdef1234567890.woff2")
  } finally {
    await Deno.remove(tmpDir, { recursive: true })
  }
})
