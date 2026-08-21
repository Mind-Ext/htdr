import { assertEquals } from "@std/assert"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  getAssetsJsonPath,
  getDefaultArchiveDir,
  getPaperDir,
  getPapersDir,
  getPapersJsonPath,
  getSharedAssetsDir,
  MIME_EXTENSION_MAP,
} from "../src/config.ts"
import { parseCliArgs, VERSION } from "../src/main.ts"

Deno.test("config - default constants and path resolution", () => {
  assertEquals(DEFAULT_PORT, 23742)
  assertEquals(DEFAULT_HOST, "127.0.0.1")

  const archiveDir = "/test/archive"
  assertEquals(getSharedAssetsDir(archiveDir), "/test/archive/.shared_assets")
  assertEquals(getPapersDir(archiveDir), "/test/archive/papers")
  assertEquals(getPaperDir(archiveDir, "arxiv_1234"), "/test/archive/papers/arxiv_1234")
  assertEquals(getAssetsJsonPath(archiveDir), "/test/archive/assets.json")
  assertEquals(getPapersJsonPath(archiveDir), "/test/archive/papers.json")
})

Deno.test("config - MIME type mappings", () => {
  assertEquals(MIME_EXTENSION_MAP["text/css"], ".css")
  assertEquals(MIME_EXTENSION_MAP["font/woff2"], ".woff2")
  assertEquals(MIME_EXTENSION_MAP["application/javascript"], ".js")
})

Deno.test("config - getDefaultArchiveDir respects env var", () => {
  const original = Deno.env.get("HTDR_ARCHIVE_DIR")
  try {
    Deno.env.set("HTDR_ARCHIVE_DIR", "/custom/archive")
    assertEquals(getDefaultArchiveDir(), "/custom/archive")
  } finally {
    if (original !== undefined) {
      Deno.env.set("HTDR_ARCHIVE_DIR", original)
    } else {
      Deno.env.delete("HTDR_ARCHIVE_DIR")
    }
  }
})

Deno.test("cli - args parser defaults and flags", () => {
  const defaultArgs = parseCliArgs([])
  assertEquals(defaultArgs.command, "serve")
  assertEquals(defaultArgs.port, 23742)
  assertEquals(defaultArgs.host, "127.0.0.1")
  assertEquals(defaultArgs.help, false)

  const customArgs = parseCliArgs([
    "serve",
    "-p",
    "9000",
    "-H",
    "0.0.0.0",
    "-d",
    "/tmp/test-archive",
  ])
  assertEquals(customArgs.command, "serve")
  assertEquals(customArgs.port, 9000)
  assertEquals(customArgs.host, "0.0.0.0")
  assertEquals(customArgs.archiveDir, "/tmp/test-archive")

  const helpArgs = parseCliArgs(["--help"])
  assertEquals(helpArgs.help, true)

  const versionArgs = parseCliArgs(["-v"])
  assertEquals(versionArgs.version, true)
  assertEquals(VERSION, "0.1.0")
})
