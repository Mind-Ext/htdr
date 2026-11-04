import { Hono } from "hono"
import { resolve } from "node:path"
import { expandTilde, HTDR_CONNECTOR_USERSCRIPT_NAME, VERSION, WELCOME_DOC_ID } from "../config.ts"
import type { FolderPickResult } from "../fs_util.ts"
import { initializeLibrary, isLibraryInitialized, isSamplePaperPresent } from "../init.ts"
import { readSettingsSnapshot, saveSettings, SettingsConflictError } from "../settings.ts"
import { isValidThemeMode } from "../../ui/tokens.ts"

export interface InitRouterDeps {
  getArchiveDir: () => string
  setArchiveDir: (newArchiveDir: string) => void
  openFolder: (folderPath: string) => Promise<boolean>
  pickFolder: (initialDir?: string) => Promise<FolderPickResult>
  checkOtherDaemon?: (targetDir: string) => Promise<number | null>
}

export function createInitRouter(deps: InitRouterDeps): Hono {
  const router = new Hono()

  // Restrict /api/init endpoints to same-origin / local requests to prevent CSRF and cross-origin drive-by attacks
  router.use("*", async (c, next) => {
    const secFetchSite = c.req.header("sec-fetch-site")
    if (secFetchSite === "cross-site") {
      return c.json({ ok: false, error: "Cross-origin requests to /api/init are forbidden." }, 403)
    }

    const origin = c.req.header("origin")
    if (origin) {
      let originUrl: URL
      try {
        originUrl = new URL(origin)
      } catch {
        return c.json({ ok: false, error: "Invalid Origin header." }, 403)
      }

      const reqHost = c.req.header("host")
      const isLocalhost =
        originUrl.hostname === "localhost" ||
        originUrl.hostname === "127.0.0.1" ||
        originUrl.hostname === "::1" ||
        (reqHost && originUrl.host === reqHost)

      if (!isLocalhost) {
        return c.json(
          { ok: false, error: "Cross-origin requests to /api/init are forbidden." },
          403,
        )
      }
    }

    if (c.req.method === "OPTIONS") {
      return c.body(null, 204)
    }

    await next()
  })

  router.get("/status", async (c) => {
    const archiveDir = deps.getArchiveDir()
    const initialized = await isLibraryInitialized(archiveDir)
    const sampleAvailable = await isSamplePaperPresent(archiveDir)

    return c.json({
      status: "ok",
      version: VERSION,
      archiveDir,
      initialized,
      sampleDocId: WELCOME_DOC_ID,
      sampleAvailable,
      sampleUrl: `/read/${WELCOME_DOC_ID}/`,
      userscriptUrl: `/static/${HTDR_CONNECTOR_USERSCRIPT_NAME}`,
    })
  })

  router.post("/", async (c) => {
    try {
      let body: Record<string, unknown> = {}
      try {
        body = await c.req.json<Record<string, unknown>>()
      } catch {
        // empty body is allowed (uses current archiveDir)
      }

      const rawDir =
        typeof body.archiveDir === "string" ? body.archiveDir.trim() : deps.getArchiveDir()
      if (!rawDir) {
        return c.json({ ok: false, error: "Archive directory path cannot be empty." }, 400)
      }

      const targetDir = resolve(expandTilde(rawDir))
      if (targetDir !== deps.getArchiveDir() && deps.checkOtherDaemon) {
        const otherPort = await deps.checkOtherDaemon(targetDir)
        if (otherPort) {
          return c.json(
            {
              ok: false,
              error: `Another daemon is already active for this library folder on port ${otherPort}.`,
            },
            409,
          )
        }
      }

      const seedSample = typeof body.seedSample === "boolean" ? body.seedSample : undefined
      const saveGlobalPointer =
        typeof body.saveGlobalPointer === "boolean" ? body.saveGlobalPointer : true
      const theme = isValidThemeMode(body.theme) ? body.theme : undefined

      const res = await initializeLibrary(targetDir, { seedSample, saveGlobalPointer, theme })
      deps.setArchiveDir(res.archiveDir)

      return c.json({
        ok: true,
        archiveDir: res.archiveDir,
        initialized: res.initialized,
        createdFiles: res.createdFiles,
        sampleDocId: res.sampleDocId,
        sampleAvailable: res.sampleAvailable,
        sampleUrl: `/read/${WELCOME_DOC_ID}/`,
      })
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : "Failed to initialize library",
        },
        500,
      )
    }
  })

  router.post("/theme", async (c) => {
    let body: Record<string, unknown> = {}
    try {
      body = await c.req.json<Record<string, unknown>>()
    } catch {
      return c.json({ ok: false, error: "Invalid JSON" }, 400)
    }

    const theme = body.theme
    if (!isValidThemeMode(theme)) {
      return c.json(
        { ok: false, error: "Invalid theme mode. Must be light, dark, or system." },
        400,
      )
    }

    const archiveDir =
      typeof body.archiveDir === "string" && body.archiveDir.trim().length > 0
        ? resolve(expandTilde(body.archiveDir))
        : deps.getArchiveDir()

    if (await isLibraryInitialized(archiveDir)) {
      const snapshot = await readSettingsSnapshot(archiveDir)
      if (snapshot.warning)
        return c.json(
          { ok: false, error: "Fix settings.json before changing the theme. " + snapshot.warning },
          409,
        )
      snapshot.settings.theme = theme
      try {
        await saveSettings(archiveDir, snapshot.settings, snapshot.revision)
      } catch (error) {
        if (error instanceof SettingsConflictError)
          return c.json({ ok: false, error: error.message }, 409)
        throw error
      }
    }

    return c.json({ ok: true, theme })
  })

  router.post("/pick-folder", async (c) => {
    let initialDir = deps.getArchiveDir()
    try {
      const body = await c.req.json<Record<string, unknown>>()
      if (typeof body.initialDir === "string" && body.initialDir.trim().length > 0) {
        initialDir = resolve(expandTilde(body.initialDir))
      }
    } catch {
      // ignore empty body
    }

    const picked = await deps.pickFolder(initialDir)
    if (picked.unsupported) {
      return c.json({
        ok: false,
        unsupported: true,
        path: null,
        error: "No native file dialog utility found. Please enter the folder path directly.",
      })
    }

    return c.json({
      ok: true,
      path: picked.path ? resolve(expandTilde(picked.path)) : null,
      cancelled: Boolean(picked.cancelled),
    })
  })

  router.post("/open-folder", async (c) => {
    let targetDir = deps.getArchiveDir()
    try {
      const body = await c.req.json<Record<string, unknown>>()
      if (typeof body.archiveDir === "string" && body.archiveDir.trim().length > 0) {
        targetDir = resolve(expandTilde(body.archiveDir))
      }
    } catch {
      // ignore
    }

    const success = await deps.openFolder(targetDir)
    if (!success) {
      return c.json({ ok: false, error: "Could not open folder" }, 404)
    }
    return c.json({ ok: true, path: targetDir })
  })

  return router
}
