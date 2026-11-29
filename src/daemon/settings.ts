import { parse as parseCss } from "css-tree"
import { statSync, watch, type FSWatcher } from "node:fs"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  DEFAULT_SETTINGS,
  parseSettings,
  type Settings,
  type SettingsSnapshot,
} from "../shared/settings.ts"
import { getSettingsJsonPath } from "./config.ts"
import { isNotFound } from "./fs_util.ts"
import { writeTextFileAtomic } from "./storage.ts"

export { DEFAULT_SETTINGS, parseSettings }
export type HtdrSettings = Partial<Settings> & Record<string, unknown>
const lastValid = new Map<string, Settings>()
const writes = new Map<string, Promise<unknown>>()
export class SettingsConflictError extends Error {}
function validateSettings(value: unknown): Settings {
  const settings = parseSettings(value)
  const allSelectors = new Set<string>()
  for (const rule of settings.pruneRules ?? []) {
    for (const selector of rule.selectors) {
      allSelectors.add(selector)
    }
    if (rule.styleCss) {
      try {
        parseCss(rule.styleCss, {
          onParseError: (error) => {
            throw error
          },
        })
      } catch {
        throw new Error(`Invalid style override CSS for ${rule.host}.`)
      }
    }
  }
  for (const selectors of Object.values(settings.pruneSelectors ?? {})) {
    for (const selector of selectors) {
      allSelectors.add(selector)
    }
  }
  for (const selector of allSelectors) {
    try {
      parseCss(selector, { context: "selectorList" })
    } catch {
      throw new Error(`Invalid CSS selector: ${selector}`)
    }
  }

  return settings
}

export async function readSettingsSnapshot(
  archiveDir: string,
  bootstrap = false,
): Promise<SettingsSnapshot> {
  const path = getSettingsJsonPath(resolve(archiveDir))
  let raw: string
  try {
    raw = await readFile(path, "utf8")
  } catch (error) {
    if (!isNotFound(error)) throw error
    if (bootstrap) {
      await mkdir(resolve(archiveDir), { recursive: true })
      // Exclusive creation avoids replacing a file created by an editor concurrently.
      try {
        await writeFile(path, JSON.stringify(DEFAULT_SETTINGS, null, 2) + "\n", { flag: "wx" })
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error
      }
      return readSettingsSnapshot(archiveDir)
    }
    return { settings: structuredClone(DEFAULT_SETTINGS), revision: "missing", warning: null, path }
  }
  const revision = createHash("sha256").update(raw).digest("hex")
  try {
    const settings = validateSettings(JSON.parse(raw))
    lastValid.set(path, structuredClone(settings))
    return { settings, revision, warning: null, path }
  } catch (error) {
    return {
      settings: structuredClone(lastValid.get(path) ?? DEFAULT_SETTINGS),
      revision,
      path,
      warning: `Settings could not be loaded. Using ${lastValid.has(path) ? "the last valid settings" : "defaults"}. ${error instanceof Error ? error.message : "Invalid JSON"}`,
    }
  }
}
export async function loadSettings(archiveDir: string): Promise<Settings> {
  return (await readSettingsSnapshot(archiveDir)).settings
}
export async function saveSettings(
  archiveDir: string,
  settings: HtdrSettings,
  revision?: string,
): Promise<void> {
  const path = getSettingsJsonPath(resolve(archiveDir))
  const previous = writes.get(path) ?? Promise.resolve()
  const next = previous
    .catch(() => {})
    .then(async () => {
      const validated = validateSettings(settings)
      if (revision !== undefined && (await readSettingsSnapshot(archiveDir)).revision !== revision)
        throw new SettingsConflictError(
          "Settings changed on disk. Reload the saved version before saving your draft.",
        )
      await mkdir(resolve(archiveDir), { recursive: true })
      await writeTextFileAtomic(path, JSON.stringify(validated, null, 2) + "\n")
      lastValid.set(path, structuredClone(validated))
    })
  writes.set(path, next)
  try {
    await next
  } finally {
    if (writes.get(path) === next) writes.delete(path)
  }
}
export function watchSettings(archiveDir: string, onChange: () => void): () => void {
  let debounce: ReturnType<typeof setTimeout> | undefined
  let watcher: FSWatcher | undefined
  let identity: string | undefined
  let initial = true
  let stopped = false
  const notify = () => {
    if (stopped) return
    clearTimeout(debounce)
    debounce = setTimeout(onChange, 80)
    debounce.unref()
  }
  const close = () => {
    watcher?.close()
    watcher = undefined
    identity = undefined
  }
  const attach = () => {
    if (stopped) return
    try {
      const directory = statSync(archiveDir)
      if (!directory.isDirectory()) {
        close()
        return
      }
      const nextIdentity = directory.dev + ":" + directory.ino
      if (watcher && identity === nextIdentity) return
      close()
      watcher = watch(archiveDir, { persistent: false }, (_event, filename) => {
        if (!filename || String(filename) === "settings.json") notify()
      })
      identity = nextIdentity
      watcher.on("error", () => {
        close()
        notify()
      })
      if (!initial) notify()
    } catch {
      // Libraries can be absent before setup, or temporarily renamed by the user.
      close()
    } finally {
      initial = false
    }
  }
  attach()
  const retry = setInterval(attach, 1000)
  retry.unref()
  return () => {
    stopped = true
    clearInterval(retry)
    clearTimeout(debounce)
    close()
  }
}
export function isScriptWhitelisted(srcUrl: string, whitelist?: string[]): boolean {
  if (!srcUrl || !whitelist) return false
  return whitelist.some((pattern) => {
    try {
      return new RegExp(pattern, "i").test(srcUrl)
    } catch {
      return false
    }
  })
}
