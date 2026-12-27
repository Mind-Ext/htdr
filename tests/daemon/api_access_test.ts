import { Hono, type Context } from "hono"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { apiAccessPolicy, hostAccessPolicy } from "../../src/daemon/api_access.ts"
import { createApp } from "../../src/daemon/server.ts"
import { initializeLibrary } from "../../src/daemon/init.ts"

const origin = "http://127.0.0.1:23742"
const foreign = "https://publisher.example"

test("API access defaults to same origin, including future endpoints and requests without preflight", async () => {
  const app = new Hono()
  const action = vi.fn((c: Context) => c.json({ ok: true }))
  app.use("/api/*", apiAccessPolicy())
  app.all("/api/future", action)
  const blockedHeaders: Record<string, string>[] = [
    { Origin: foreign },
    { Origin: "http://127.0.0.1:1234" },
    { Origin: "http://localhost:23742" },
    { Origin: "null" },
    { Origin: "invalid" },
    { Origin: foreign, "Sec-Fetch-Site": "none" },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
  ]
  for (const headers of blockedHeaders) {
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      const response = await app.request(`${origin}/api/future`, {
        method,
        headers,
        body: method === "GET" ? undefined : "side effect",
      })
      expect(response.status).toBe(403)
      expect(response.headers.get("access-control-allow-origin")).toBeNull()
    }
  }
  expect(action).not.toHaveBeenCalled()
  expect((await app.request(`${origin}/api/future`)).status).toBe(200)
  const sameOrigin = await app.request(`${origin}/api/future`, {
    method: "POST",
    headers: { Origin: origin, "Sec-Fetch-Site": "same-origin" },
  })
  expect(sameOrigin.status).toBe(200)
  expect(sameOrigin.headers.get("access-control-allow-origin")).toBeNull()
})

