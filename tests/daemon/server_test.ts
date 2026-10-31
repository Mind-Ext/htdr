import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { createApp } from "../../src/daemon/server.ts"

test("server - health check endpoint and CORS headers", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const app = createApp({ archiveDir: tmpDir })
    const res = await app.request("http://localhost/api/health")
    expect(res.status).toStrictEqual(200)
    expect(res.headers.get("access-control-allow-origin")).toStrictEqual("*")
    const data = (await res.json()) as { status: string }
    expect(data.status).toStrictEqual("ok")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("server - dynamic HTML injection and file preservation on disk", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const documentDir = join(tmpDir, "documents", "doc_xyz")
    await mkdir(documentDir, { recursive: true })
    const diskContent =
      "<!DOCTYPE html><html><head><title>Test</title></head><body><h1>Document XYZ</h1></body></html>"
    await writeFile(join(documentDir, "index.html"), diskContent, "utf8")

    // Also write a CSS file with query params in its disk filename
    await writeFile(join(documentDir, "style.css?v=123.css"), "body { background: #fff; }", "utf8")

    const app = createApp({ archiveDir: tmpDir })

    // 1. Redirect /read/doc_xyz to /read/doc_xyz/
    const redirectRes = await app.request("http://localhost/read/doc_xyz")
    expect(redirectRes.status).toStrictEqual(301)
    expect(redirectRes.headers.get("location")).toStrictEqual("/read/doc_xyz/")

    // 2. Serving /read/doc_xyz/ returns dynamically injected HTML
    const docRes = await app.request("http://localhost/read/doc_xyz/")
    expect(docRes.status).toStrictEqual(200)
    const servedHtml = await docRes.text()
    expect(servedHtml).toContain('<meta name="htdr-doc-id" content="doc_xyz"')
    expect(servedHtml).toContain("/static/htdr-reader.js")

    // 3. Verify file on disk is completely untouched!
    const fileOnDiskAfter = await readFile(join(documentDir, "index.html"), "utf8")
    expect(fileOnDiskAfter).toStrictEqual(diskContent)

    // 4. Test query-string-suffixed asset resolution
    const cssRes = await app.request("http://localhost/read/doc_xyz/style.css?v=123.css")
    expect(cssRes.status).toStrictEqual(200)
    expect(await cssRes.text()).toStrictEqual("body { background: #fff; }")
    expect(cssRes.headers.get("content-type")).toStrictEqual("text/css; charset=utf-8")

    // 5. Test static reader client serving
    const clientRes = await app.request("http://localhost/static/htdr-reader.js")
    expect(clientRes.status).toStrictEqual(200)
    expect(await clientRes.text()).toContain("htdr reader bundle")

    // 6. Test library open folder endpoint
    const openRes = await app.request("http://localhost/api/library/doc_xyz/open", {
      method: "POST",
    })
    expect(openRes.status).toStrictEqual(200)
    const openData = (await openRes.json()) as { ok: boolean; path: string }
    expect(openData.ok).toStrictEqual(true)
    expect(openData.path).toStrictEqual(documentDir)

    const notFoundOpenRes = await app.request("http://localhost/api/library/non_existent/open", {
      method: "POST",
    })
    expect(notFoundOpenRes.status).toStrictEqual(404)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test("server - library open folder endpoint supports custom openFolder handler", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    const documentDir = join(tmpDir, "documents", "doc_custom")
    await mkdir(documentDir, { recursive: true })
    const openedDirs: string[] = []
    const app = createApp({
      archiveDir: tmpDir,
      openFolder: async (dir) => {
        openedDirs.push(dir)
        return true
      },
    })

    const res = await app.request("http://localhost/api/library/doc_custom/open", {
      method: "POST",
    })
    expect(res.status).toStrictEqual(200)
    expect(openedDirs).toStrictEqual([documentDir])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
