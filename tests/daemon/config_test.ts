import { assertEquals } from "@std/assert"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  DOCUMENTS_DIR_NAME,
  getAssetsJsonPath,
  getDefaultArchiveDir,
  getDocumentDir,
  getDocumentsDir,
  getSharedAssetsDir,
  HTDR_DATA_JS_FILE,
  INDEX_HTML_FILE,
  MIME_EXTENSION_MAP,
  SHARED_ASSETS_DIR_NAME,
} from "../../src/daemon/config.ts"
import { parseCliArgs, VERSION } from "../../src/daemon/main.ts"

Deno.test("config - default constants and path resolution", () => {
  assertEquals(DEFAULT_PORT, 23742)
  assertEquals(DEFAULT_HOST, "127.0.0.1")
  assertEquals(DOCUMENTS_DIR_NAME, "documents")
  assertEquals(SHARED_ASSETS_DIR_NAME, ".shared_assets")
  assertEquals(HTDR_DATA_JS_FILE, "htdr-data.js")
  assertEquals(INDEX_HTML_FILE, "index.html")

  const archiveDir = "/test/library"
  assertEquals(getSharedAssetsDir(archiveDir), "/test/library/.shared_assets")
  assertEquals(getDocumentsDir(archiveDir), "/test/library/documents")
  assertEquals(getDocumentDir(archiveDir, "arxiv_1234"), "/test/library/documents/arxiv_1234")
  assertEquals(getAssetsJsonPath(archiveDir), "/test/library/assets.json")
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
