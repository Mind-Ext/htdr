import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
import { access, chmod, copyFile, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Readable, Transform, type TransformCallback } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

export const REPOSITORY = "Mind-Ext/htdr"
export const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024

export interface UpdateRelease {
  version: string
  url: string
  sha256: string
  asset: string
  size: number
}

export function versionParts(version: string): number[] {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)
  if (!match) throw new Error(`Expected a stable version, got ${version}`)
  const parts = match.slice(1).map(Number)
  if (parts.some((n) => !Number.isSafeInteger(n))) throw new Error("Version is too large")
  return parts
}

export function isNewer(candidate: string, current: string): boolean {
  const left = versionParts(candidate)
  const right = versionParts(current)
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i]
  }
  return false
}

export function releaseAssetName(version: string, platform: string, arch: string): string {
  versionParts(version)
  const targets: Record<string, string> = {
    "linux/x64": "x86_64-unknown-linux-gnu.AppImage",
    "linux/arm64": "aarch64-unknown-linux-gnu.AppImage",
    "darwin/arm64": "aarch64-apple-darwin.app.tar.gz",
    "darwin/x64": "x86_64-apple-darwin.app.tar.gz",
    "win32/x64": "x86_64-pc-windows-msvc-setup.exe",
    "win32/arm64": "aarch64-pc-windows-msvc-setup.exe",
  }
  const target = targets[`${platform}/${arch}`]
  if (!target) throw new Error(`Updates are not supported on ${platform}/${arch}`)
  return `htdr-${version.replace(/^v/, "")}-${target}`
}

function assertAssetUrl(url: string, tag: string, asset: string): void {
  const expected = `https://github.com/${REPOSITORY}/releases/download/${tag}/${asset}`
  if (url !== expected) throw new Error("Unexpected release download URL")
}

export function parseRelease(
  value: unknown,
  current: string,
  platform = process.platform as string,
  arch = process.arch as string,
): UpdateRelease | null {
  if (!value || typeof value !== "object") throw new Error("Invalid release response")
  const release = value as Record<string, unknown>
  if (release.draft || release.prerelease) return null
  if (typeof release.tag_name !== "string") throw new Error("Missing release tag")
  const tag = release.tag_name
  if (!isNewer(tag, current)) return null
  const assetName = releaseAssetName(tag, platform, arch)
  if (!Array.isArray(release.assets)) throw new Error("Missing release assets")
  const asset: unknown = release.assets.find(
    (a: unknown) => a !== null && typeof a === "object" && "name" in a && a.name === assetName,
  )
  // Return null if this platform's asset has not been uploaded yet (release in progress).
  if (!asset || typeof asset !== "object") return null
  const details = asset as Record<string, unknown>
  if (typeof details.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(details.digest)) {
    throw new Error("Release asset is missing its GitHub SHA-256 digest")
  }
  if (typeof details.browser_download_url !== "string") throw new Error("Missing download URL")
  assertAssetUrl(details.browser_download_url, tag, assetName)
  if (typeof details.size !== "number" || details.size <= 0 || details.size > MAX_DOWNLOAD_BYTES) {
    throw new Error("Release asset has an invalid size")
  }
  return {
    version: tag.replace(/^v/, ""),
    asset: assetName,
    url: details.browser_download_url,
    sha256: details.digest.slice(7),
    size: details.size,
  }
}

export async function checkUpdate(current: string): Promise<UpdateRelease | null> {
  versionParts(current)
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "htdr-updater" },
    signal: AbortSignal.timeout(20_000),
  })
  if (response.status === 404) return null // No published release yet.
  if (!response.ok) throw new Error(`GitHub update check failed: HTTP ${response.status}`)
  return parseRelease(await response.json(), current)
}

export async function writeVerifiedDownload(
  body: ReadableStream<Uint8Array>,
  destination: string,
  expected: string,
  expectedSize?: number,
): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error("Invalid expected SHA-256")
  const hash = createHash("sha256")
  let bytes = 0
  const verifier = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
      bytes += chunk.length
      if (bytes > MAX_DOWNLOAD_BYTES) return callback(new Error("Update exceeds download limit"))
      hash.update(chunk)
      callback(null, chunk)
    },
  })
  async function* chunks() {
    const reader = body.getReader()
    try {
      while (true) {
        const next = await reader.read()
        if (next.done) break
        yield next.value
      }
    } finally {
      await reader.cancel()
      reader.releaseLock()
    }
  }
  await pipeline(
    Readable.from(chunks()),
    verifier,
    createWriteStream(destination, { flags: "wx", mode: 0o600 }),
  )
  if (expectedSize !== undefined && bytes !== expectedSize) {
    throw new Error(`Update download size mismatch: expected ${expectedSize} bytes, got ${bytes}`)
  }
  if (hash.digest("hex") !== expected) throw new Error("Update SHA-256 verification failed")
}

export async function stageUpdate(
  current: string,
  expectedVersion: string,
  helperDirectory = dirname(fileURLToPath(import.meta.url)),
) {
  // Re-read GitHub metadata instead of trusting a URL supplied through the command line.
  const release = await checkUpdate(current)
  if (!release || release.version !== expectedVersion) {
    throw new Error("The release changed; check for updates again")
  }
  // Scale download timeout with asset size (at least 5 min, tolerating ~64 KB/s on slow links).
  const timeoutMs = Math.max(300_000, Math.ceil((release.size / 64_000) * 1000))
  const response = await fetch(release.url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok || !response.body || new URL(response.url).protocol !== "https:") {
    throw new Error(`Update download failed: HTTP ${response.status}`)
  }
  const directory = await mkdtemp(join(tmpdir(), "htdr-update-"))
  try {
    await chmod(directory, 0o700)
    const source = join(directory, release.asset)
    await writeVerifiedDownload(response.body, source, release.sha256, release.size)
    // Intentionally copy the helper from the currently installed dist/ rather than executing
    // an unreviewed script from the downloaded package.
    const name = process.platform === "win32" ? "install.ps1" : "install.sh"
    const helper = join(directory, name)
    await copyFile(join(helperDirectory, name), helper)
    await access(helper)
    return { source, helper, sha256: release.sha256, version: release.version }
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        current: { type: "string" },
        stage: { type: "string" },
      },
    })
    if (!values.current) throw new Error("--current is required")
    console.log(
      JSON.stringify(
        values.stage
          ? await stageUpdate(values.current, values.stage)
          : await checkUpdate(values.current),
      ),
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
