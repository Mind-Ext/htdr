/**
 * Downloads, verifies, and extracts the official Node.js 26 LTS binary for a given
 * Rust target triple into desktop/binaries/node-<target-triple>[.exe].
 *
 * Also supports `--fallback` mode for fast local development using the system Node binary.
 */

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export type SupportedTargetTriple =
  | "x86_64-unknown-linux-gnu"
  | "aarch64-unknown-linux-gnu"
  | "aarch64-apple-darwin"
  | "x86_64-apple-darwin"
  | "x86_64-pc-windows-msvc"
  | "aarch64-pc-windows-msvc"

export interface NodeDistSpec {
  targetTriple: SupportedTargetTriple
  distPlatform: "linux" | "darwin" | "win"
  distArch: "x64" | "arm64"
  archiveExt: "tar.xz" | "tar.gz" | "zip"
  binaryExt: "" | ".exe"
  innerBinaryRelPath: string
}

export const NODE_DIST_SPECS: Record<SupportedTargetTriple, NodeDistSpec> = {
  "x86_64-unknown-linux-gnu": {
    targetTriple: "x86_64-unknown-linux-gnu",
    distPlatform: "linux",
    distArch: "x64",
    archiveExt: "tar.xz",
    binaryExt: "",
    innerBinaryRelPath: "bin/node",
  },
  "aarch64-unknown-linux-gnu": {
    targetTriple: "aarch64-unknown-linux-gnu",
    distPlatform: "linux",
    distArch: "arm64",
    archiveExt: "tar.xz",
    binaryExt: "",
    innerBinaryRelPath: "bin/node",
  },
  "aarch64-apple-darwin": {
    targetTriple: "aarch64-apple-darwin",
    distPlatform: "darwin",
    distArch: "arm64",
    archiveExt: "tar.gz",
    binaryExt: "",
    innerBinaryRelPath: "bin/node",
  },
  "x86_64-apple-darwin": {
    targetTriple: "x86_64-apple-darwin",
    distPlatform: "darwin",
    distArch: "x64",
    archiveExt: "tar.gz",
    binaryExt: "",
    innerBinaryRelPath: "bin/node",
  },
  "x86_64-pc-windows-msvc": {
    targetTriple: "x86_64-pc-windows-msvc",
    distPlatform: "win",
    distArch: "x64",
    archiveExt: "zip",
    binaryExt: ".exe",
    innerBinaryRelPath: "node.exe",
  },
  "aarch64-pc-windows-msvc": {
    targetTriple: "aarch64-pc-windows-msvc",
    distPlatform: "win",
    distArch: "arm64",
    archiveExt: "zip",
    binaryExt: ".exe",
    innerBinaryRelPath: "node.exe",
  },
}

export const SUPPORTED_TARGETS = Object.keys(NODE_DIST_SPECS) as SupportedTargetTriple[]

export const DEFAULT_NODE_DIST_BASE_URL = "https://nodejs.org/dist"
export const DEFAULT_NODE_LTS_CHANNEL = "latest-v26.x"

export function isSupportedTargetTriple(triple: string): triple is SupportedTargetTriple {
  return Object.prototype.hasOwnProperty.call(NODE_DIST_SPECS, triple)
}

export function detectHostTargetTriple(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): SupportedTargetTriple {
  if (platform === "linux" && arch === "x64") return "x86_64-unknown-linux-gnu"
  if (platform === "linux" && arch === "arm64") return "aarch64-unknown-linux-gnu"
  if (platform === "darwin" && arch === "arm64") return "aarch64-apple-darwin"
  if (platform === "darwin" && arch === "x64") return "x86_64-apple-darwin"
  if (platform === "win32" && arch === "x64") return "x86_64-pc-windows-msvc"
  if (platform === "win32" && arch === "arm64") return "aarch64-pc-windows-msvc"
  throw new Error(`Unsupported host platform/arch combination: ${platform}/${arch}`)
}

export function getNodeDistSpec(targetTriple: string): NodeDistSpec {
  if (!isSupportedTargetTriple(targetTriple)) {
    throw new Error(
      `Unsupported target triple "${targetTriple}". Supported targets: ${SUPPORTED_TARGETS.join(", ")}`,
    )
  }
  return NODE_DIST_SPECS[targetTriple]
}

