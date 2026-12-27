/**
 * Builds the htdr MV3 WebExtension for both Chrome and Firefox.
 * Emits:
 *   - dist/extension/chrome/
 *   - dist/extension/firefox/
 *
 * Generates Crisp Paper `[h_]` status icons (matching the desktop tray icon):
 *   - connected:    #74b816 (oc-lime-7, green)
 *   - disconnected: #f59f00 (oc-yellow-7, orange)
 *   - error:        #f03e3e (oc-red-7, red)
 */

import * as esbuild from "esbuild"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { deflateSync } from "node:zlib"

// Intentionally versioned independently from the daemon so daemon releases do not require store re-reviews.
export const EXTENSION_VERSION = "0.1.0"

export const EXTENSION_ICON_COLORS = {
  connected: "#74b816", // oc-lime-7 (green)
  disconnected: "#f59f00", // oc-yellow-7 (orange)
  error: "#f03e3e", // oc-red-7 (red)
} as const

export type ExtensionIconVariant = keyof typeof EXTENSION_ICON_COLORS

export const EXTENSION_ICON_SIZES = [16, 32, 48, 128] as const

export type ExtensionTarget = "chrome" | "firefox"

interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

function parseHexColor(hex: string): RgbaColor {
  const clean = hex.replace(/^#/, "")
  if (clean.length !== 6) {
    throw new Error(`Invalid hex color: ${hex}`)
  }
  const value = Number.parseInt(clean, 16)
  return {
    r: (value >> 16) & 0xff,
    g: (value >> 8) & 0xff,
    b: value & 0xff,
    a: 255,
  }
}

function sdRoundedRect(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): number {
  const cx = x + w * 0.5
  const cy = y + h * 0.5
  const hx = w * 0.5 - r
  const hy = h * 0.5 - r
  const dx = Math.abs(px - cx) - hx
  const dy = Math.abs(py - cy) - hy
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  const inside = Math.min(Math.max(dx, dy), 0)
  return outside + inside - r
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax
  const vy = by - ay
  const wx = px - ax
  const wy = py - ay
  const lenSq = vx * vx + vy * vy
  if (lenSq === 0) return Math.hypot(wx, wy)
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq))
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

// Pre-sampled polyline approximation of the cubic Bezier arch of lowercase 'h':
// M9.8 14.2 C9.8 12.0 11.8 11.0 14.7 11.0 C17.6 11.0 19.6 12.4 19.6 15.0 V19.4
function buildHArchPoints(stepsPerCurve = 24): Array<[number, number]> {
  const pts: Array<[number, number]> = []
  const sampleCubic = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    includeStart: boolean,
  ) => {
    const start = includeStart ? 0 : 1
    for (let i = start; i <= stepsPerCurve; i++) {
      const t = i / stepsPerCurve
      const mt = 1 - t
      const x = mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3
      const y = mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3
      pts.push([x, y])
    }
  }
  sampleCubic(9.8, 14.2, 9.8, 12.0, 11.8, 11.0, 14.7, 11.0, true)
  sampleCubic(14.7, 11.0, 17.6, 11.0, 19.6, 12.4, 19.6, 15.0, false)
  pts.push([19.6, 19.4])
  return pts
}

const H_ARCH_POINTS = buildHArchPoints(24)

function distToHStroke(px: number, py: number): number {
  let minD = distToSegment(px, py, 9.8, 6.0, 9.8, 19.4)
  for (let i = 0; i < H_ARCH_POINTS.length - 1; i++) {
    const [ax, ay] = H_ARCH_POINTS[i]
    const [bx, by] = H_ARCH_POINTS[i + 1]
    const d = distToSegment(px, py, ax, ay, bx, by)
    if (d < minD) minD = d
  }
  return minD
}

function blendOver(dst: RgbaColor, src: RgbaColor): RgbaColor {
  const sa = src.a / 255
  if (sa <= 0) return dst
  const da = dst.a / 255
  const outA = sa + da * (1 - sa)
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 }
  return {
    r: (src.r * sa + dst.r * da * (1 - sa)) / outA,
    g: (src.g * sa + dst.g * da * (1 - sa)) / outA,
    b: (src.b * sa + dst.b * da * (1 - sa)) / outA,
    a: outA * 255,
  }
}

/**
 * Renders the Crisp Paper `[h_]` monogram into a tightly packed RGBA8 buffer (`size * size * 4`)
 * using 4x4 supersampled anti-aliasing (matching desktop/src/icons.rs).
 */
