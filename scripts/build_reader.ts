/**
 * Builds the htdr reader client bundle using esbuild.
 * Emits dist/htdr-reader.js for portable injection and static serving.
 */

import * as esbuild from "esbuild"
import { copyFile, mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const READER_BANNER = `// htdr reader bundle`

async function build() {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const projectRoot = join(currentDir, "..")
  const distDir = join(projectRoot, "dist")
  const distRecogitoDir = join(distDir, "recogito")
  await mkdir(distRecogitoDir, { recursive: true })

  const entryPoint = join(projectRoot, "src/reader/index.ts")
  const outfile = join(distDir, "htdr-reader.js")

  console.log(`[htdr] Building reader bundle: ${entryPoint} -> ${outfile}`)

  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile,
    format: "iife",
    banner: { js: READER_BANNER },
    target: "es2022",
    minify: false,
  })

  await esbuild.stop()

  // Copy static annotator and recogito assets to dist/ for standalone daemon serving
  const recogitoSrcDir = join(projectRoot, "node_modules/@recogito/text-annotator/dist")
  await copyFile(
    join(projectRoot, "src/reader/htdr-annotator.js"),
    join(distDir, "htdr-annotator.js"),
  )
  await copyFile(
    join(recogitoSrcDir, "text-annotator.css"),
    join(distRecogitoDir, "text-annotator.css"),
  )
  await copyFile(
    join(recogitoSrcDir, "text-annotator.umd.js"),
    join(distRecogitoDir, "text-annotator.umd.js"),
  )

  console.log(`[htdr] Successfully built ${outfile} and copied static reader assets`)
}

if (import.meta.main) {
  await build()
}