export function normalizeNodeVersion(version: string): string {
  const trimmed = version.trim()
  if (!trimmed) {
    throw new Error("Node version cannot be empty")
  }
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`
}

export function getArchiveBaseName(version: string, targetTriple: string): string {
  const spec = getNodeDistSpec(targetTriple)
  const normalized = normalizeNodeVersion(version)
  return `node-${normalized}-${spec.distPlatform}-${spec.distArch}`
}

export function getArchiveFilename(version: string, targetTriple: string): string {
  const spec = getNodeDistSpec(targetTriple)
  return `${getArchiveBaseName(version, targetTriple)}.${spec.archiveExt}`
}

export function getSidecarBinaryPath(binariesDir: string, targetTriple: string): string {
  const spec = getNodeDistSpec(targetTriple)
  return join(binariesDir, `node-${spec.targetTriple}${spec.binaryExt}`)
}

export function parseShasums(shasumsText: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const rawLine of shasumsText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line)
    if (match) {
      map.set(match[2].trim(), match[1].toLowerCase())
    }
  }
  return map
}

export function resolveVersionFromShasums(shasumsText: string): string {
  const entries = parseShasums(shasumsText)
  for (const filename of entries.keys()) {
    const match = /^node-(v\d+\.\d+\.\d+)-/.exec(filename)
    if (match) {
      return match[1]
    }
  }
  throw new Error("Could not determine Node.js version from SHASUMS256.txt")
}

export function computeSha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex")
}

export async function verifyFileSha256(filePath: string, expectedSha256: string): Promise<boolean> {
  const bytes = await readFile(filePath)
  return computeSha256(bytes) === expectedSha256.trim().toLowerCase()
}

export interface FetchCliArgs {
  target: SupportedTargetTriple
  version?: string
  fallback: boolean
  force: boolean
}

export function parseFetchArgs(
  argv: string[],
  defaultTarget: SupportedTargetTriple = detectHostTargetTriple(),
): FetchCliArgs {
  let target: SupportedTargetTriple = defaultTarget
  let version: string | undefined
  let fallback = false
  let force = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--fallback") {
      fallback = true
    } else if (arg === "--force") {
      force = true
    } else if (arg === "--target") {
      const next = argv[++i]
      if (!next) throw new Error("Missing value for --target")
      target = getNodeDistSpec(next).targetTriple
    } else if (arg.startsWith("--target=")) {
      target = getNodeDistSpec(arg.slice("--target=".length)).targetTriple
    } else if (arg === "--version") {
      const next = argv[++i]
      if (!next) throw new Error("Missing value for --version")
      version = normalizeNodeVersion(next)
    } else if (arg.startsWith("--version=")) {
      version = normalizeNodeVersion(arg.slice("--version=".length))
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  return { target, version, fallback, force }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

export interface FallbackSidecarOptions {
  binariesDir: string
  targetTriple: SupportedTargetTriple
  nodePath?: string
  force?: boolean
}

/**
 * Creates a fast local-dev fallback sidecar pointing to the host system Node binary.
 * On Unix, creates a symlink (falling back to an executable wrapper script if symlinks fail).
 * On Windows, copies the host node.exe (or writes a wrapper if copying fails).
 */
export async function createFallbackSidecar(options: FallbackSidecarOptions): Promise<string> {
  const { binariesDir, targetTriple, force = false } = options
  const nodePath = options.nodePath ?? process.execPath
  const destPath = getSidecarBinaryPath(binariesDir, targetTriple)
  const spec = getNodeDistSpec(targetTriple)

  await mkdir(binariesDir, { recursive: true })
  const stampPath = `${destPath}.sha256`

  if (!force && (await fileExists(destPath))) {
    return destPath
  }

  if (await fileExists(stampPath)) {
    await rm(stampPath, { force: true })
  }

  try {
    await lstat(destPath)
    await rm(destPath, { force: true })
  } catch {
    // destination does not exist
  }

  if (spec.binaryExt === ".exe") {
    await copyFile(nodePath, destPath)
  } else {
    try {
      await symlink(nodePath, destPath)
    } catch {
      const escaped = nodePath.replace(/'/g, "'\\''")
      await writeFile(destPath, `#!/bin/sh\nexec '${escaped}' "$@"\n`, { mode: 0o755 })
      await chmod(destPath, 0o755)
    }
  }

  return destPath
}

export interface FetchNodeSidecarOptions {
  binariesDir?: string
  targetTriple?: SupportedTargetTriple
  version?: string
  fallback?: boolean
  force?: boolean
  baseUrl?: string
  fetchFn?: typeof fetch
}

