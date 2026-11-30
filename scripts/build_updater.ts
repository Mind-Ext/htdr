import * as esbuild from "esbuild"
import { copyFile, mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
await mkdir(`${root}dist`, { recursive: true })
await esbuild.build({
  entryPoints: [`${root}src/desktop/updater.ts`],
  outfile: `${root}dist/updater.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
})
for (const name of ["install.sh", "install.ps1"]) {
  await copyFile(`${root}scripts/${name}`, `${root}dist/${name}`)
}
await esbuild.stop()
