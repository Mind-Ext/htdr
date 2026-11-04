import { Hono } from "hono"
import { streamSSE } from "hono/streaming"
import { isLibraryInitialized } from "../init.ts"
import {
  parseSettings,
  readSettingsSnapshot,
  saveSettings,
  SettingsConflictError,
  watchSettings,
} from "../settings.ts"

export function createSettingsRouter(
  getArchiveDir: () => string,
  openFile: (path: string) => Promise<boolean>,
): Hono {
  const router = new Hono()
  router.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store")
    if (c.req.method !== "GET") {
      const origin = c.req.header("origin")
      if (
        c.req.header("sec-fetch-site") === "cross-site" ||
        (origin && origin !== new URL(c.req.url).origin)
      )
        return c.json({ error: "Settings changes require a same-origin request." }, 403)
    }
    await next()
  })
  router.get("/", async (c) => c.json(await readSettingsSnapshot(getArchiveDir())))
  router.put("/", async (c) => {
    if (!(await isLibraryInitialized(getArchiveDir())))
      return c.json({ error: "Initialize the library from Setup before saving settings." }, 409)
    try {
      const settings = parseSettings(await c.req.json())
      await saveSettings(getArchiveDir(), settings, c.req.header("if-match"))
      return c.json(await readSettingsSnapshot(getArchiveDir()))
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : "Could not save settings." },
        error instanceof SettingsConflictError
          ? 409
          : error instanceof SyntaxError || (error instanceof Error && !("code" in error))
            ? 400
            : 500,
      )
    }
  })
  router.post("/open", async (c) => {
    if (!(await isLibraryInitialized(getArchiveDir())))
      return c.json({ error: "Initialize the library from Setup before opening settings." }, 409)
    const snapshot = await readSettingsSnapshot(getArchiveDir(), true)
    return (await openFile(snapshot.path))
      ? c.json({ ok: true })
      : c.json({ error: "Could not open settings.json in the default application." }, 500)
  })
  router.post("/test-regex", async (c) => {
    try {
      const body = await c.req.json<{ patterns: string[]; url: string }>()
      if (
        typeof body.url !== "string" ||
        !Array.isArray(body.patterns) ||
        body.patterns.some((p) => typeof p !== "string" || !p.trim() || p.length > 1000)
      )
        throw new Error("Provide a URL and regex patterns.")
      const matches = body.patterns.map((pattern) => ({
        pattern,
        matches: new RegExp(pattern, "i").test(body.url),
      }))
      return c.json({ matches, allowed: matches.some((m) => m.matches) })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : "Invalid regex request." },
        400,
      )
    }
  })
  router.get("/events", async (c) => {
    const archiveDir = getArchiveDir()
    return streamSSE(c, async (stream) => {
      let previous = ""
      let pending = Promise.resolve()
      const send = () => {
        pending = pending
          .then(async () => {
            if (stream.aborted || stream.closed) return
            const snapshot = await readSettingsSnapshot(getArchiveDir())
            const fingerprint = snapshot.path + snapshot.revision + snapshot.warning
            if (fingerprint !== previous) {
              previous = fingerprint
              await stream.writeSSE({ event: "settings", data: JSON.stringify(snapshot) })
            }
          })
          .catch(() => {})
      }
      let watchedDir = archiveDir
      let stop = watchSettings(watchedDir, send)
      const timer = setInterval(() => {
        if (watchedDir !== getArchiveDir()) {
          stop()
          watchedDir = getArchiveDir()
          stop = watchSettings(watchedDir, send)
        }
        send()
        void stream.writeSSE({ event: "heartbeat", data: "" }).catch(() => {})
      }, 15000)
      timer.unref()
      try {
        send()
        await new Promise<void>((resolve) => stream.onAbort(resolve))
      } finally {
        clearInterval(timer)
        stop()
      }
    })
  })
  return router
}