test("connector CORS exceptions are restricted by path and method, including preflights", async () => {
  const app = new Hono()
  app.use("/api/*", apiAccessPolicy())
  app.all("/api/*", (c) => c.json({ ok: true }))
  for (const [path, method] of [
    ["/api/health", "GET"],
    ["/api/settings", "GET"],
    ["/api/preflight", "POST"],
    ["/api/ingest", "POST"],
  ]) {
    const headers = { Origin: foreign, "Sec-Fetch-Site": "cross-site" }
    const response = await app.request(`${origin}${path}`, { method, headers })
    expect(response.status).toBe(200)
    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    const preflight = await app.request(`${origin}${path}`, {
      method: "OPTIONS",
      headers: {
        ...headers,
        "Access-Control-Request-Method": method,
        "Access-Control-Request-Headers": "Content-Type, X-Htdr-Connector-Version",
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*")
    expect(preflight.headers.get("access-control-allow-methods")?.split(",")).toContain(method)
    expect(preflight.headers.get("access-control-allow-headers")).toContain(
      "X-Htdr-Connector-Version",
    )
  }
  for (const [path, method] of [
    ["/api/settings", "PUT"],
    ["/api/settings/events", "GET"],
    ["/api/health", "POST"],
    ["/api/preflight", "GET"],
    ["/api/ingest/other", "POST"],
  ]) {
    expect(
      (await app.request(`${origin}${path}`, { method, headers: { Origin: foreign } })).status,
    ).toBe(403)
    expect(
      (
        await app.request(`${origin}${path}`, {
          method: "OPTIONS",
          headers: { Origin: foreign, "Access-Control-Request-Method": method },
        })
      ).status,
    ).toBe(403)
  }
})

test("server enforces one policy for library, annotations, settings, setup, and maintenance", async () => {
  const archiveDir = await mkdtemp(join(tmpdir(), "htdr-cors-"))
  const openFolder = vi.fn(async () => true)
  try {
    await initializeLibrary(archiveDir, { seedSample: false, saveGlobalPointer: false })
    const app = createApp({ archiveDir, openFolder })
    const lookup = new URL("/api/documents/lookup", origin)
    expect((await app.request(lookup.href)).status).toBe(400)
    lookup.searchParams.set("url", "https://publisher.example/%")
    expect((await app.request(lookup.href)).status).toBe(400)
    lookup.searchParams.set("url", "https://publisher.example/paper?id=1%23two")
    const documentDir = join(archiveDir, "documents", "publisher.example_paper_id=1#two")
    await mkdir(documentDir)
    expect(await (await app.request(lookup.href)).json()).toEqual({ readerPath: null })
    await writeFile(join(documentDir, "index.html"), "<p>Archived paper</p>")
    const found = (await (await app.request(lookup.href)).json()) as { readerPath: string }
    expect(found.readerPath).toBe("/read/publisher.example_paper_id%3D1%23two/")
    expect(await (await app.request(origin + found.readerPath)).text()).toContain("Archived paper")

    for (const [path, method] of [
      ["/api/library", "GET"],
      ["/api/library/rescan", "POST"],
      ["/api/library/open", "POST"],
      ["/api/documents/lookup?url=https://publisher.example/paper", "GET"],
      ["/api/annotations/paper", "GET"],
      ["/api/annotations/paper", "PUT"],
      ["/api/annotations/paper", "DELETE"],
      ["/api/settings/events", "GET"],
      ["/api/settings/open", "POST"],
      ["/api/settings/test-regex", "POST"],
      ["/api/init/status", "GET"],
      ["/api/init/open-folder", "POST"],
      ["/api/prune", "GET"],
      ["/api/prune", "POST"],
    ]) {
      const response = await app.request(`${origin}${path}`, {
        method,
        headers: { Origin: foreign },
      })
      expect(response.status, `${method} ${path}`).toBe(403)
      expect(response.headers.get("access-control-allow-origin")).toBeNull()
    }
    expect(openFolder).not.toHaveBeenCalled()
    const settings = await app.request(`${origin}/api/settings`, { headers: { Origin: foreign } })
    expect(settings.status).toBe(200)
    expect(settings.headers.get("access-control-allow-origin")).toBe("*")
    expect(await settings.json()).not.toHaveProperty("path")
    const health = await app.request(`${origin}/api/health`, { headers: { Origin: foreign } })
    expect(await health.json()).not.toHaveProperty("archiveDir")
    expect(health.headers.get("vary")).toContain("Origin")
    expect(health.headers.get("vary")).toContain("Sec-Fetch-Site")
    expect(await (await app.request(`${origin}/api/health`)).json()).toHaveProperty(
      "archiveDir",
      archiveDir,
    )
    expect(
      (await app.request(`${origin}/api/health`, { method: "HEAD", headers: { Origin: foreign } }))
        .status,
    ).toBe(200)
    for (const path of ["/", "/read/paper/", "/api/library", "/api/ingest"]) {
      expect(
        (
          await app.request(`http://evil.example:23742${path}`, {
            headers: { Origin: "http://evil.example:23742", "Sec-Fetch-Site": "same-origin" },
          })
        ).status,
      ).toBe(403)
    }
    const preflight = await app.request(`${origin}/api/preflight`, {
      method: "POST",
      headers: { Origin: foreign, "Content-Type": "application/json" },
      body: '{"manifest":[]}',
    })
    expect(preflight.status).toBe(200)
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*")
  } finally {
    await rm(archiveDir, { recursive: true, force: true })
  }
})

test("Host validation accepts loopback aliases and an explicit configured host, without trusting matching evil origins", async () => {
  const app = new Hono()
  app.use("*", hostAccessPolicy("192.168.1.10"))
  app.get("/", (c) => c.text("ok"))
  for (const host of ["localhost:23742", "127.0.0.1:23742", "[::1]:23742", "192.168.1.10:23742"]) {
    expect((await app.request(`http://${host}/`, { headers: { Host: host } })).status).toBe(200)
  }
  for (const host of [
    "evil.example:23742",
    "localhost.evil.example:23742",
    "evil@localhost:23742",
    "localhost:23742/path",
    "localhost:23742?evil",
    "localhost:23742#evil",
  ]) {
    expect((await app.request(`${origin}/`, { headers: { Host: host } })).status).toBe(403)
  }
})
