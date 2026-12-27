import { join } from "node:path"
import { expect, test } from "vitest"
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

test("config - default constants and path resolution", () => {
  expect(DEFAULT_PORT).toStrictEqual(23742)
  expect(DEFAULT_HOST).toStrictEqual("127.0.0.1")
  expect(DOCUMENTS_DIR_NAME).toStrictEqual("documents")
  expect(SHARED_ASSETS_DIR_NAME).toStrictEqual("shared_assets")
  expect(HTDR_DATA_JS_FILE).toStrictEqual("htdr-data.js")
  expect(INDEX_HTML_FILE).toStrictEqual("index.html")

  const archiveDir = "/test/library"
  expect(getSharedAssetsDir(archiveDir)).toStrictEqual(join(archiveDir, "shared_assets"))
  expect(getDocumentsDir(archiveDir)).toStrictEqual(join(archiveDir, "documents"))
  expect(getDocumentDir(archiveDir, "arxiv_1234")).toStrictEqual(
    join(archiveDir, "documents", "arxiv_1234"),
  )
  expect(getAssetsJsonPath(archiveDir)).toStrictEqual(
    join(archiveDir, "shared_assets", "assets.json"),
  )
})

test("config - MIME type mappings", () => {
  expect(MIME_EXTENSION_MAP["text/css"]).toStrictEqual(".css")
  expect(MIME_EXTENSION_MAP["font/woff2"]).toStrictEqual(".woff2")
  expect(MIME_EXTENSION_MAP["application/javascript"]).toStrictEqual(".js")
})

test("config - getDefaultArchiveDir respects env var", () => {
  const original = process.env.HTDR_ARCHIVE_DIR
  const originalLib = process.env.HTDR_LIBRARY_DIR
  try {
    process.env.HTDR_ARCHIVE_DIR = "/custom/archive"
    expect(getDefaultArchiveDir()).toStrictEqual("/custom/archive")
    // HTDR_LIBRARY_DIR takes precedence
    process.env.HTDR_LIBRARY_DIR = "/custom/library"
    expect(getDefaultArchiveDir()).toStrictEqual("/custom/library")
  } finally {
    if (original !== undefined) {
      process.env.HTDR_ARCHIVE_DIR = original
    } else {
      delete process.env.HTDR_ARCHIVE_DIR
    }
    if (originalLib !== undefined) {
      process.env.HTDR_LIBRARY_DIR = originalLib
    } else {
      delete process.env.HTDR_LIBRARY_DIR
    }
  }
})

test("cli - args parser defaults and flags", () => {
  const defaultArgs = parseCliArgs([])
  expect(defaultArgs.command).toStrictEqual("serve")
  expect(defaultArgs.host).toStrictEqual("127.0.0.1")
  expect(defaultArgs.help).toStrictEqual(false)

  const customArgs = parseCliArgs(["serve", "-H", "0.0.0.0", "-d", "/tmp/test-archive"])
  expect(customArgs.command).toStrictEqual("serve")
  expect(customArgs.host).toStrictEqual("0.0.0.0")
  expect(customArgs.archiveDir).toStrictEqual("/tmp/test-archive")
  expect(customArgs.libraryDir).toStrictEqual("/tmp/test-archive")

  const libArgs = parseCliArgs(["serve", "--library-dir", "/tmp/test-lib"])
  expect(libArgs.command).toStrictEqual("serve")
  expect(libArgs.archiveDir).toStrictEqual("/tmp/test-lib")
  expect(libArgs.libraryDir).toStrictEqual("/tmp/test-lib")

  const helpArgs = parseCliArgs(["--help"])
  expect(helpArgs.help).toStrictEqual(true)

  const versionArgs = parseCliArgs(["-v"])
  expect(versionArgs.version).toStrictEqual(true)
  expect(VERSION).toStrictEqual("0.1.0")
})
