import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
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
import {
  encodeIcns,
  encodeIco,
  generateDesktopIcons,
  TRAY_ICON_SIZE,
} from "../../scripts/generate_desktop_icons.ts"

describe("fetch_node_sidecar", () => {
  it("maps host platforms and architectures to supported Rust target triples", () => {
    expect(detectHostTargetTriple("linux", "x64")).toBe("x86_64-unknown-linux-gnu")
    expect(detectHostTargetTriple("linux", "arm64")).toBe("aarch64-unknown-linux-gnu")
    expect(detectHostTargetTriple("darwin", "arm64")).toBe("aarch64-apple-darwin")
    expect(detectHostTargetTriple("darwin", "x64")).toBe("x86_64-apple-darwin")
    expect(detectHostTargetTriple("win32", "x64")).toBe("x86_64-pc-windows-msvc")
    expect(() => detectHostTargetTriple("freebsd", "x64")).toThrow(/Unsupported host/)
  })

  it("computes official archive filenames and sidecar binary paths for all targets", () => {
    expect(SUPPORTED_TARGETS).toHaveLength(5)
    expect(getArchiveFilename("26.1.0", "x86_64-unknown-linux-gnu")).toBe(
      "node-v26.1.0-linux-x64.tar.xz",
    )
    expect(getArchiveFilename("v26.1.0", "aarch64-apple-darwin")).toBe(
      "node-v26.1.0-darwin-arm64.tar.gz",
    )
    expect(getArchiveFilename("v26.1.0", "x86_64-pc-windows-msvc")).toBe("node-v26.1.0-win-x64.zip")
    expect(getSidecarBinaryPath("/tmp/bin", "x86_64-unknown-linux-gnu")).toBe(
      join("/tmp/bin", "node-x86_64-unknown-linux-gnu"),
    )
    expect(getSidecarBinaryPath("/tmp/bin", "x86_64-pc-windows-msvc")).toBe(
      join("/tmp/bin", "node-x86_64-pc-windows-msvc.exe"),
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

describe("generate_desktop_icons", () => {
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

  it("renders all 6 bundle icons and 3 tray PNGs from the unified SVG logo", async () => {
    const dir = await mkdtemp(join(tmpdir(), "htdr-icons-test-"))
    try {
      const files = await generateDesktopIcons(dir)
      expect(files).toHaveLength(9)

      const png32 = await readFile(join(dir, "32x32.png"))
      expect([...png32.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      expect(png32.readUInt32BE(16)).toBe(32)
      expect(png32.readUInt32BE(20)).toBe(32)

      const trayRunning = await readFile(join(dir, "tray-running.png"))
      expect(trayRunning.readUInt32BE(16)).toBe(TRAY_ICON_SIZE)
      expect(trayRunning.readUInt32BE(20)).toBe(TRAY_ICON_SIZE)

      const icnsBytes = await readFile(join(dir, "icon.icns"))
      expect(icnsBytes.subarray(0, 4).toString("ascii")).toBe("icns")
      const icoBytes = await readFile(join(dir, "icon.ico"))
      expect(icoBytes.readUInt16LE(2)).toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
