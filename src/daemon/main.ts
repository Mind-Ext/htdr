import { parseArgs } from "node:util"
import { DEFAULT_HOST, DEFAULT_PORT, getDefaultArchiveDir } from "./config.ts"
import { startServer } from "./server.ts"
import { injectDocumentFile } from "./ingest.ts"

export const VERSION = "0.1.0"

export function printHelp(): void {
  console.log(`htdr — HyperText Do Read (v${VERSION})
Local-First Deduplicated Web Document Archiver

USAGE:
  htdr [command] [options]

COMMANDS:
  serve [options]           Start local ingestion and reading daemon (default)
  inject <path> [docId]     Inject annotation scripts into a document directory or HTML file
  help                      Show this help message

OPTIONS:
  -p, --port <number>      Port to bind daemon to (default: ${DEFAULT_PORT})
  -H, --host <string>      Host address to bind (default: ${DEFAULT_HOST})
  -d, --archive-dir <path> Root archive directory (default: ~/htdr-library)
  -h, --help               Show help
  -v, --version            Show version
`)
}

export function parseCliArgs(rawArgs: string[]) {
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    strict: false,
    options: {
      port: { type: "string", short: "p", default: String(DEFAULT_PORT) },
      host: { type: "string", short: "H", default: DEFAULT_HOST },
      "archive-dir": { type: "string", short: "d", default: getDefaultArchiveDir() },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  })

  const command = positionals[0] ? String(positionals[0]) : "serve"
  const targetPath = positionals[1] ? String(positionals[1]) : undefined
  const extraArg = positionals[2] ? String(positionals[2]) : undefined

  const portStr = typeof values.port === "string" ? values.port : String(DEFAULT_PORT)
  const hostStr = typeof values.host === "string" ? values.host : DEFAULT_HOST
  const archiveDirStr =
    typeof values["archive-dir"] === "string" ? values["archive-dir"] : getDefaultArchiveDir()

  return {
    command,
    targetPath,
    extraArg,
    port: parseInt(portStr, 10) || DEFAULT_PORT,
    host: hostStr,
    archiveDir: archiveDirStr,
    help: Boolean(values.help),
    version: Boolean(values.version),
  }
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2))

  if (args.help || args.command === "help") {
    printHelp()
    process.exit(0)
  }

  if (args.version) {
    console.log(`htdr v${VERSION}`)
    process.exit(0)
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

  if (args.command === "serve") {
    await startServer({
      port: args.port,
      host: args.host,
      archiveDir: args.archiveDir,
    })
  } else {
    console.error(`Unknown command: ${args.command}`)
    printHelp()
    process.exit(1)
  }
}
