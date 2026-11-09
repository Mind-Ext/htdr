import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { DEFAULT_HOST, expandTilde, getDefaultArchiveDir, VERSION } from "./config.ts"
import { openUrlInSystem } from "./fs_util.ts"
import { initializeLibrary } from "./init.ts"
import { HtdrAlreadyRunningError, startServer } from "./server.ts"
import { discoverActiveDaemon } from "../shared/ports.ts"
import { injectDocumentFile } from "./ingest.ts"
import { formatBytes, pruneSharedAssets, type PruneResult } from "./storage_maintenance.ts"

export { VERSION } from "./config.ts"

export function printHelp(): void {
  console.log(`htdr — HyperText Do Read (v${VERSION})
Local-first HTML paper archiver and reader

USAGE:
  htdr [command] [options]

COMMANDS:
  serve [options]           Start local ingestion and reading daemon (default)
  init [options]            Open onboarding & setup page (/init) or bootstrap library
  prune [options]           Purge unreferenced asset blobs from shared_assets
  inject <path> [docId]     Inject annotation scripts into a document directory or HTML file
  help                      Show this help message

OPTIONS:
  -H, --host <string>        Host address to bind (default: ${DEFAULT_HOST})
  -d, --library-dir <path>   Root library directory (default: ~/htdr-library)
      --archive-dir <path>   Alias for --library-dir
  -y, --yes                  Initialize library directory non-interactively and exit (init only)
  -n, --dry-run              Simulate prune without deleting files (prune only)
  -h, --help                 Show help
  -v, --version              Show version
`)
}

export function parseCliArgs(rawArgs: string[]) {
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    strict: false,
    options: {
      host: { type: "string", short: "H", default: DEFAULT_HOST },
      "library-dir": { type: "string", default: undefined },
      "archive-dir": { type: "string", short: "d", default: undefined },
      yes: { type: "boolean", short: "y", default: false },
      "dry-run": { type: "boolean", short: "n", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  })

  const command = positionals[0] ? String(positionals[0]) : "serve"
  const targetPath = positionals[1] ? String(positionals[1]) : undefined
  const extraArg = positionals[2] ? String(positionals[2]) : undefined

  const hostStr = typeof values.host === "string" ? values.host : DEFAULT_HOST
  const rawArchiveDir =
    typeof values["library-dir"] === "string" && values["library-dir"].trim().length > 0
      ? values["library-dir"]
      : typeof values["archive-dir"] === "string" && values["archive-dir"].trim().length > 0
        ? values["archive-dir"]
        : getDefaultArchiveDir()
  const archiveDirStr = expandTilde(rawArchiveDir)

  return {
    command,
    targetPath,
    extraArg,
    host: hostStr,
    archiveDir: archiveDirStr,
    libraryDir: archiveDirStr,
    yes: Boolean(values.yes),
    dryRun: Boolean(values["dry-run"]),
    help: Boolean(values.help),
    version: Boolean(values.version),
  }
}

