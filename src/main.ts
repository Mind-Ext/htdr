import { parseArgs } from "@std/cli/parse-args"
import { DEFAULT_HOST, DEFAULT_PORT, getDefaultArchiveDir } from "./config.ts"

export const VERSION = "0.1.0"

export function printHelp(): void {
  console.log(`htdr — HyperText Do Read (v${VERSION})
Local-First Deduplicated Web Paper Archiver

USAGE:
  htdr [command] [options]

COMMANDS:
  serve       Start local ingestion and reading daemon (default)
  list        List archived papers
  help        Show this help message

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

  return {
    command,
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

  console.log(`htdr v${VERSION} starting...`)
  console.log(`Archive directory: ${args.archiveDir}`)
  console.log(`Host: ${args.host}:${args.port}`)
}
