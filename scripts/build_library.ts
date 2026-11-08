/**
 * Builds the htdr library client bundle using esbuild.
 * Emits dist/htdr-library.js for the standalone library page.
 */

import * as esbuild from "esbuild"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..")

export const libraryBuildOptions: esbuild.BuildOptions = {
  entryPoints: [join(projectRoot, "src/library/index.tsx")],
  bundle: true,
  outfile: join(projectRoot, "dist/htdr-library.js"),
  format: "iife",
  banner: { js: "// htdr library bundle" },
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  target: "es2022",
  minify: true,
}

async function build() {
  const distDir = join(projectRoot, "dist")
  await mkdir(distDir, { recursive: true })

  const outfile = libraryBuildOptions.outfile!

  console.log(`[htdr] Building library bundle: ${outfile}`)

  await esbuild.build(libraryBuildOptions)

  await esbuild.stop()

  console.log(`[htdr] Successfully built ${outfile}`)
}

if (import.meta.main) {
  await build()
}
