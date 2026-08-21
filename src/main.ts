import { parseArgs } from "@std/cli/parse-args"
import { DEFAULT_HOST, DEFAULT_PORT, getDefaultArchiveDir } from "./config.ts"
import { startServer } from "./server.ts"
import { injectPaperFile } from "./core/annotator.ts"

export const VERSION = "0.1.0"

export function printHelp(): void {
  console.log(`htdr — HyperText Do Read (v${VERSION})
Local-First Deduplicated Web Paper Archiver

USAGE:
  htdr [command] [options]

COMMANDS:
  serve [options]           Start local ingestion and reading daemon (default)
  inject <path> [paperId]   Inject annotation scripts into a paper directory or HTML file
  list                      List archived papers
  help                      Show this help message

OPTIONS:
  -p, --port <number>      Port to bind daemon to (default: ${DEFAULT_PORT})
  -H, --host <string>      Host address to bind (default: ${DEFAULT_HOST})
  -d, --archive-dir <path> Root archive directory (default: ~/archive)
  -h, --help               Show help
  -v, --version            Show version
`)
}

export function parseCliArgs(rawArgs: string[]) {
  const flags = parseArgs(rawArgs, {
    string: ["port", "host", "archive-dir"],
    boolean: ["help", "version"],
    alias: {
      p: "port",
      H: "host",
      d: "archive-dir",
      h: "help",
      v: "version",
    },
    default: {
      host: DEFAULT_HOST,
      port: String(DEFAULT_PORT),
      "archive-dir": getDefaultArchiveDir(),
    },
  })

  const command = flags._[0] ? String(flags._[0]) : "serve"
  const targetPath = flags._[1] ? String(flags._[1]) : undefined
  const extraArg = flags._[2] ? String(flags._[2]) : undefined

  return {
    command,
    targetPath,
    extraArg,
    port: parseInt(flags.port, 10) || DEFAULT_PORT,
    host: flags.host,
    archiveDir: flags["archive-dir"],
    help: flags.help,
    version: flags.version,
  }
}

if (import.meta.main) {
  const args = parseCliArgs(Deno.args)

  if (args.help || args.command === "help") {
    printHelp()
    Deno.exit(0)
  }

  if (args.version) {
    console.log(`htdr v${VERSION}`)
    Deno.exit(0)
  }

  if (args.command === "inject") {
    if (!args.targetPath) {
      console.error("Error: Path to paper directory or index.html is required.")
      console.error("Usage: htdr inject <path> [paperId]")
      Deno.exit(1)
    }

    try {
      const res = await injectPaperFile(args.targetPath, args.extraArg)
      console.log(`[htdr] Successfully injected annotation scripts into: ${res.filePath}`)
      console.log(`[htdr] Paper ID: ${res.paperId}`)
      Deno.exit(0)
    } catch (err) {
      console.error(`[htdr] Failed to inject annotation script:`, err)
      Deno.exit(1)
    }
  }

  if (args.command === "serve") {
    startServer({
      port: args.port,
      host: args.host,
      archiveDir: args.archiveDir,
    })
  } else {
    console.error(`Unknown command: ${args.command}`)
    printHelp()
    Deno.exit(1)
  }
}
