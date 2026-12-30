import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import {
  checkUpdate,
  isNewer,
  parseRelease,
  releaseAssetName,
  stageUpdate,
  writeVerifiedDownload,
} from "../../src/desktop/updater.ts"

afterEach(() => vi.unstubAllGlobals())

const payload = new TextEncoder().encode("a release package")
const digest = createHash("sha256").update(payload).digest("hex")
const asset = releaseAssetName("0.2.0", process.platform, process.arch)
const url = `https://github.com/Mind-Ext/htdr/releases/download/v0.2.0/${asset}`
const release = () => ({
  tag_name: "v0.2.0",
  draft: false,
  prerelease: false,
  assets: [
    { name: asset, digest: `sha256:${digest}`, size: payload.length, browser_download_url: url },
  ],
})

test("stable releases are compared numerically and never downgraded", () => {
  expect(isNewer("v0.10.0", "0.9.0")).toBe(true)
  expect(isNewer("0.2.0", "0.2.0")).toBe(false)
  expect(isNewer("0.1.0", "1.0.0")).toBe(false)
  expect(() => isNewer("0.3.0-beta.1", "0.2.0")).toThrow("stable")
  expect(parseRelease(release(), "0.3.0")).toBeNull()
  expect(parseRelease({ ...release(), prerelease: true }, "0.1.0")).toBeNull()
})

test("metadata must name our exact platform asset, GitHub URL, digest, and bounded size", () => {
  expect(parseRelease(release(), "0.1.0")).toMatchObject({ version: "0.2.0", sha256: digest, url })
  const bad = release()
  bad.assets[0].browser_download_url = "https://attacker.example/htdr"
  expect(() => parseRelease(bad, "0.1.0")).toThrow("URL")
  bad.assets[0].browser_download_url = url
  bad.assets[0].digest = ""
  expect(() => parseRelease(bad, "0.1.0")).toThrow("digest")
  bad.assets[0].digest = `sha256:${digest}`
  bad.assets[0].size = 1024 ** 3
  expect(() => parseRelease(bad, "0.1.0")).toThrow("size")
  expect(parseRelease({ ...release(), assets: [] }, "0.1.0")).toBeNull()
  expect(releaseAssetName("0.2.0", "linux", "arm64")).toBe(
    "htdr-0.2.0-aarch64-unknown-linux-gnu.AppImage",
  )
  expect(releaseAssetName("0.2.0", "win32", "arm64")).toBe(
    "htdr-0.2.0-aarch64-pc-windows-msvc-setup.exe",
  )
  expect(() => releaseAssetName("0.2.0", "freebsd", "x64")).toThrow("not supported")
})

test("GitHub no-release and rate-limit responses are handled without installing anything", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  vi.stubGlobal("fetch", fetch)
  expect(await checkUpdate("0.1.0")).toBeNull()
  await expect(checkUpdate("0.1.0")).rejects.toThrow("HTTP 403")
  expect(fetch.mock.calls[0][0]).toBe("https://api.github.com/repos/Mind-Ext/htdr/releases/latest")
})

test("streamed downloads reject tampering and never overwrite an existing staged file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "htdr-download-test-"))
  try {
    const path = join(dir, "package")
    await writeVerifiedDownload(new Response(payload).body!, path, digest, payload.length)
    expect(await readFile(path)).toEqual(Buffer.from(payload))
    await expect(writeVerifiedDownload(new Response(payload).body!, path, digest)).rejects.toThrow()
    await expect(
      writeVerifiedDownload(new Response("tampered").body!, join(dir, "bad"), digest),
    ).rejects.toThrow("SHA-256")
    await expect(
      writeVerifiedDownload(new Response(payload).body!, join(dir, "wrong-size"), digest, 999),
    ).rejects.toThrow("size mismatch")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("staging rechecks release identity and writes a verified payload plus a standalone helper", async () => {
  const fetch = vi.fn(async (input: string) => {
    if (input.startsWith("https://api.github.com/")) return Response.json(release())
    const response = new Response(payload)
    Object.defineProperty(response, "url", { value: url })
    return response
  })
  vi.stubGlobal("fetch", fetch)
  await expect(stageUpdate("0.1.0", "0.3.0")).rejects.toThrow("release changed")
  const staged = await stageUpdate("0.1.0", "0.2.0", resolve("scripts"))
  try {
    expect(await readFile(staged.source)).toEqual(Buffer.from(payload))
    expect(await readFile(staged.helper, "utf8")).toContain("SHA-256")
    expect(staged.sha256).toBe(digest)
  } finally {
    await rm(dirname(staged.source), { recursive: true, force: true })
  }
})
