import { createServer as createHttpServer } from "node:http"
import type { AddressInfo } from "node:net"
import { resolve } from "node:path"
import { expect, test } from "vitest"
import {
  DEFAULT_PORT,
  discoverActiveDaemon,
  formatHostForUrl,
  type GMXmlHttpRequestOptions,
  isDaemonPort,
  PORT_SCAN_RANGE,
  probeDaemon,
} from "../../src/shared/ports.ts"

test("shared ports - formatHostForUrl normalizes bind and IPv6 addresses", () => {
  expect(formatHostForUrl("0.0.0.0")).toStrictEqual("127.0.0.1")
  expect(formatHostForUrl("::")).toStrictEqual("[::1]")
  expect(formatHostForUrl("::1")).toStrictEqual("[::1]")
  expect(formatHostForUrl("[::1]")).toStrictEqual("[::1]")
  expect(formatHostForUrl("127.0.0.1")).toStrictEqual("127.0.0.1")
  expect(formatHostForUrl("localhost")).toStrictEqual("localhost")
})

test("shared ports - isDaemonPort checks well-known scan range", () => {
  expect(isDaemonPort(DEFAULT_PORT)).toStrictEqual(true)
  expect(isDaemonPort(String(DEFAULT_PORT))).toStrictEqual(true)
  expect(isDaemonPort(DEFAULT_PORT + 5)).toStrictEqual(true)
  expect(isDaemonPort(DEFAULT_PORT + PORT_SCAN_RANGE - 1)).toStrictEqual(true)
  expect(isDaemonPort(DEFAULT_PORT + PORT_SCAN_RANGE)).toStrictEqual(false)
  expect(isDaemonPort(DEFAULT_PORT - 1)).toStrictEqual(false)
  expect(isDaemonPort(80)).toStrictEqual(false)
  expect(isDaemonPort("invalid")).toStrictEqual(false)
})

test("shared ports - probeDaemon detects htdr daemon and distinguishes generic services", async () => {
  const htdrServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({
          status: "ok",
          service: "htdr",
          version: "0.1.0",
          archiveDir: "/test/archive",
        }),
      )
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolveServer) =>
    htdrServer.listen(0, "127.0.0.1", () => resolveServer()),
  )
  const htdrPort = (htdrServer.address() as AddressInfo).port

  const genericServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "other-tool" }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolveServer) =>
    genericServer.listen(0, "127.0.0.1", () => resolveServer()),
  )
  const genericPort = (genericServer.address() as AddressInfo).port

  try {
    const htdrDiscovered = await probeDaemon("127.0.0.1", htdrPort)
    expect(htdrDiscovered).not.toBeNull()
    expect(htdrDiscovered?.port).toStrictEqual(htdrPort)
    expect(htdrDiscovered?.archiveDir).toStrictEqual("/test/archive")
    expect(htdrDiscovered?.version).toStrictEqual("0.1.0")

    const genericDiscovered = await probeDaemon("127.0.0.1", genericPort)
    expect(genericDiscovered).toBeNull()

    // Test with GM_xmlhttpRequest mock
    const gmXhrMock = (opts: GMXmlHttpRequestOptions) => {
      if (opts.url === `http://127.0.0.1:${htdrPort}/api/health`) {
        opts.onload?.({
          status: 200,
          response: JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/test/archive" }),
        })
      } else {
        opts.onload?.({ status: 404, response: "" })
      }
    }
    const gmDiscovered = await probeDaemon("127.0.0.1", htdrPort, { gmXhr: gmXhrMock })
    expect(gmDiscovered?.port).toStrictEqual(htdrPort)

    // Test GM error and timeout handlers
    const gmErrMock = (opts: GMXmlHttpRequestOptions) => {
      opts.onerror?.(new Error("Network error"))
    }
    expect(await probeDaemon("127.0.0.1", htdrPort, { gmXhr: gmErrMock })).toBeNull()

    const gmTimeoutMock = (opts: GMXmlHttpRequestOptions) => {
      opts.ontimeout?.()
    }
    expect(await probeDaemon("127.0.0.1", htdrPort, { gmXhr: gmTimeoutMock })).toBeNull()
  } finally {
    await Promise.all([
      new Promise<void>((resolveServer) => htdrServer.close(() => resolveServer())),
      new Promise<void>((resolveServer) => genericServer.close(() => resolveServer())),
    ])
  }
})

