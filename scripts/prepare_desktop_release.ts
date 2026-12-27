/** Normalize native packager outputs for GitHub Releases and both installers.
 * Upload the resulting canonical package, its .sha256 file, and install scripts.
 * This command does not create or publish a release.
 */
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs, promisify } from "node:util"
import { releaseAssetName } from "../src/desktop/updater.ts"
import { DAEMON_VERSION } from "../src/shared/version.ts"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const { values } = parseArgs({
  options: { dir: { type: "string" }, source: { type: "string" } },
})
const directory = resolve(values.dir ?? join(root, "desktop/dist-packages"))
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
  version: string
}
if (version !== DAEMON_VERSION) {
  throw new Error(`package.json (${version}) and DAEMON_VERSION (${DAEMON_VERSION}) must match`)
}
const cargo = await readFile(join(root, "desktop/Cargo.toml"), "utf8")
const cargoPkgVersion = /^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1]
if (cargoPkgVersion !== version) throw new Error("JS and desktop versions must match")
const packager = await readFile(join(root, "desktop/Packager.toml"), "utf8")
if (!packager.includes(`version = "${version}"`)) {
  throw new Error("JS and Packager.toml versions must match")
}
const name = releaseAssetName(version, process.platform, process.arch)
const destination = join(directory, name)
if (process.platform === "darwin") {
  await promisify(execFile)("tar", ["-czf", destination, "-C", directory, "htdr.app"])
} else {
  const extension = process.platform === "win32" ? "-setup.exe" : ".AppImage"
  const candidates = (await readdir(directory)).filter((n) => n.endsWith(extension) && n !== name)
  const source =
    values.source ?? (candidates.length === 1 ? join(directory, candidates[0]) : undefined)
  if (!source) throw new Error("Specify --source when multiple native packages are present")
  await copyFile(resolve(source), destination)
}
const hash = createHash("sha256")
for await (const chunk of createReadStream(destination)) {
  if (!Buffer.isBuffer(chunk)) throw new Error("Unexpected release stream chunk")
  hash.update(chunk)
}
await writeFile(`${destination}.sha256`, `${hash.digest("hex")}\n`)
for (const script of ["install.sh", "install.ps1"]) {
  await copyFile(join(root, "scripts", script), join(directory, script))
}
console.log(`Release asset: ${destination}`)
