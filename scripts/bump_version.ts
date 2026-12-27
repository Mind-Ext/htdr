/**
 * Bumps htdr daemon/desktop and/or connector versions in lockstep.
 *
 * Usage:
 *   pnpm bump-version <X.Y.Z | patch | minor | major>
 *   pnpm bump-version --connector <X.Y.Z | patch | minor | major>
 *   pnpm bump-version <daemon-ver> --connector <connector-ver>
 */

import { readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { CONNECTOR_VERSION, DAEMON_VERSION } from "../src/shared/version.ts"

const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function resolveTargetVersion(spec: string, current: string): string {
  const curMatch = SEMVER_RE.exec(current)
  if (!curMatch) throw new Error(`Invalid current version: ${current}`)
  const [major, minor, patch] = curMatch.slice(1).map(Number)

  if (spec === "major") return `${major + 1}.0.0`
  if (spec === "minor") return `${major}.${minor + 1}.0`
  if (spec === "patch") return `${major}.${minor}.${patch + 1}`

  const targetMatch = SEMVER_RE.exec(spec)
  if (!targetMatch) {
    throw new Error(`Expected X.Y.Z, patch, minor, or major; got "${spec}"`)
  }
  return targetMatch.slice(1).join(".")
}

async function replaceOnce(filePath: string, pattern: RegExp, replacement: string): Promise<void> {
  const before = await readFile(filePath, "utf8")
  let count = 0
  const after = before.replace(pattern, () => {
    count += 1
    return replacement
  })
  if (count !== 1) {
    throw new Error(`Expected 1 version match in ${filePath}, found ${count}`)
  }
  await writeFile(filePath, after, "utf8")
}

export async function bumpDaemonVersion(root: string, nextVersion: string): Promise<string[]> {
  const updates: Array<[string, RegExp, string]> = [
    [
      join(root, "src/shared/version.ts"),
      /export const DAEMON_VERSION = "[^"]+"/,
      `export const DAEMON_VERSION = "${nextVersion}"`,
    ],
    [join(root, "package.json"), /^(\s*"version":\s*)"[^"]+"/m, `  "version": "${nextVersion}"`],
    [join(root, "desktop/Cargo.toml"), /^version = "[^"]+"/m, `version = "${nextVersion}"`],
    [join(root, "desktop/Packager.toml"), /^version = "[^"]+"/m, `version = "${nextVersion}"`],
    [
      join(root, "desktop/Cargo.lock"),
      /name = "htdr-desktop"\nversion = "[^"]+"/,
      `name = "htdr-desktop"\nversion = "${nextVersion}"`,
    ],
  ]

  for (const [filePath, pattern, replacement] of updates) {
    await replaceOnce(filePath, pattern, replacement)
  }
  return updates.map(([filePath]) => filePath)
}

export async function bumpConnectorVersion(root: string, nextVersion: string): Promise<string> {
  const filePath = join(root, "src/shared/version.ts")
  await replaceOnce(
    filePath,
    /export const CONNECTOR_VERSION = "[^"]+"/,
    `export const CONNECTOR_VERSION = "${nextVersion}"`,
  )
  return filePath
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      connector: { type: "string" },
    },
  })

  const daemonSpec = positionals[0]
  const connectorSpec = values.connector
  if (!daemonSpec && !connectorSpec) {
    console.error(
      "Usage: pnpm bump-version <X.Y.Z | patch | minor | major> [--connector <X.Y.Z | patch | minor | major>]",
    )
    process.exit(1)
  }

  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")

  if (daemonSpec) {
    const next = resolveTargetVersion(daemonSpec, DAEMON_VERSION)
    await bumpDaemonVersion(root, next)
    console.log(`[htdr] Bumped daemon/desktop version: ${DAEMON_VERSION} -> ${next}`)
  }

  if (connectorSpec) {
    const next = resolveTargetVersion(connectorSpec, CONNECTOR_VERSION)
    await bumpConnectorVersion(root, next)
    console.log(`[htdr] Bumped connector version: ${CONNECTOR_VERSION} -> ${next}`)
  }
}
