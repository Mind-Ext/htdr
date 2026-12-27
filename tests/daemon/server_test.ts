import { initializeLibrary } from "../../src/daemon/init.ts"
import { saveSettings } from "../../src/daemon/settings.ts"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer as createHttpServer } from "node:http"
import { createServer as createNetServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import {
  createApp,
  findAvailablePort,
  formatHostForUrl,
  HtdrAlreadyRunningError,
  isHtdrRunning,
  probeHtdrInstance,
  startServer,
} from "../../src/daemon/server.ts"
import { runCli } from "../../src/daemon/main.ts"

test("server - health check endpoint and CORS headers", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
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

    // Also write a CSS file with query params in its disk filename (POSIX-only; '?' is illegal on Windows)
    if (process.platform !== "win32") {
      await writeFile(
        join(documentDir, "style.css?v=123.css"),
        "body { background: #fff; }",
        "utf8",
      )
    }

    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    await saveSettings(tmpDir, {
      styleOverrideMode: "never",
      pruneRules: [
        {
          name: "Example layout",
          host: "example.org",
          selectors: [],
          enabled: false,
          styleCss: 'article::after { content: "<tag>"; }',
        },
      ],
    })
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
    expect(servedHtml).toContain('<meta name="htdr-layout-settings"')
    expect(servedHtml).toContain("&quot;styleOverrideMode&quot;:&quot;never&quot;")
    expect(servedHtml).toContain("&lt;tag&gt;")

    // 3. Verify file on disk is completely untouched!
    const fileOnDiskAfter = await readFile(join(documentDir, "index.html"), "utf8")
    expect(fileOnDiskAfter).toStrictEqual(diskContent)

    // 4. Test query-string-suffixed asset resolution (POSIX-only)
    if (process.platform !== "win32") {
      const cssRes = await app.request("http://localhost/read/doc_xyz/style.css?v=123.css")
      expect(cssRes.status).toStrictEqual(200)
      expect(await cssRes.text()).toStrictEqual("body { background: #fff; }")
      expect(cssRes.headers.get("content-type")).toStrictEqual("text/css; charset=utf-8")
    }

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
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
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

test("server - formatHostForUrl normalizes bind addresses for URL probing", () => {
  expect(formatHostForUrl("0.0.0.0")).toStrictEqual("127.0.0.1")
  expect(formatHostForUrl("::")).toStrictEqual("[::1]")
  expect(formatHostForUrl("::1")).toStrictEqual("[::1]")
  expect(formatHostForUrl("[::1]")).toStrictEqual("[::1]")
  expect(formatHostForUrl("127.0.0.1")).toStrictEqual("127.0.0.1")
  expect(formatHostForUrl("localhost")).toStrictEqual("localhost")
})

test("server - isHtdrRunning detects active htdr instances and ignores other servers", async () => {
  // 1. Fake htdr server returning { status: "ok", service: "htdr", archiveDir: "/tmp" }
  const htdrServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/tmp" }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => htdrServer.listen(0, "127.0.0.1", () => resolve()))
  const htdrPort = (htdrServer.address() as AddressInfo).port

  // 2. Generic dev server returning status ok without service htdr or archiveDir
  const genericOkServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok" }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => genericOkServer.listen(0, "127.0.0.1", () => resolve()))
  const genericPort = (genericOkServer.address() as AddressInfo).port

  // 3. Non-htdr HTTP server returning 404
  const otherHttpServer = createHttpServer((_req, res) => {
    res.writeHead(404, { "Content-Type": "text/plain" })
    res.end("Not Found")
  })
  await new Promise<void>((resolve) => otherHttpServer.listen(0, "127.0.0.1", () => resolve()))
  const otherPort = (otherHttpServer.address() as AddressInfo).port

  // 4. Raw TCP server that drops connection
  const rawTcpServer = createNetServer((socket) => {
    socket.destroy()
  })
  await new Promise<void>((resolve) => rawTcpServer.listen(0, "127.0.0.1", () => resolve()))
  const tcpPort = (rawTcpServer.address() as AddressInfo).port

  try {
    expect(await isHtdrRunning("127.0.0.1", htdrPort)).toStrictEqual(true)
    const info = await probeHtdrInstance("127.0.0.1", htdrPort)
    expect(info?.archiveDir).toStrictEqual("/tmp")
    expect(info?.url).toStrictEqual(`http://127.0.0.1:${htdrPort}`)

    // Generic status: "ok" server without htdr markers is NOT detected as htdr
    expect(await isHtdrRunning("127.0.0.1", genericPort)).toStrictEqual(false)
    expect(await isHtdrRunning("127.0.0.1", otherPort)).toStrictEqual(false)
    expect(await isHtdrRunning("127.0.0.1", tcpPort)).toStrictEqual(false)
  } finally {
    await Promise.all([
      new Promise<void>((resolve) => htdrServer.close(() => resolve())),
      new Promise<void>((resolve) => genericOkServer.close(() => resolve())),
      new Promise<void>((resolve) => otherHttpServer.close(() => resolve())),
      new Promise<void>((resolve) => rawTcpServer.close(() => resolve())),
    ])
  }
})

test("server - findAvailablePort throws HtdrAlreadyRunningError for same library and shifts for different library or non-htdr", async () => {
  // Fake htdr server for library A
  const htdrServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/tmp/library-a" }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => htdrServer.listen(0, "127.0.0.1", () => resolve()))
  const htdrPort = (htdrServer.address() as AddressInfo).port

  // Non-htdr server
  const otherServer = createHttpServer((_req, res) => {
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => otherServer.listen(0, "127.0.0.1", () => resolve()))
  const otherPort = (otherServer.address() as AddressInfo).port

  try {
    // 1. Port occupied by htdr serving same library -> throws HtdrAlreadyRunningError
    let thrownError: unknown
    try {
      await findAvailablePort(htdrPort, "127.0.0.1", { archiveDir: "/tmp/library-a" })
    } catch (err) {
      thrownError = err
    }
    expect(thrownError).toBeInstanceOf(HtdrAlreadyRunningError)
    expect((thrownError as HtdrAlreadyRunningError).url).toStrictEqual(
      `http://127.0.0.1:${htdrPort}`,
    )
    expect((thrownError as HtdrAlreadyRunningError).archiveDir).toStrictEqual("/tmp/library-a")

    // 2. Port occupied by htdr serving different library -> shifts to next available port!
    const shiftedDifferentLibPort = await findAvailablePort(htdrPort, "127.0.0.1", {
      archiveDir: "/tmp/library-b",
    })
    expect(shiftedDifferentLibPort).not.toStrictEqual(htdrPort)

    // 3. Port occupied by htdr but checkExistingHtdr=false -> shifts to another port
    const shiftedHtdrPort = await findAvailablePort(htdrPort, "127.0.0.1", {
      checkExistingHtdr: false,
    })
    expect(shiftedHtdrPort).not.toStrictEqual(htdrPort)

    // 4. Port occupied by another program -> shifts to available port without throwing
    const shiftedPort = await findAvailablePort(otherPort, "127.0.0.1")
    expect(shiftedPort).not.toStrictEqual(otherPort)
  } finally {
    await Promise.all([
      new Promise<void>((resolve) => htdrServer.close(() => resolve())),
      new Promise<void>((resolve) => otherServer.close(() => resolve())),
    ])
  }
})

test("server - findAvailablePort discovers existing instance in fallback range even when startPort is free", async () => {
  // Free start port probe
  const freeProbe = createNetServer()
  await new Promise<void>((resolve) => freeProbe.listen(0, "127.0.0.1", () => resolve()))
  const freePort = (freeProbe.address() as AddressInfo).port
  await new Promise<void>((resolve) => freeProbe.close(() => resolve()))

  // Run htdr server at freePort + 1
  const fallbackServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/tmp/common-lib" }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  try {
    await new Promise<void>((resolve, reject) => {
      fallbackServer.once("error", reject)
      fallbackServer.listen(freePort + 1, "127.0.0.1", () => resolve())
    })
  } catch {
    // Port + 1 might be occupied in concurrent test run; skip if cannot bind
    return
  }

  try {
    // Probing from freePort should detect fallbackServer on freePort + 1 and reject
    await expect(
      findAvailablePort(freePort, "127.0.0.1", {
        maxAttempts: 5,
        archiveDir: "/tmp/common-lib",
      }),
    ).rejects.toBeInstanceOf(HtdrAlreadyRunningError)
  } finally {
    await new Promise<void>((resolve) => fallbackServer.close(() => resolve()))
  }
})

test("server - startServer rejects when target port is occupied by htdr", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-lib-"))
  const htdrServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: tmpDir }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => htdrServer.listen(0, "127.0.0.1", () => resolve()))
  const htdrPort = (htdrServer.address() as AddressInfo).port

  let startedServer: { server: { close: () => void } } | null = null
  try {
    await expect(
      startServer({
        port: htdrPort,
        host: "127.0.0.1",
        archiveDir: tmpDir,
      }).then((res) => {
        startedServer = res
        return res
      }),
    ).rejects.toThrow(`htdr is already running on http://127.0.0.1:${htdrPort}`)
  } finally {
    if (startedServer) {
      ;(startedServer as { server: { close: () => void } }).server.close()
    }
    await rm(tmpDir, { recursive: true, force: true })
    await new Promise<void>((resolve) => htdrServer.close(() => resolve()))
  }
})

