/**
 * Builds the htdr browser connector userscript using esbuild.
 * Emits dist/htdr-connector.user.js with Tampermonkey/Violentmonkey headers.
 */

import * as esbuild from "esbuild"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { CONNECTOR_VERSION } from "../src/shared/version.ts"

const USERSCRIPT_BANNER = `// ==UserScript==
// @name         htdr Connector
// @namespace    https://github.com/htdr/htdr
// @version      ${CONNECTOR_VERSION}
// @description  Web connector for htdr — a local-first HTML paper archiver and reader
// @match        *://*/*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      127.0.0.1
// @connect      localhost
// @connect      *
// @run-at       document-end
// ==/UserScript==
`

async function build() {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const projectRoot = join(currentDir, "..")
  const distDir = join(projectRoot, "dist")
  await mkdir(distDir, { recursive: true })

  const entryPoint = join(projectRoot, "src/connector/userscript/index.ts")
  const outfile = join(distDir, "htdr-connector.user.js")

  console.log(`[htdr] Building connector userscript: ${entryPoint} -> ${outfile}`)

  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile,
    format: "iife",
    banner: { js: USERSCRIPT_BANNER },
    target: "es2022",
    minify: false,
  })

  await esbuild.stop()
  console.log(`[htdr] Successfully built ${outfile}`)
}

if (import.meta.main) {
  await build()
}
