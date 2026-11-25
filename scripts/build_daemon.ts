/**
 * Builds the standalone htdr daemon & CLI bundle using esbuild.
 * Emits dist/daemon.mjs with a Node shebang and CJS require shim so it runs
 * without node_modules present.
 */

import * as esbuild from "esbuild"
import { chmod, mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const DAEMON_BANNER = [
  "#!/usr/bin/env node",
  'import { createRequire as __htdrCreateRequire } from "node:module";',
  "const require = __htdrCreateRequire(import.meta.url);",
].join("\n")

async function build() {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const projectRoot = join(currentDir, "..")
  const distDir = join(projectRoot, "dist")
  await mkdir(distDir, { recursive: true })

  const entryPoint = join(projectRoot, "src/daemon/main.ts")
  const outfile = join(distDir, "daemon.mjs")

  console.log(`[htdr] Building daemon bundle: ${entryPoint} -> ${outfile}`)

  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile,
    platform: "node",
    format: "esm",
    target: "node26",
    alias: {
      "css-tree": "css-tree/dist/csstree.esm",
    },
    banner: { js: DAEMON_BANNER },
    minify: false,
  })

  await esbuild.stop()
  await chmod(outfile, 0o755)
  console.log(`[htdr] Successfully built ${outfile}`)
}

if (import.meta.main) {
  await build()
}
