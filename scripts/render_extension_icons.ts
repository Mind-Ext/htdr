/**
 * Generates the extension SVGs and pre-rendered PNG icons from the single-source-of-truth
 * `getHtdrLogoSvg()` in src/ui/icons.ts using ImageMagick (`magick`).
 *
 * Run manually whenever HTDR_LOGO_GEOMETRY or HTDR_STATUS_COLORS change:
 *   node scripts/render_extension_icons.ts
 */

import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { getHtdrLogoSvg, HTDR_STATUS_COLORS } from "../src/ui/icons.ts"
import { EXTENSION_ICON_SIZES, EXTENSION_ICON_VARIANTS } from "./build_extension.ts"

const currentDir = dirname(fileURLToPath(import.meta.url))
const iconsDir = join(currentDir, "..", "assets", "icons", "extension")
await mkdir(iconsDir, { recursive: true })

for (const variant of EXTENSION_ICON_VARIANTS) {
  const svgPath = join(iconsDir, `${variant}.svg`)
  await writeFile(svgPath, getHtdrLogoSvg(HTDR_STATUS_COLORS[variant]) + "\n", "utf8")
  for (const size of EXTENSION_ICON_SIZES) {
    const pngPath = join(iconsDir, `${variant}-${size}.png`)
    execFileSync("magick", [
      "-background",
      "none",
      "-density",
      "384",
      svgPath,
      "-resize",
      `${size}x${size}`,
      `PNG32:${pngPath}`,
    ])
  }
}

console.log(
  `[htdr] Rendered ${EXTENSION_ICON_VARIANTS.length} SVGs and ${EXTENSION_ICON_VARIANTS.length * EXTENSION_ICON_SIZES.length} PNG icons in ${iconsDir}`,
)
