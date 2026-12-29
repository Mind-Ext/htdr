/**
 * Builds the htdr MV3 WebExtension for both Chrome and Firefox.
 * Emits:
 *   - dist/extension/chrome/ + dist/extension/htdr-connector-chrome.zip
 *   - dist/extension/firefox/ + dist/extension/htdr-connector-firefox.zip
 *
 * Copies pre-rendered PNG icons from assets/icons/extension/
 * (regenerate with `pnpm icons` after editing src/ui/icons.ts).
 */

import * as esbuild from "esbuild"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { deflateRawSync } from "node:zlib"
import { CONNECTOR_VERSION } from "../src/shared/version.ts"
import { A11Y_BASELINE_CSS, DESIGN_TOKENS_CSS } from "../src/ui/tokens.ts"

// Intentionally versioned independently from the daemon so daemon releases do not require store re-reviews.
export { CONNECTOR_VERSION as EXTENSION_VERSION } from "../src/shared/version.ts"

export const EXTENSION_ICON_VARIANTS = ["connected", "disconnected", "error"] as const
export type ExtensionIconVariant = (typeof EXTENSION_ICON_VARIANTS)[number]

export const EXTENSION_ICON_SIZES = [16, 32, 48, 128] as const

export type ExtensionTarget = "chrome" | "firefox"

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

export function encodeZip(entries: Array<{ name: string; data: Uint8Array }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8")
    const rawBuf = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
    const checksum = crc32(rawBuf)
    const deflated = deflateRawSync(rawBuf, { level: 9 })
    const useDeflate = deflated.length < rawBuf.length
    const method = useDeflate ? 8 : 0
    const payload = useDeflate ? deflated : rawBuf

    const localHeader = Buffer.alloc(30 + nameBuf.length)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 flag
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10) // mod time
    localHeader.writeUInt16LE(0x0021, 12) // mod date (1980-01-01)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // extra length
    nameBuf.copy(localHeader, 30)

    const centralHeader = Buffer.alloc(46 + nameBuf.length)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4) // version made by
    centralHeader.writeUInt16LE(20, 6) // version needed
    centralHeader.writeUInt16LE(0x0800, 8) // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0x0021, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra length
    centralHeader.writeUInt16LE(0, 32) // comment length
    centralHeader.writeUInt16LE(0, 34) // disk number start
    centralHeader.writeUInt16LE(0, 36) // internal file attributes
    centralHeader.writeUInt32LE(0, 38) // external file attributes
    centralHeader.writeUInt32LE(offset, 42)
    nameBuf.copy(centralHeader, 46)

    localParts.push(localHeader, payload)
    centralParts.push(centralHeader)
    offset += localHeader.length + payload.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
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
    name: "htdr connector",
    version: CONNECTOR_VERSION,
    description: "Web connector for htdr — a local-first HTML paper archiver and reader",
    homepage_url: "https://github.com/Mind-Ext/htdr",
    icons: iconMap("connected"),
    permissions: ["activeTab", "scripting", "alarms", "contextMenus", "storage"],
    host_permissions: ["http://127.0.0.1/*", "http://localhost/*", "<all_urls>"],
    options_ui: {
      page: "options.html",
      open_in_tab: false,
    },
    commands: {
      _execute_action: {
        description: "Save to htdr",
      },
    },
    action: {
      default_title: "htdr daemon not running (click to retry)",
      default_icon: iconMap("disconnected"),
      ...(target === "firefox" ? { default_area: "navbar" } : {}),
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
          strict_min_version: "140.0",
          data_collection_permissions: {
            required: ["none"],
          },
        },
        gecko_android: {
          strict_min_version: "142.0",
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
  const iconsSourceDir = join(projectRoot, "assets", "icons", "extension")

  // Load pre-rendered PNG icons from assets/icons/extension/
  const iconFiles = new Map<string, Buffer>()
  for (const variant of EXTENSION_ICON_VARIANTS) {
    for (const size of EXTENSION_ICON_SIZES) {
      const filename = `${variant}-${size}.png`
      iconFiles.set(filename, await readFile(join(iconsSourceDir, filename)))
    }
  }

  // Bundle background.js, capture.js, and options.js in memory once
  const backgroundEntry = join(projectRoot, "src/connector/extension/background.ts")
  const captureEntry = join(projectRoot, "src/connector/extension/capture.ts")
  const optionsEntry = join(projectRoot, "src/connector/extension/options.ts")
  const optionsHtmlPath = join(projectRoot, "src/connector/extension/options.html")

  const [bgBuild, captureBuild, optionsBuild, optionsHtmlRaw] = await Promise.all([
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
    esbuild.build({
      entryPoints: [optionsEntry],
      bundle: true,
      write: false,
      format: "iife",
      target: "es2022",
      minify: false,
    }),
    readFile(optionsHtmlPath, "utf8"),
  ])

  const tokensPlaceholder = "/* __HTDR_TOKENS_CSS__ */"
  if (!optionsHtmlRaw.includes(tokensPlaceholder)) {
    throw new Error(`Missing ${tokensPlaceholder} placeholder in ${optionsHtmlPath}`)
  }
  const tokensCss = `${DESIGN_TOKENS_CSS}\n${A11Y_BASELINE_CSS}`
  const optionsHtmlBuf = Buffer.from(
    optionsHtmlRaw.replace(tokensPlaceholder, () => tokensCss),
    "utf8",
  )

  const backgroundJs = bgBuild.outputFiles[0].contents
  const captureJs = captureBuild.outputFiles[0].contents
  const optionsJs = optionsBuild.outputFiles[0].contents

  const targets: ExtensionTarget[] = ["chrome", "firefox"]
  for (const target of targets) {
    const targetDir = join(extRoot, target)
    const iconsDir = join(targetDir, "icons")
    await rm(targetDir, { recursive: true, force: true })
    await mkdir(iconsDir, { recursive: true })

    const manifestBuf = Buffer.from(JSON.stringify(buildManifest(target), null, 2) + "\n", "utf8")

    await Promise.all([
      writeFile(join(targetDir, "manifest.json"), manifestBuf),
      writeFile(join(targetDir, "background.js"), backgroundJs),
      writeFile(join(targetDir, "capture.js"), captureJs),
      writeFile(join(targetDir, "options.html"), optionsHtmlBuf),
      writeFile(join(targetDir, "options.js"), optionsJs),
      ...Array.from(iconFiles.entries()).map(([filename, png]) =>
        writeFile(join(iconsDir, filename), png),
      ),
    ])

    const zipEntries: Array<{ name: string; data: Uint8Array }> = [
      { name: "manifest.json", data: manifestBuf },
      { name: "background.js", data: backgroundJs },
      { name: "capture.js", data: captureJs },
      { name: "options.html", data: optionsHtmlBuf },
      { name: "options.js", data: optionsJs },
      ...Array.from(iconFiles.entries()).map(([filename, png]) => ({
        name: `icons/${filename}`,
        data: png,
      })),
    ]
    const zipPath = join(extRoot, `htdr-connector-${target}.zip`)
    await writeFile(zipPath, encodeZip(zipEntries))

    console.log(`[htdr] Built ${target} MV3 extension -> ${targetDir} (+ ${zipPath})`)
  }

  await esbuild.stop()
}

if (import.meta.main) {
  await buildExtensions()
}
