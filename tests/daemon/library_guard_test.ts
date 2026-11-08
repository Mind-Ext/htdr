import { mkdir, mkdtemp, readFile, readdir, rename, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { initializeLibrary, isLibraryInitialized } from "../../src/daemon/init.ts"
import { createApp } from "../../src/daemon/server.ts"

const setupOptions = { seedSample: false, saveGlobalPointer: false }
const requiredResponse = {
  ok: false,
  code: "LIBRARY_NOT_INITIALIZED",
  error: "Initialize the library from Setup before using this endpoint.",
  setupUrl: "/init",
}

test("initialization requires the complete typed core layout, without a new marker or valid settings JSON", async () => {
  const root = await mkdtemp(join(tmpdir(), "htdr-ready-"))
  const library = join(root, "library")
  expect(await isLibraryInitialized(library)).toBe(false)
  await mkdir(library)
  await writeFile(join(library, "settings.json"), "{ editor draft")
  expect(await isLibraryInitialized(library)).toBe(false)
  await mkdir(join(library, "documents"))
  expect(await isLibraryInitialized(library)).toBe(false)
  await mkdir(join(library, "shared_assets"))
  await writeFile(join(library, "shared_assets", "assets.json"), "{}")
  expect(await isLibraryInitialized(library)).toBe(false)
  await writeFile(join(library, "shared_assets", "htdr-reader.js"), "// legacy reader")
  expect(await isLibraryInitialized(library)).toBe(true)
  expect(await readdir(library)).not.toContain("AGENTS.md")

  // A directory in place of a required file is not a completed setup.
  await rename(
    join(library, "shared_assets", "assets.json"),
    join(library, "shared_assets", "assets.saved"),
  )
  await mkdir(join(library, "shared_assets", "assets.json"))
  expect(await isLibraryInitialized(library)).toBe(false)
  await expect(initializeLibrary(library, setupOptions)).rejects.toThrow(
    "Library setup is incomplete",
  )
  expect((await stat(join(library, "shared_assets", "assets.json"))).isDirectory()).toBe(true)
})

test("server rejects every library endpoint consistently before setup, while setup and its assets remain usable", async () => {
  const library = await mkdtemp(join(tmpdir(), "htdr-gate-"))
  const openFolder = vi.fn(async () => true)
  const app = createApp({ archiveDir: library, openFolder })
  const endpoints = [
    ["POST", "/api/preflight"],
    ["POST", "/api/ingest"],
    ["GET", "/api/annotations/doc"],
    ["PUT", "/api/annotations/doc"],
    ["DELETE", "/api/annotations/doc"],
    ["GET", "/api/prune"],
    ["POST", "/api/prune"],
    ["POST", "/api/library/doc/open"],
    ["GET", "/api/settings"],
    ["PUT", "/api/settings"],
    ["GET", "/api/settings/events"],
    ["POST", "/api/settings/open"],
    ["POST", "/api/settings/test-regex"],
    ["GET", "/read/doc/"],
    ["GET", "/shared_assets/htdr-reader.js"],
  ]
  for (const [method, path] of endpoints) {
    const response = await app.request(path, { method })
    expect(response.status, path).toBe(409)
    expect(await response.json(), path).toEqual(requiredResponse)
    expect(response.headers.get("access-control-allow-origin")).toBe(
      (method === "POST" && ["/api/preflight", "/api/ingest"].includes(path)) ||
        (method === "GET" && path === "/api/settings")
        ? "*"
        : null,
    )
  }
  expect(openFolder).not.toHaveBeenCalled()
  for (const path of [
    "/api/health",
    "/api/init/status",
    "/init",
    "/favicon.svg",
    "/static/htdr-reader.js",
  ]) {
    expect((await app.request(path)).status, path).toBe(200)
  }
  for (const path of ["/", "/settings"]) {
    const response = await app.request(path)
    expect(response.status).toBe(302)
    expect(response.headers.get("Location")).toBe("/init")
  }
  expect((await app.request("/api/ingest", { method: "OPTIONS" })).status).toBe(204)
  expect(await readdir(library)).toEqual([])
})

test("setup repairs a partial library and unlocks API routes, including settings repair for invalid JSON", async () => {
  const library = await mkdtemp(join(tmpdir(), "htdr-gate-setup-"))
  const brokenSettings = "{ unfinished settings"
  await writeFile(join(library, "settings.json"), brokenSettings)
  const app = createApp({ archiveDir: library })
  expect((await app.request("/api/settings")).status).toBe(409)
  const setup = await app.request("/api/init", {
    method: "POST",
    body: JSON.stringify(setupOptions),
  })
  expect(setup.status).toBe(200)
  expect(await setup.json()).toMatchObject({ initialized: true })
  expect(await isLibraryInitialized(library)).toBe(true)
  expect(await readFile(join(library, "settings.json"), "utf8")).toBe(brokenSettings)
  const settingsResponse = await app.request("/api/settings")
  expect(settingsResponse.status).toBe(200)
  const settings = (await settingsResponse.json()) as { warning: string }
  expect(settings.warning).toContain("Settings could not be loaded")
  expect((await app.request("/settings")).status).toBe(200)
  expect((await app.request("/api/annotations/doc")).status).toBe(200)
  expect((await app.request("/api/prune")).status).toBe(200)
  expect(
    (
      await app.request("/api/preflight", {
        method: "POST",
        body: JSON.stringify({ manifest: [] }),
      })
    ).status,
  ).toBe(200)
})

test("server guard follows library switches and does not cache a previously initialized state", async () => {
  const root = await mkdtemp(join(tmpdir(), "htdr-gate-switch-"))
  const initial = join(root, "initial")
  const next = join(root, "next")
  await initializeLibrary(initial, setupOptions)
  const app = createApp({ archiveDir: initial })
  expect((await app.request("/api/settings")).status).toBe(200)
  const response = await app.request("/api/init", {
    method: "POST",
    body: JSON.stringify({ ...setupOptions, archiveDir: next }),
  })
  expect(response.status).toBe(200)
  const health = (await (await app.request("/api/health")).json()) as { archiveDir: string }
  expect(health.archiveDir).toBe(next)
  expect((await app.request("/api/settings")).status).toBe(200)
  await rename(
    join(next, "shared_assets", "assets.json"),
    join(next, "shared_assets", "assets.saved"),
  )
  const blocked = await app.request("/api/settings")
  expect(blocked.status).toBe(409)
  expect(await blocked.json()).toEqual(requiredResponse)
  expect((await app.request("/api/init/status")).status).toBe(200)
  const repaired = await app.request("/api/init", {
    method: "POST",
    body: JSON.stringify(setupOptions),
  })
  expect(repaired.status).toBe(200)
  expect((await app.request("/api/settings")).status).toBe(200)
})
