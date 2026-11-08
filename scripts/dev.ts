/** Builds and watches settings and library before starting the daemon's existing Node watcher. */
import * as esbuild from "esbuild"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { libraryBuildOptions } from "./build_library.ts"
import { settingsBuildOptions } from "./build_settings.ts"

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..")
await mkdir(join(projectRoot, "dist"), { recursive: true })
const context = await esbuild.context({ ...settingsBuildOptions, logLevel: "info" })
const libraryContext = await esbuild.context({ ...libraryBuildOptions, logLevel: "info" })
let daemon: ChildProcess | undefined
let stopping = false

async function stop(code: number) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  daemon?.kill("SIGTERM")
  await Promise.all([context.dispose(), libraryContext.dispose()])
  await esbuild.stop()
}

process.once("SIGINT", () => {
  void stop(0)
})
process.once("SIGTERM", () => {
  void stop(0)
})

try {
  await Promise.all([context.rebuild(), libraryContext.rebuild()])
  await Promise.all([context.watch(), libraryContext.watch()])
  if (!stopping) {
    console.log("[htdr] Settings and library builds are ready; watching frontend changes.")
    daemon = spawn(process.execPath, ["--watch", "src/daemon/main.ts", ...process.argv.slice(2)], {
      cwd: projectRoot,
      stdio: "inherit",
    })
    daemon.once("error", (error) => {
      console.error(error)
      void stop(1)
    })
    daemon.once("exit", (code, signal) => {
      void stop(code ?? (signal ? 1 : 0))
    })
  }
} catch (error) {
  console.error(error)
  await stop(1)
}
