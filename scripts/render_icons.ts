/**
 * Generates all pre-rendered Crisp Paper `[h_]` icons from the single-source-of-truth
 * `getHtdrLogoSvg()` and `HTDR_STATUS_COLORS` in src/ui/icons.ts using ImageMagick (`magick`):
 *   - Extension SVGs + PNGs (16/32/48/128px) in assets/icons/extension/
 *   - Desktop app bundle icons (PNG, ICO, ICNS) + 64x64 tray PNGs in desktop/icons/
 *
 * Run manually whenever HTDR_LOGO_GEOMETRY or HTDR_STATUS_COLORS change:
 *   pnpm icons
 */

import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { getHtdrLogoSvg, HTDR_STATUS_COLORS } from "../src/ui/icons.ts"
import { EXTENSION_ICON_SIZES, EXTENSION_ICON_VARIANTS } from "./build_extension.ts"

export const TRAY_ICON_VARIANTS = {
  running: HTDR_STATUS_COLORS.connected,
  stopped: HTDR_STATUS_COLORS.disconnected,
  error: HTDR_STATUS_COLORS.error,
} as const

export type TrayIconVariant = keyof typeof TRAY_ICON_VARIANTS

export const TRAY_ICON_SIZE = 64

export function renderSvgToPng(svgPath: string, size: number, outPngPath: string): void {
  const density = Math.max(384, Math.ceil((size * 72) / 32))
  execFileSync("magick", [
    "-background",
    "none",
    "-density",
    String(density),
    svgPath,
    "-resize",
    `${size}x${size}`,
    `PNG32:${outPngPath}`,
  ])
}

export function encodeIco(entries: Array<{ size: number; png: Buffer }>): Buffer {
  const count = entries.length
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type = ICO
  header.writeUInt16LE(count, 4)

  const dir = Buffer.alloc(count * 16)
  let offset = 6 + count * 16

  for (let i = 0; i < count; i++) {
    const { size, png } = entries[i]
    const base = i * 16
    dir[base] = size >= 256 ? 0 : size
    dir[base + 1] = size >= 256 ? 0 : size
    dir[base + 2] = 0 // color count
    dir[base + 3] = 0 // reserved
    dir.writeUInt16LE(1, base + 4) // color planes
    dir.writeUInt16LE(32, base + 6) // bits per pixel
    dir.writeUInt32LE(png.length, base + 8)
    dir.writeUInt32LE(offset, base + 12)
    offset += png.length
  }

  return Buffer.concat([header, dir, ...entries.map((e) => e.png)])
}

export function encodeIcns(entries: Array<{ ostype: string; png: Buffer }>): Buffer {
  const chunks: Buffer[] = []
  let totalSize = 8
  for (const { ostype, png } of entries) {
    if (ostype.length !== 4) {
      throw new Error(`Invalid ICNS OSType: ${ostype}`)
    }
    const chunkLen = 8 + png.length
    const chunkHeader = Buffer.alloc(8)
    chunkHeader.write(ostype, 0, 4, "ascii")
    chunkHeader.writeUInt32BE(chunkLen, 4)
    chunks.push(chunkHeader, png)
    totalSize += chunkLen
  }

  const fileHeader = Buffer.alloc(8)
  fileHeader.write("icns", 0, 4, "ascii")
  fileHeader.writeUInt32BE(totalSize, 4)
  return Buffer.concat([fileHeader, ...chunks])
}

export async function renderExtensionIcons(outputDir?: string): Promise<string[]> {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const iconsDir = outputDir ?? join(currentDir, "..", "assets", "icons", "extension")
  await mkdir(iconsDir, { recursive: true })

  const written: string[] = []
  for (const variant of EXTENSION_ICON_VARIANTS) {
    const svgPath = join(iconsDir, `${variant}.svg`)
    await writeFile(svgPath, getHtdrLogoSvg(HTDR_STATUS_COLORS[variant]) + "\n", "utf8")
    written.push(svgPath)
    for (const size of EXTENSION_ICON_SIZES) {
      const pngPath = join(iconsDir, `${variant}-${size}.png`)
      renderSvgToPng(svgPath, size, pngPath)
      written.push(pngPath)
    }
  }
  return written
}

export async function renderDesktopIcons(outputDir?: string): Promise<string[]> {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const iconsDir = outputDir ?? join(currentDir, "..", "desktop", "icons")
  await mkdir(iconsDir, { recursive: true })

  const workDir = await mkdtemp(join(tmpdir(), "htdr-desktop-icons-"))
  try {
    const appSvgPath = join(workDir, "app.svg")
    await writeFile(appSvgPath, getHtdrLogoSvg(TRAY_ICON_VARIANTS.running) + "\n", "utf8")

    const sizes = [16, 32, 48, 128, 256, 512] as const
    const pngBySize = new Map<number, Buffer>()
    for (const size of sizes) {
      const tmpPng = join(workDir, `app-${size}.png`)
      renderSvgToPng(appSvgPath, size, tmpPng)
      pngBySize.set(size, await readFile(tmpPng))
    }

    const getPng = (size: number): Buffer => {
      const buf = pngBySize.get(size)
      if (!buf) throw new Error(`Missing rendered PNG for size ${size}`)
      return buf
    }

    const icoBuffer = encodeIco([
      { size: 16, png: getPng(16) },
      { size: 32, png: getPng(32) },
      { size: 48, png: getPng(48) },
      { size: 256, png: getPng(256) },
    ])

    const icnsBuffer = encodeIcns([
      { ostype: "ic07", png: getPng(128) },
      { ostype: "ic08", png: getPng(256) },
      { ostype: "ic09", png: getPng(512) },
    ])

    const outputs: Array<[string, Buffer]> = [
      ["32x32.png", getPng(32)],
      ["128x128.png", getPng(128)],
      ["128x128@2x.png", getPng(256)],
      ["icon.png", getPng(512)],
      ["icon.ico", icoBuffer],
      ["icon.icns", icnsBuffer],
    ]

    for (const [variant, color] of Object.entries(TRAY_ICON_VARIANTS)) {
      const variantSvg = join(workDir, `tray-${variant}.svg`)
      const variantPng = join(workDir, `tray-${variant}.png`)
      await writeFile(variantSvg, getHtdrLogoSvg(color) + "\n", "utf8")
      renderSvgToPng(variantSvg, TRAY_ICON_SIZE, variantPng)
      outputs.push([`tray-${variant}.png`, await readFile(variantPng)])
    }

    const written: string[] = []
    for (const [name, data] of outputs) {
      const fullPath = join(iconsDir, name)
      await writeFile(fullPath, data)
      written.push(fullPath)
    }

    return written
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const extFiles = await renderExtensionIcons()
  const desktopFiles = await renderDesktopIcons()
  console.log(
    `[htdr] Rendered ${extFiles.length} extension icon files and ${desktopFiles.length} desktop icon files`,
  )
}