test("server - runCli exits with 0 and prints notice when htdr is already running", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-cli-"))
  const htdrServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: tmpDir }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })

  // Bind to an isolated ephemeral port using test seam
  await new Promise<void>((resolve) => htdrServer.listen(0, "127.0.0.1", () => resolve()))
  const boundPort = (htdrServer.address() as AddressInfo).port
  process.env.HTDR_PORT_BASE = String(boundPort)

  const loggedMessages: string[] = []
  const logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    loggedMessages.push(args.map(String).join(" "))
  })
  let exitCode: number | undefined
  const exitSpy = vi.spyOn(process, "exit").mockImplementation((code?: string | number | null) => {
    exitCode = typeof code === "number" ? code : 0
    throw new Error(`EXIT_${exitCode}`)
  })

  try {
    // Pass -d tmpDir to ensure we never touch the developer's default library directory
    await expect(runCli(["serve", "-H", "127.0.0.1", "-d", tmpDir])).rejects.toThrow("EXIT_0")
    expect(exitCode).toStrictEqual(0)
    expect(loggedMessages).toContain(`htdr is already running on http://127.0.0.1:${boundPort}`)
  } finally {
    delete process.env.HTDR_PORT_BASE
    logSpy.mockRestore()
    exitSpy.mockRestore()
    await rm(tmpDir, { recursive: true, force: true })
    await new Promise<void>((resolve) => htdrServer.close(() => resolve()))
  }
})

