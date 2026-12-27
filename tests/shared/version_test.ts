import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  bumpConnectorVersion,
  bumpDaemonVersion,
  resolveTargetVersion,
} from "../../scripts/bump_version.ts"
import {
  CONNECTOR_VERSION,
  CONNECTOR_VERSION_HEADER,
  DAEMON_VERSION,
} from "../../src/shared/version.ts"
import { sendDaemonPost } from "../../src/connector/pipeline.ts"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

describe("version constants", () => {
  it("keeps DAEMON_VERSION in sync with package.json, desktop/Cargo.toml, and desktop/Packager.toml", async () => {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
      version: string
    }
    const cargo = await readFile(join(root, "desktop/Cargo.toml"), "utf8")
    const packager = await readFile(join(root, "desktop/Packager.toml"), "utf8")

    expect(pkg.version).toBe(DAEMON_VERSION)
    expect(cargo).toContain(`version = "${DAEMON_VERSION}"`)
    expect(packager).toContain(`version = "${DAEMON_VERSION}"`)
  })

  it("uses valid semver for DAEMON_VERSION and CONNECTOR_VERSION", () => {
    const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
    expect(DAEMON_VERSION).toMatch(semver)
    expect(CONNECTOR_VERSION).toMatch(semver)
  })

  it("sends X-Htdr-Connector-Version header on connector daemon requests", async () => {
    const seenHeaders: Array<Record<string, string>> = []
    await sendDaemonPost("http://127.0.0.1:23742/api/health", "", null, {
      method: "GET",
      fetchFn: async (_url, init) => {
        seenHeaders.push((init?.headers as Record<string, string>) ?? {})
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
    })
    await sendDaemonPost("http://127.0.0.1:23742/api/health", "", null, {
      method: "GET",
      gmXhr: (opts) => {
        seenHeaders.push(opts.headers ?? {})
        opts.onload?.({ status: 200, response: { ok: true } })
      },
    })
    expect(seenHeaders).toHaveLength(2)
    for (const headers of seenHeaders) {
      expect(headers[CONNECTOR_VERSION_HEADER]).toBe(CONNECTOR_VERSION)
    }
  })
})

describe("bump_version", () => {
  it("resolves explicit semver and patch/minor/major shorthands", () => {
    expect(resolveTargetVersion("patch", "0.1.0")).toBe("0.1.1")
    expect(resolveTargetVersion("minor", "0.1.9")).toBe("0.2.0")
    expect(resolveTargetVersion("major", "0.1.9")).toBe("1.0.0")
    expect(resolveTargetVersion("v2.3.4", "0.1.0")).toBe("2.3.4")
    expect(() => resolveTargetVersion("1.2", "0.1.0")).toThrow()
  })

  it("bumps daemon/desktop manifests and connector version independently", async () => {
    const dir = await mkdtemp(join(tmpdir(), "htdr-bump-test-"))
    try {
      await mkdir(join(dir, "src/shared"), { recursive: true })
      await mkdir(join(dir, "desktop"), { recursive: true })
      await writeFile(
        join(dir, "src/shared/version.ts"),
        'export const DAEMON_VERSION = "0.1.0"\nexport const CONNECTOR_VERSION = "0.1.0"\n',
      )
      await writeFile(join(dir, "package.json"), '{\n  "name": "htdr",\n  "version": "0.1.0"\n}\n')
      await writeFile(
        join(dir, "desktop/Cargo.toml"),
        '[package]\nname = "htdr-desktop"\nversion = "0.1.0"\n',
      )
      await writeFile(join(dir, "desktop/Packager.toml"), 'name = "htdr"\nversion = "0.1.0"\n')
      await writeFile(
        join(dir, "desktop/Cargo.lock"),
        '[[package]]\nname = "htdr-desktop"\nversion = "0.1.0"\n',
      )

      await bumpDaemonVersion(dir, "0.2.0")
      expect(await readFile(join(dir, "src/shared/version.ts"), "utf8")).toContain(
        'DAEMON_VERSION = "0.2.0"',
      )
      expect(await readFile(join(dir, "src/shared/version.ts"), "utf8")).toContain(
        'CONNECTOR_VERSION = "0.1.0"',
      )
      expect(await readFile(join(dir, "package.json"), "utf8")).toContain('"version": "0.2.0"')
      expect(await readFile(join(dir, "desktop/Cargo.toml"), "utf8")).toContain('version = "0.2.0"')
      expect(await readFile(join(dir, "desktop/Packager.toml"), "utf8")).toContain(
        'version = "0.2.0"',
      )
      expect(await readFile(join(dir, "desktop/Cargo.lock"), "utf8")).toContain(
        'name = "htdr-desktop"\nversion = "0.2.0"',
      )

      await bumpConnectorVersion(dir, "0.3.0")
      expect(await readFile(join(dir, "src/shared/version.ts"), "utf8")).toContain(
        'CONNECTOR_VERSION = "0.3.0"',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