export async function runCli(rawArgs: string[] = process.argv.slice(2)): Promise<void> {
  const args = parseCliArgs(rawArgs)

  if (args.help || args.command === "help") {
    printHelp()
    process.exit(0)
  }

  if (args.version) {
    console.log(`htdr v${VERSION}`)
    process.exit(0)
  }

  if (args.command === "prune") {
    try {
      console.log(`[htdr] Scanning library at: ${args.archiveDir}`)

      let res: PruneResult | null = null

      // If local daemon is running for this archive, coordinate through its HTTP endpoint
      try {
        const targetArchiveDir = resolve(args.archiveDir)
        const daemonInfo = await discoverActiveDaemon({
          host: args.host,
          archiveDir: targetArchiveDir,
          matchArchiveDir: (cand, tgt) =>
            cand && tgt ? resolve(cand) === resolve(tgt) : cand === tgt,
        })
        if (daemonInfo) {
          const pruneRes = await fetch(`${daemonInfo.url}/api/prune`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              dryRun: args.dryRun,
              confirm: !args.dryRun,
              archiveDir: targetArchiveDir,
            }),
          })
          if (pruneRes.status === 409) {
            console.error(
              "[htdr] Prune aborted: Ingestion is currently in progress in the active daemon.",
            )
            process.exit(1)
          }
          if (pruneRes.ok) {
            const data = (await pruneRes.json()) as { ok: boolean; result: PruneResult }
            res = data.result
          }
        }
      } catch {
        // Daemon not running or unreachable, fallback to direct disk execution
      }

      if (!res) {
        res = await pruneSharedAssets(args.archiveDir, { dryRun: args.dryRun })
      }

      if (res.dryRun) {
        console.log(
          `[htdr] [Dry Run] Found ${res.prunedCount} unreferenced asset blobs (${formatBytes(res.reclaimedBytes)}). No files were deleted.`,
        )
        if (res.prunedFiles.length > 0) {
          console.log(`[htdr] Unreferenced assets:`)
          for (const f of res.prunedFiles) {
            console.log(`  - ${f}`)
          }
        }
      } else {
        console.log(
          `[htdr] Successfully pruned ${res.prunedCount} unreferenced asset blobs (${formatBytes(res.reclaimedBytes)} freed).`,
        )
        if (res.cleanedAssetsJsonEntries > 0) {
          console.log(
            `[htdr] Cleaned up ${res.cleanedAssetsJsonEntries} stale entries from assets.json.`,
          )
        }
        if (res.failedFiles && res.failedFiles.length > 0) {
          console.warn(`[htdr] Warning: failed to delete ${res.failedFiles.length} files:`)
          for (const f of res.failedFiles) {
            console.warn(`  - ${f}`)
          }
          process.exit(1)
        }
      }
      process.exit(0)
    } catch (err) {
      console.error(`[htdr] Prune failed:`, err instanceof Error ? err.message : err)
      process.exit(1)
    }
  }

  if (args.command === "inject") {
    if (!args.targetPath) {
      console.error("Error: Path to document directory or index.html is required.")
      console.error("Usage: htdr inject <path> [docId]")
      process.exit(1)
    }

    try {
      const res = await injectDocumentFile(args.targetPath, args.extraArg)
      console.log(`[htdr] Successfully injected annotation scripts into: ${res.filePath}`)
      console.log(`[htdr] Document ID: ${res.docId}`)
      process.exit(0)
    } catch (err) {
      console.error(`[htdr] Failed to inject annotation script:`, err)
      process.exit(1)
    }
  }

  if (args.command === "init") {
    const targetDir = args.targetPath ? expandTilde(args.targetPath) : args.archiveDir
    if (args.yes) {
      try {
        const res = await initializeLibrary(targetDir)
        console.log(`[htdr] Library initialized at: ${res.archiveDir}`)
        if (res.createdFiles.length > 0) {
          console.log(`[htdr] Created: ${res.createdFiles.join(", ")}`)
        }
      } catch (err) {
        console.error(`[htdr] Failed to initialize library:`, err)
        process.exit(1)
      }
      process.exit(0)
    }

    try {
      await startServer({
        host: args.host,
        archiveDir: targetDir,
        openInitOnStart: true,
      })
    } catch (err) {
      if (err instanceof HtdrAlreadyRunningError) {
        const initUrl = `${err.url}/init`
        console.log(`${err.message} — opening ${initUrl}`)
        await openUrlInSystem(initUrl)
        process.exit(0)
      }
      console.error(`[htdr] Failed to start server for init:`, err)
      process.exit(1)
    }
    return
  }

  if (args.command === "serve") {
    try {
      await startServer({
        host: args.host,
        archiveDir: args.archiveDir,
        openInitOnFirstRun: true,
      })
    } catch (err) {
      if (err instanceof HtdrAlreadyRunningError) {
        console.log(err.message)
        process.exit(0)
      }
      console.error(`[htdr] Failed to start server:`, err)
      process.exit(1)
    }
  } else {
    console.error(`Unknown command: ${args.command}`)
    printHelp()
    process.exit(1)
  }
}

if (import.meta.main) {
  await runCli()
}