async function extractNodeBinary(
  archivePath: string,
  spec: NodeDistSpec,
  version: string,
  destPath: string,
): Promise<void> {
  const tempExtractDir = await mkdtemp(join(tmpdir(), "htdr-node-extract-"))
  try {
    const baseName = getArchiveBaseName(version, spec.targetTriple)
    const extractedBinary = join(tempExtractDir, baseName, spec.innerBinaryRelPath)

    if (spec.archiveExt === "zip") {
      if (process.platform === "win32") {
        // Windows 10/11 includes bsdtar (`tar.exe`), which extracts a single file from .zip
        // cleanly and fails with a non-zero exit code on errors (unlike Expand-Archive).
        await execFileAsync("tar", [
          "-xf",
          archivePath,
          "-C",
          tempExtractDir,
          `${baseName}/${spec.innerBinaryRelPath}`,
        ])
      } else {
        await execFileAsync("unzip", ["-q", archivePath, "-d", tempExtractDir])
      }
    } else {
      const tarFlags = spec.archiveExt === "tar.xz" ? "-xJf" : "-xzf"
      await execFileAsync("tar", [
        tarFlags,
        archivePath,
        "-C",
        tempExtractDir,
        `${baseName}/${spec.innerBinaryRelPath}`,
      ])
    }

    await mkdir(dirname(destPath), { recursive: true })
    await copyFile(extractedBinary, destPath)
    if (spec.binaryExt === "") {
      await chmod(destPath, 0o755)
    }
  } finally {
    await rm(tempExtractDir, { recursive: true, force: true })
  }
}

export async function fetchNodeSidecar(options: FetchNodeSidecarOptions = {}): Promise<string> {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const projectRoot = join(currentDir, "..")
  const binariesDir = options.binariesDir ?? join(projectRoot, "desktop", "binaries")
  const targetTriple = options.targetTriple ?? detectHostTargetTriple()
  const force = options.force ?? false

  if (options.fallback) {
    const path = await createFallbackSidecar({
      binariesDir,
      targetTriple,
      force,
    })
    console.log(`[htdr] Created fallback Node sidecar at ${path}`)
    return path
  }

  const spec = getNodeDistSpec(targetTriple)
  const destPath = getSidecarBinaryPath(binariesDir, targetTriple)
  const baseUrl = (options.baseUrl ?? DEFAULT_NODE_DIST_BASE_URL).replace(/\/+$/, "")
  const fetchFn = options.fetchFn ?? globalThis.fetch

  const distFolder = options.version
    ? normalizeNodeVersion(options.version)
    : DEFAULT_NODE_LTS_CHANNEL
  const shasumsUrl = `${baseUrl}/${distFolder}/SHASUMS256.txt`

  const shasumsRes = await fetchFn(shasumsUrl)
  if (!shasumsRes.ok) {
    throw new Error(`Failed to fetch ${shasumsUrl}: HTTP ${shasumsRes.status}`)
  }
  const shasumsText = await shasumsRes.text()
  const resolvedVersion = options.version
    ? normalizeNodeVersion(options.version)
    : resolveVersionFromShasums(shasumsText)
  const shasums = parseShasums(shasumsText)
  const archiveFilename = getArchiveFilename(resolvedVersion, targetTriple)
  const expectedSha256 = shasums.get(archiveFilename)
  if (!expectedSha256) {
    throw new Error(`Checksum for ${archiveFilename} not found in ${shasumsUrl}`)
  }

  await mkdir(binariesDir, { recursive: true })
  const stampPath = `${destPath}.sha256`
  if (!force && (await fileExists(destPath)) && (await fileExists(stampPath))) {
    const destStat = await lstat(destPath)
    if (!destStat.isSymbolicLink()) {
      const existingStamp = (await readFile(stampPath, "utf8")).trim()
      if (existingStamp === `${resolvedVersion}:${expectedSha256}`) {
        console.log(`[htdr] Using cached Node ${resolvedVersion} sidecar at ${destPath}`)
        return destPath
      }
    }
  }

  const archiveUrl = `${baseUrl}/${resolvedVersion}/${archiveFilename}`
  console.log(`[htdr] Downloading ${archiveUrl} ...`)
  const archiveRes = await fetchFn(archiveUrl)
  if (!archiveRes.ok) {
    throw new Error(`Failed to download ${archiveUrl}: HTTP ${archiveRes.status}`)
  }
  const archiveBytes = new Uint8Array(await archiveRes.arrayBuffer())
  const actualSha256 = computeSha256(archiveBytes)
  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `SHA-256 mismatch for ${archiveFilename}: expected ${expectedSha256}, got ${actualSha256}`,
    )
  }

  const tempDir = await mkdtemp(join(tmpdir(), "htdr-node-dl-"))
  try {
    const archivePath = join(tempDir, archiveFilename)
    await writeFile(archivePath, archiveBytes)
    if (await fileExists(destPath)) {
      await rm(destPath, { force: true })
    }
    await extractNodeBinary(archivePath, spec, resolvedVersion, destPath)
    await writeFile(stampPath, `${resolvedVersion}:${expectedSha256}\n`, "utf8")
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }

  console.log(`[htdr] Installed Node ${resolvedVersion} sidecar at ${destPath}`)
  return destPath
}

if (import.meta.main) {
  const args = parseFetchArgs(process.argv.slice(2))
  await fetchNodeSidecar({
    targetTriple: args.target,
    version: args.version,
    fallback: args.fallback,
    force: args.force,
  })
}
