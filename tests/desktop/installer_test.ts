import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { expect, test } from "vitest"

const run = promisify(execFile)
const script = resolve("scripts/install.sh")
const linuxTest = test.skipIf(process.platform !== "linux")
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "htdr-installer-test-"))
  const tools = join(dir, "tools")
  await mkdir(tools)
  // Isolate process discovery from any real htdr instance on the developer's machine.
  await writeFile(join(tools, "pgrep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 })
  const source = join(dir, "new package.AppImage")
  await copyFile("/bin/true", source)
  const target = join(dir, "installation with spaces", "htdr.AppImage")
  await mkdir(join(dir, "installation with spaces"))
  await writeFile(target, "previous installation")
  return { dir, source, target, env: { ...process.env, PATH: `${tools}:/usr/bin:/bin` } }
}

linuxTest("a bad checksum leaves the previous installation untouched", async () => {
  const f = await fixture()
  await expect(
    run("sh", [script, "--source", f.source, "--sha256", "0".repeat(64), "--target", f.target], {
      env: f.env,
    }),
  ).rejects.toThrow("SHA-256 verification failed")
  expect(await readFile(f.target, "utf8")).toBe("previous installation")
})

linuxTest(
  "manual installation replaces atomically, prunes old backups, and cleans up stage and lock",
  async () => {
    const f = await fixture()
    const parent = resolve(f.target, "..")
    await writeFile(join(parent, "htdr.AppImage.backup.old"), "stale backup")
    const bytes = await readFile(f.source)
    await run("sh", [script, "--source", f.source, "--sha256", hash(bytes), "--target", f.target], {
      env: f.env,
    })
    expect(await readFile(f.target)).toEqual(bytes)
    const entries = await readdir(parent)
    const backups = entries.filter((n) => n.startsWith("htdr.AppImage.backup."))
    expect(backups).toHaveLength(1)
    expect(await readFile(join(parent, backups[0]), "utf8")).toBe("previous installation")
    expect(entries).not.toContain(".htdr-install-lock")
    expect(entries.some((n) => n.startsWith(".htdr-stage."))).toBe(false)
  },
)

linuxTest("a failed installed CLI smoke check restores the previous version", async () => {
  const f = await fixture()
  const broken = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0])
  await writeFile(f.source, broken)
  await expect(
    run("sh", [script, "--source", f.source, "--sha256", hash(broken), "--target", f.target], {
      env: f.env,
    }),
  ).rejects.toThrow()
  expect(await readFile(f.target, "utf8")).toBe("previous installation")
  expect(await readdir(resolve(f.target, ".."))).not.toContain(".htdr-install-lock")
})

linuxTest("the updater signals readiness and waits for its parent before replacing", async () => {
  const f = await fixture()
  const readyFile = join(f.dir, "ready")
  const parent = (await import("node:child_process")).spawn("sleep", ["1"])
  const started = Date.now()
  await run(
    "sh",
    [
      script,
      "--source",
      f.source,
      "--sha256",
      hash(await readFile(f.source)),
      "--target",
      f.target,
      "--ready-file",
      readyFile,
      "--wait-pid",
      String(parent.pid),
    ],
    { env: f.env },
  )
  expect(Date.now() - started).toBeGreaterThanOrEqual(900)
  expect((await readFile(readyFile, "utf8")).trim()).toBe("ready")
})

linuxTest("macOS branch installs an app archive with the same helper", async () => {
  const f = await fixture()
  const tools = join(f.dir, "tools")
  await writeFile(
    join(tools, "uname"),
    '#!/bin/sh\ncase "$1" in -s) echo Darwin;; -m) echo arm64;; esac\n',
    { mode: 0o755 },
  )
  const app = join(f.dir, "htdr.app", "Contents")
  await mkdir(join(app, "MacOS"), { recursive: true })
  await mkdir(join(app, "Resources", "dist"), { recursive: true })
  await writeFile(join(app, "MacOS", "htdr"), "#!/bin/sh\necho 'htdr v0.2.0'\n", { mode: 0o755 })
  await writeFile(join(app, "Resources", "dist", "daemon.mjs"), "// daemon")
  const archive = join(f.dir, "app.tar.gz")
  await run("tar", ["-czf", archive, "-C", f.dir, "htdr.app"])
  const target = join(f.dir, "Applications", "htdr.app")
  await run(
    "sh",
    [script, "--source", archive, "--sha256", hash(await readFile(archive)), "--target", target],
    { env: f.env },
  )
  expect(await readFile(join(target, "Contents", "Resources", "dist", "daemon.mjs"), "utf8")).toBe(
    "// daemon",
  )
})

linuxTest("Linux aarch64 branch is accepted by install.sh", async () => {
  const f = await fixture()
  const tools = join(f.dir, "tools")
  await writeFile(
    join(tools, "uname"),
    '#!/bin/sh\ncase "$1" in -s) echo Linux;; -m) echo aarch64;; esac\n',
    { mode: 0o755 },
  )
  const bytes = await readFile(f.source)
  await run("sh", [script, "--source", f.source, "--sha256", hash(bytes), "--target", f.target], {
    env: f.env,
  })
  expect(await readFile(f.target)).toEqual(bytes)
})
