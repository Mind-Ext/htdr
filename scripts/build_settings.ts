/**
 * Builds the htdr settings client bundle using esbuild.
 * Emits dist/htdr-settings.js for the standalone settings page.
 */

import * as esbuild from "esbuild"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..")

export const settingsBuildOptions: esbuild.BuildOptions = {
  entryPoints: [join(projectRoot, "src/settings/index.tsx")],
  bundle: true,
  outfile: join(projectRoot, "dist/htdr-settings.js"),
  format: "iife",
  banner: { js: "// htdr settings bundle" },
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  target: "es2022",
  minify: true,
}

async function build() {
  const distDir = join(projectRoot, "dist")
  await mkdir(distDir, { recursive: true })

  const outfile = settingsBuildOptions.outfile!

  console.log(`[htdr] Building settings bundle: ${outfile}`)

  await esbuild.build(settingsBuildOptions)

  await esbuild.stop()

  console.log(`[htdr] Successfully built ${outfile}`)
}

if (import.meta.main) {
  await build()
}
