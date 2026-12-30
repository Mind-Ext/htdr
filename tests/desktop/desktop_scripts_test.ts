import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  computeSha256,
  createFallbackSidecar,
  detectHostTargetTriple,
  getArchiveFilename,
  getSidecarBinaryPath,
  parseFetchArgs,
  parseShasums,
  resolveVersionFromShasums,
  SUPPORTED_TARGETS,
  verifyFileSha256,
} from "../../scripts/fetch_node_sidecar.ts"
import { encodeIcns, encodeIco, TRAY_ICON_SIZE } from "../../scripts/render_icons.ts"

describe("fetch_node_sidecar", () => {
  it("maps host platforms and architectures to supported Rust target triples", () => {
    expect(detectHostTargetTriple("linux", "x64")).toBe("x86_64-unknown-linux-gnu")
    expect(detectHostTargetTriple("linux", "arm64")).toBe("aarch64-unknown-linux-gnu")
    expect(detectHostTargetTriple("darwin", "arm64")).toBe("aarch64-apple-darwin")
    expect(detectHostTargetTriple("darwin", "x64")).toBe("x86_64-apple-darwin")
    expect(detectHostTargetTriple("win32", "x64")).toBe("x86_64-pc-windows-msvc")
    expect(detectHostTargetTriple("win32", "arm64")).toBe("aarch64-pc-windows-msvc")
    expect(() => detectHostTargetTriple("freebsd", "x64")).toThrow(/Unsupported host/)
  })

  it("computes official archive filenames and sidecar binary paths for all targets", () => {
    expect(SUPPORTED_TARGETS).toHaveLength(6)
    expect(getArchiveFilename("26.1.0", "x86_64-unknown-linux-gnu")).toBe(
      "node-v26.1.0-linux-x64.tar.xz",
    )
    expect(getArchiveFilename("v26.1.0", "aarch64-apple-darwin")).toBe(
      "node-v26.1.0-darwin-arm64.tar.gz",
    )
    expect(getArchiveFilename("v26.1.0", "x86_64-pc-windows-msvc")).toBe("node-v26.1.0-win-x64.zip")
    expect(getArchiveFilename("v26.1.0", "aarch64-pc-windows-msvc")).toBe(
      "node-v26.1.0-win-arm64.zip",
    )
    expect(getSidecarBinaryPath("/tmp/bin", "x86_64-unknown-linux-gnu")).toBe(
      join("/tmp/bin", "node-x86_64-unknown-linux-gnu"),
    )
    expect(getSidecarBinaryPath("/tmp/bin", "x86_64-pc-windows-msvc")).toBe(
      join("/tmp/bin", "node-x86_64-pc-windows-msvc.exe"),
    )
    expect(getSidecarBinaryPath("/tmp/bin", "aarch64-pc-windows-msvc")).toBe(
      join("/tmp/bin", "node-aarch64-pc-windows-msvc.exe"),
    )
  })

  it("parses SHASUMS256.txt and verifies SHA-256 checksums", async () => {
    const sampleData = new TextEncoder().encode("htdr-node-sidecar-test")
    const expectedHash = computeSha256(sampleData)
    const shasumsText = [
      `${expectedHash}  node-v26.4.0-linux-x64.tar.xz`,
      `${"a".repeat(64)} *node-v26.4.0-win-x64.zip`,
    ].join("\n")

    expect(resolveVersionFromShasums(shasumsText)).toBe("v26.4.0")
    const parsed = parseShasums(shasumsText)
    expect(parsed.get("node-v26.4.0-linux-x64.tar.xz")).toBe(expectedHash)
    expect(parsed.get("node-v26.4.0-win-x64.zip")).toBe("a".repeat(64))

    const dir = await mkdtemp(join(tmpdir(), "htdr-sha-test-"))
    try {
      const filePath = join(dir, "sample.bin")
      await writeFile(filePath, sampleData)
      expect(await verifyFileSha256(filePath, expectedHash)).toBe(true)
      expect(await verifyFileSha256(filePath, "0".repeat(64))).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("parses CLI arguments cleanly", () => {
    expect(
      parseFetchArgs(
        ["--target", "aarch64-apple-darwin", "--version", "26.2.0", "--fallback", "--force"],
        "x86_64-unknown-linux-gnu",
      ),
    ).toEqual({
      target: "aarch64-apple-darwin",
      version: "v26.2.0",
      fallback: true,
      force: true,
    })
  })

  it("creates a working fallback sidecar in a temporary directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "htdr-fallback-test-"))
    try {
      const target = detectHostTargetTriple()
      const dest = await createFallbackSidecar({
        binariesDir: dir,
        targetTriple: target,
        force: true,
      })
      const info = await stat(dest)
      expect(info.isFile()).toBe(true)

      // Fallback sidecar must clear any stale .sha256 cache stamp
      await writeFile(`${dest}.sha256`, "v26.1.0:deadbeef\n", "utf8")
      await createFallbackSidecar({
        binariesDir: dir,
        targetTriple: target,
        force: true,
      })
      await expect(stat(`${dest}.sha256`)).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe("render_icons", () => {
  it("encodes valid ICO and ICNS containers", () => {
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])

    const ico = encodeIco([{ size: 32, png: fakePng }])
    expect(ico.readUInt16LE(0)).toBe(0)
    expect(ico.readUInt16LE(2)).toBe(1)
    expect(ico.readUInt16LE(4)).toBe(1)

    const icns = encodeIcns([{ ostype: "ic07", png: fakePng }])
    expect(icns.subarray(0, 4).toString("ascii")).toBe("icns")
    expect(icns.subarray(8, 12).toString("ascii")).toBe("ic07")
  })

  it("ships valid pre-rendered desktop bundle and tray icons", async () => {
    const iconsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "desktop", "icons")
    const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
    const expectedPngs: Array<[string, number]> = [
      ["32x32.png", 32],
      ["128x128.png", 128],
      ["128x128@2x.png", 256],
      ["icon.png", 512],
      ["tray-running.png", TRAY_ICON_SIZE],
      ["tray-stopped.png", TRAY_ICON_SIZE],
      ["tray-error.png", TRAY_ICON_SIZE],
    ]

    for (const [name, size] of expectedPngs) {
      const bytes = await readFile(join(iconsDir, name))
      expect([...bytes.subarray(0, 8)]).toEqual(pngSignature)
      expect(bytes.readUInt32BE(16)).toBe(size)
      expect(bytes.readUInt32BE(20)).toBe(size)
    }

    const icnsBytes = await readFile(join(iconsDir, "icon.icns"))
    expect(icnsBytes.subarray(0, 4).toString("ascii")).toBe("icns")
    const icoBytes = await readFile(join(iconsDir, "icon.ico"))
    expect(icoBytes.readUInt16LE(0)).toBe(0)
    expect(icoBytes.readUInt16LE(2)).toBe(1)
  })
})
