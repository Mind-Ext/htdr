/**
 * Builds the htdr reader client bundle using esbuild.
 * Emits dist/htdr-reader.js for portable injection and static serving.
 */

import * as esbuild from "esbuild"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const READER_BANNER = `// htdr reader bundle`

async function build() {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const projectRoot = join(currentDir, "..")
  const distDir = join(projectRoot, "dist")
  await mkdir(distDir, { recursive: true })

  const entryPoint = join(projectRoot, "src/reader/index.tsx")
  const outfile = join(distDir, "htdr-reader.js")

  console.log(`[htdr] Building reader bundle: ${entryPoint} -> ${outfile}`)

  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile,
    format: "iife",
    banner: { js: READER_BANNER },
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    target: "es2022",
    minify: true,
  })

  await esbuild.stop()

  console.log(`[htdr] Successfully built ${outfile}`)
}

if (import.meta.main) {
  await build()
}