test("server - serves titles and Open Color step-7 SVG favicons for /, /init, and /favicon.svg", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "htdr-"))
  try {
    await initializeLibrary(tmpDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir: tmpDir })

    // 1. Library root (/) uses 'htdr: library' and oc-grape-7 (#ae3ec9)
    const rootRes = await app.request("http://localhost/")
    expect(rootRes.status).toStrictEqual(200)
    const rootHtml = await rootRes.text()
    expect(rootHtml).toContain("<title>htdr: library</title>")
    expect(rootHtml).toContain(encodeURIComponent("#ae3ec9"))

    // 2. Init page (/init) uses 'htdr: init' and oc-lime-7 (#74b816)
    const initRes = await app.request("http://localhost/init")
    expect(initRes.status).toStrictEqual(200)
    const initHtml = await initRes.text()
    expect(initHtml).toContain("<title>htdr: init</title>")
    expect(initHtml).toContain(encodeURIComponent("#74b816"))

    // 3. /favicon.svg supports library (default), settings (#f59f00), and init (#74b816)
    const favDefault = await app.request("http://localhost/favicon.svg")
    expect(favDefault.status).toStrictEqual(200)
    expect(favDefault.headers.get("content-type")).toContain("image/svg+xml")
    expect(await favDefault.text()).toContain("#ae3ec9")

    const favSettings = await app.request("http://localhost/favicon.svg?page=settings")
    expect(favSettings.status).toStrictEqual(200)
    expect(await favSettings.text()).toContain("#f59f00")

    const favInit = await app.request("http://localhost/favicon.svg?page=init")
    expect(favInit.status).toStrictEqual(200)
    expect(await favInit.text()).toContain("#74b816")
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