test("shared ports - discoverActiveDaemon discovers fallback port across scan range", async () => {
  const htdrServer = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/test/fallback-lib" }))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolveServer) =>
    htdrServer.listen(0, "127.0.0.1", () => resolveServer()),
  )
  const htdrPort = (htdrServer.address() as AddressInfo).port

  try {
    // When startPort is htdrPort - 2, scanRange 5 will check htdrPort
    const discovered = await discoverActiveDaemon({
      host: "127.0.0.1",
      startPort: htdrPort - 2,
      scanRange: 5,
    })
    expect(discovered).not.toBeNull()
    expect(discovered?.port).toStrictEqual(htdrPort)
    expect(discovered?.archiveDir).toStrictEqual("/test/fallback-lib")
  } finally {
    await new Promise<void>((resolveServer) => htdrServer.close(() => resolveServer()))
  }
})

test("shared ports - discoverActiveDaemon normalizes archiveDir and filters mismatched libraries", async () => {
  const serverLibA = createHttpServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({ status: "ok", service: "htdr", archiveDir: "/test/workspace/libA/" }),
      )
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolveServer) =>
    serverLibA.listen(0, "127.0.0.1", () => resolveServer()),
  )
  const portA = (serverLibA.address() as AddressInfo).port

  try {
    // 1. Matches with trailing slash normalized
    const matchSlash = await discoverActiveDaemon({
      host: "127.0.0.1",
      startPort: portA,
      scanRange: 1,
      archiveDir: "/test/workspace/libA",
    })
    expect(matchSlash?.port).toStrictEqual(portA)

    // 2. Matches via custom matchArchiveDir (e.g. resolve)
    const matchCustom = await discoverActiveDaemon({
      host: "127.0.0.1",
      startPort: portA,
      scanRange: 1,
      archiveDir: "/test/workspace/libA",
      matchArchiveDir: (cand, tgt) => (cand && tgt ? resolve(cand) === resolve(tgt) : cand === tgt),
    })
    expect(matchCustom?.port).toStrictEqual(portA)

    // 3. Rejects when archiveDir doesn't match
    const mismatch = await discoverActiveDaemon({
      host: "127.0.0.1",
      startPort: portA,
      scanRange: 1,
      archiveDir: "/test/workspace/other-lib",
    })
    expect(mismatch).toBeNull()
  } finally {
    await new Promise<void>((resolveServer) => serverLibA.close(() => resolveServer()))
  }
})

test("shared ports - discoverActiveDaemon preserves lowest matching port preference", async () => {
  const makeServer = (archive: string) => {
    const s = createHttpServer((req, res) => {
      if (req.url === "/api/health") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: archive }))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    return s
  }

  const server1 = makeServer("/test/lib")
  const server2 = makeServer("/test/lib")

  await new Promise<void>((resolveServer) => server1.listen(0, "127.0.0.1", () => resolveServer()))
  await new Promise<void>((resolveServer) => server2.listen(0, "127.0.0.1", () => resolveServer()))

  const port1 = (server1.address() as AddressInfo).port
  const port2 = (server2.address() as AddressInfo).port
  const minPort = Math.min(port1, port2)
  const maxPort = Math.max(port1, port2)

  try {
    const discovered = await discoverActiveDaemon({
      host: "127.0.0.1",
      startPort: minPort,
      scanRange: maxPort - minPort + 1,
      archiveDir: "/test/lib",
    })
    expect(discovered?.port).toStrictEqual(minPort)
  } finally {
    await Promise.all([
      new Promise<void>((resolveServer) => server1.close(() => resolveServer())),
      new Promise<void>((resolveServer) => server2.close(() => resolveServer())),
    ])
  }
})