export function renderMonogramRgba(
  size: number,
  barColorHex: string = EXTENSION_ICON_COLORS.connected,
): Uint8Array {
  const paperFill = parseHexColor("#f8f9fa")
  const paperStroke = parseHexColor("#ced4da")
  const glyphStroke = parseHexColor("#212529")
  const barFill = parseHexColor(barColorHex)

  const out = new Uint8Array(size * size * 4)
  const samples = 4
  const invSamples = 1 / samples
  const invTotal = 1 / (samples * samples)
  const scale = 32 / size

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0
      let accG = 0
      let accB = 0
      let accA = 0

      for (let sy = 0; sy < samples; sy++) {
        const y = (py + (sy + 0.5) * invSamples) * scale
        for (let sx = 0; sx < samples; sx++) {
          const x = (px + (sx + 0.5) * invSamples) * scale
          let color: RgbaColor = { r: 0, g: 0, b: 0, a: 0 }

          // 1. Paper tile: x=1.5, y=1.5, w=29, h=29, rx=6.5, stroke 1.5
          const tileDist = sdRoundedRect(x, y, 1.5, 1.5, 29.0, 29.0, 6.5)
          if (tileDist <= 0) {
            color = blendOver(color, paperFill)
          }
          if (Math.abs(tileDist) <= 0.75) {
            color = blendOver(color, paperStroke)
          }

          // 2. Status underline bar: x=6.6, y=22.8, w=18.2, h=4.2, rx=1.6
          const barDist = sdRoundedRect(x, y, 6.6, 22.8, 18.2, 4.2, 1.6)
          if (barDist <= 0) {
            color = blendOver(color, barFill)
          }

          // 3. Lowercase 'h' stroke: width=3.6 (radius=1.8)
          if (distToHStroke(x, y) <= 1.8) {
            color = blendOver(color, glyphStroke)
          }

          const a = color.a / 255
          accR += color.r * a
          accG += color.g * a
          accB += color.b * a
          accA += a
        }
      }

      const avgA = accA * invTotal
      const idx = (py * size + px) * 4
      if (avgA > 0) {
        out[idx] = Math.round(Math.min(255, (accR * invTotal) / avgA))
        out[idx + 1] = Math.round(Math.min(255, (accG * invTotal) / avgA))
        out[idx + 2] = Math.round(Math.min(255, (accB * invTotal) / avgA))
        out[idx + 3] = Math.round(Math.min(255, avgA * 255))
      }
    }
  }

  return out
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.length)
  chunk.writeUInt32BE(data.length, 0)
  chunk.write(type, 4, 4, "ascii")
  chunk.set(data, 8)
  const crc = crc32(chunk.subarray(4, 8 + data.length))
  chunk.writeUInt32BE(crc, 8 + data.length)
  return chunk
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    raw[rowStart] = 0 // filter type None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1)
  }

  const compressed = deflateSync(raw, { level: 9 })

  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ])
}

export function buildManifest(target: ExtensionTarget): Record<string, unknown> {
  const iconMap = (variant: ExtensionIconVariant): Record<string, string> => ({
    "16": `icons/${variant}-16.png`,
    "32": `icons/${variant}-32.png`,
    "48": `icons/${variant}-48.png`,
    "128": `icons/${variant}-128.png`,
  })

  const base: Record<string, unknown> = {
    manifest_version: 3,
    name: "htdr Connector",
    version: EXTENSION_VERSION,
    description: "High-fidelity 1-click web paper archiver & deduplicator for htdr",
    icons: iconMap("connected"),
    permissions: ["activeTab", "scripting", "alarms"],
    host_permissions: ["http://127.0.0.1/*", "http://localhost/*", "<all_urls>"],
    action: {
      default_title: "htdr daemon not running (click to retry)",
      default_icon: iconMap("disconnected"),
    },
  }

  if (target === "firefox") {
    return {
      ...base,
      background: {
        scripts: ["background.js"],
      },
      browser_specific_settings: {
        gecko: {
          id: "connector@htdr.app",
          strict_min_version: "127.0",
        },
      },
    }
  }

  return {
    ...base,
    background: {
      service_worker: "background.js",
    },
  }
}

export async function buildExtensions(outputRoot?: string): Promise<void> {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const projectRoot = join(currentDir, "..")
  const extRoot = outputRoot ?? join(projectRoot, "dist", "extension")

  // Pre-render all icon PNGs once
  const renderedIcons = new Map<string, Buffer>()
  for (const [variant, hex] of Object.entries(EXTENSION_ICON_COLORS)) {
    for (const size of EXTENSION_ICON_SIZES) {
      const rgba = renderMonogramRgba(size, hex)
      renderedIcons.set(`${variant}-${size}.png`, encodePng(size, size, rgba))
    }
  }

  // Bundle background.js and capture.js in memory once
  const backgroundEntry = join(projectRoot, "src/connector/extension/background.ts")
  const captureEntry = join(projectRoot, "src/connector/extension/capture.ts")

  const [bgBuild, captureBuild] = await Promise.all([
    esbuild.build({
      entryPoints: [backgroundEntry],
      bundle: true,
      write: false,
      format: "iife",
      target: "es2022",
      minify: false,
    }),
    esbuild.build({
      entryPoints: [captureEntry],
      bundle: true,
      write: false,
      format: "iife",
      target: "es2022",
      minify: false,
    }),
  ])

  const backgroundJs = bgBuild.outputFiles[0].contents
  const captureJs = captureBuild.outputFiles[0].contents

  const targets: ExtensionTarget[] = ["chrome", "firefox"]
  for (const target of targets) {
    const targetDir = join(extRoot, target)
    const iconsDir = join(targetDir, "icons")
    await rm(targetDir, { recursive: true, force: true })
    await mkdir(iconsDir, { recursive: true })

    await Promise.all([
      writeFile(
        join(targetDir, "manifest.json"),
        JSON.stringify(buildManifest(target), null, 2) + "\n",
      ),
      writeFile(join(targetDir, "background.js"), backgroundJs),
      writeFile(join(targetDir, "capture.js"), captureJs),
      ...Array.from(renderedIcons.entries()).map(([filename, png]) =>
        writeFile(join(iconsDir, filename), png),
      ),
    ])

    console.log(`[htdr] Built ${target} MV3 extension -> ${targetDir}`)
  }

  await esbuild.stop()
}

if (import.meta.main) {
  await buildExtensions()
}
