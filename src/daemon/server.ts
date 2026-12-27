import { LIBRARY_CSS } from "../library/styles.ts"
import { SETTINGS_CSS } from "../settings/styles.ts"
import { LibraryIndex } from "./library.ts"
import { createLibraryRouter } from "./routes/library.ts"
import { createSettingsRouter } from "./routes/settings.ts"
import { openSettingsInSystem } from "./fs_util.ts"
import { readSettingsSnapshot, watchSettings } from "./settings.ts"
import { serve } from "@hono/node-server"
import { Hono } from "hono"
import { apiAccessPolicy, hostAccessPolicy } from "./api_access.ts"
import { createReadStream, readdirSync, statSync } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import { createServer } from "node:net"
import { basename, join, resolve, sep } from "node:path"
import { Readable } from "node:stream"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  getDefaultArchiveDir,
  getDocumentDir,
  HTDR_READER_BUNDLE_NAME,
  PORT_SCAN_RANGE,
  resolveDistDir,
  SHARED_ASSETS_DIR_NAME,
  VERSION,
} from "./config.ts"
import {
  discoverActiveDaemon,
  formatHostForUrl,
  probeDaemon,
  type DiscoveredDaemon,
} from "../shared/ports.ts"
import {
  isAddrInUse,
  moveFolderToTrash,
  openFolderInSystem,
  openUrlInSystem,
  pickFolderInSystem,
  type FolderPickResult,
  type TrashResult,
} from "./fs_util.ts"
import { createAnnotationsRouter } from "./routes/annotations.ts"
import { createIngestRouter } from "./routes/ingest.ts"
import { createInitRouter } from "./routes/init.ts"
import { createPruneRouter } from "./routes/prune.ts"
import { cleanupStagingDirectories, IngestionService } from "./ingest_service.ts"
import { injectAnnotationScript } from "./ingest.ts"
import { escapeHtmlAttr } from "./dom_rewrite.ts"
import { READER_LAYOUT_SETTINGS_META, type ReaderLayoutSettings } from "../shared/settings.ts"
import { isLibraryInitialized, isSamplePaperPresent, renderInitPageHtml } from "./init.ts"
import { ensureSharedReaderBundle } from "./cas.ts"
import { requireInitializedLibrary } from "./library_guard.ts"
import { normalizeDocId } from "./normalize.ts"
import {
  getHtdrFaviconDataUrl,
  getHtdrLogoSvg,
  HTDR_FAVICON_COLORS,
  HTDR_PAGE_TITLES,
  LIBRARY_HEADING_ICON_SVG,
  SETTINGS_HEADING_ICON_SVG,
  type HtdrPageFaviconVariant,
} from "../ui/icons.ts"

export interface ServerOptions {
  port?: number
  host?: string
  archiveDir?: string
  openFolder?: (folderPath: string) => Promise<boolean>
  trashFolder?: (folderPath: string) => Promise<TrashResult>
  pickFolder?: (initialDir?: string) => Promise<FolderPickResult>
  openUrl?: (url: string) => Promise<boolean>
  openInitOnStart?: boolean
  openInitOnFirstRun?: boolean
  checkExistingHtdr?: boolean
}

export function getContentType(filePath: string, requestPath: string): string {
  const check = (requestPath + " " + filePath).toLowerCase()
  if (check.includes(".css")) return "text/css; charset=utf-8"
  if (check.includes(".js")) return "text/javascript; charset=utf-8"
  if (check.includes(".json")) return "application/json; charset=utf-8"
  if (check.includes(".svg")) return "image/svg+xml"
  if (check.includes(".png")) return "image/png"
  if (check.includes(".jpg") || check.includes(".jpeg")) return "image/jpeg"
  if (check.includes(".webp")) return "image/webp"
  if (check.includes(".gif")) return "image/gif"
  if (check.includes(".avif")) return "image/avif"
  if (check.includes(".woff2") || check.includes("primer=")) return "font/woff2"
  if (check.includes(".woff")) return "font/woff"
  if (check.includes(".ttf")) return "font/ttf"
  if (check.includes(".otf")) return "font/otf"
  if (check.includes(".mp4")) return "video/mp4"
  if (check.includes(".webm")) return "video/webm"
  if (check.includes(".ogv")) return "video/ogg"
  if (check.includes(".mov")) return "video/quicktime"
  if (check.includes(".mp3")) return "audio/mpeg"
  if (check.includes(".wav")) return "audio/wav"
  if (check.includes(".ogg")) return "audio/ogg"
  if (check.includes(".m4a")) return "audio/mp4"
  if (check.includes(".flac")) return "audio/flac"
  if (check.includes(".aac")) return "audio/aac"
  if (/\.ico(?:[?#\s]|$)/i.test(check)) return "image/x-icon"
  if (check.includes(".html") || check.includes(".htm")) return "text/html; charset=utf-8"
  return "application/octet-stream"
}

export function resolveDocumentAssetFile(
  documentDir: string,
  subPath: string,
  search: string,
): { filePath: string; isHtml: boolean } | null {
  // If subPath is empty or index.html, look for index.html or first .html file
  if (!subPath || subPath === "index.html") {
    const indexPath = join(documentDir, "index.html")
    try {
      if (statSync(indexPath).isFile()) {
        return { filePath: indexPath, isHtml: true }
      }
    } catch {
      try {
        for (const entry of readdirSync(documentDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith(".html")) {
            return { filePath: join(documentDir, entry.name), isHtml: true }
          }
        }
      } catch {
        return null
      }
    }
  }

  const cleanSubPath = subPath
    .replace(/^shared_assets\/shared_assets\//, "shared_assets/")
    .replace(/^assets\/assets\//, "assets/")
    .replace(/^shared_assets\/assets\//, "assets/")

  const candidates = [
    join(documentDir, subPath),
    join(documentDir, cleanSubPath),
    join(documentDir, subPath + search),
    join(documentDir, cleanSubPath + search),
    join(documentDir, subPath + search + ".css"),
    join(documentDir, subPath.replace(/\.css$/, "") + search),
    join(documentDir, subPath.replace(/\.css$/, "") + search + ".css"),
    join(documentDir, decodeURIComponent(subPath)),
    join(documentDir, decodeURIComponent(cleanSubPath)),
    join(documentDir, decodeURIComponent(subPath + search)),
  ]

  for (const candidate of candidates) {
    try {
      const candidateStat = statSync(candidate)
      if (candidateStat.isFile()) {
        return {
          filePath: candidate,
          isHtml: candidate.endsWith(".html") || subPath.endsWith(".html"),
        }
      }
    } catch {
      // try next candidate
    }
  }

  return null
}

/**
 * Serves static files from an arbitrary directory on disk without CWD or cross-drive issues.
 * Rejects any path traversal attempts escaping rootDir.
 */
async function serveStaticFromDir(rootDir: string, relSubPath: string): Promise<Response | null> {
  const cleanRel = relSubPath.replace(/^\/+/, "")
  if (!cleanRel) return null

  const absRoot = resolve(rootDir)
  let decodedRel = cleanRel
  try {
    decodedRel = decodeURIComponent(cleanRel)
  } catch {
    // ignore malformed URI component
  }

  const candidatePath = resolve(absRoot, decodedRel)
  if (!candidatePath.startsWith(absRoot + sep)) {
    return null
  }

  try {
    const fileStat = await stat(candidatePath)
    if (!fileStat.isFile()) return null
    const bytes = await readFile(candidatePath)
    const contentType = getContentType(candidatePath, cleanRel)
    const headers: Record<string, string> = {
      "Content-Type": contentType,
    }
    if (basename(candidatePath) === HTDR_READER_BUNDLE_NAME) {
      headers["Cache-Control"] = "no-cache"
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers,
    })
  } catch {
    return null
  }
}

export function createApp(options?: {
  archiveDir?: string
  host?: string
  port?: number
  onArchiveDirChange?: (archiveDir: string) => void
  ingestService?: IngestionService
  openFolder?: (folderPath: string) => Promise<boolean>
  trashFolder?: (folderPath: string) => Promise<TrashResult>
  pickFolder?: (initialDir?: string) => Promise<FolderPickResult>
}): Hono {
  const app = new Hono()
  let archiveDir = resolve(options?.archiveDir ?? getDefaultArchiveDir())
  let libraryIndex = new LibraryIndex(archiveDir)
  const openFolder = options?.openFolder ?? openFolderInSystem
  const trashFolder = options?.trashFolder ?? moveFolderToTrash
  const pickFolder = options?.pickFolder ?? pickFolderInSystem
  let ingestService =
    options?.ingestService ??
    new IngestionService({
      archiveDir,
      host: options?.host,
      port: options?.port,
    })

  const setArchiveDir = (newArchiveDir: string) => {
    const resolvedNext = resolve(newArchiveDir)
    if (resolvedNext !== archiveDir) {
      archiveDir = resolvedNext
      libraryIndex = new LibraryIndex(archiveDir)
      options?.onArchiveDirChange?.(resolvedNext)
      ingestService = new IngestionService({
        archiveDir: resolvedNext,
        host: options?.host,
        port: options?.port,
      })
      ensureSharedReaderBundle(resolvedNext, true).catch(() => {})
      cleanupStagingDirectories(resolvedNext).catch(() => {})
    }
  }

  // Validate hosts on pages and assets too, so DNS rebinding cannot bypass the API boundary.
  app.use("*", hostAccessPolicy(options?.host))
  // Enforce the API browser boundary before setup guards and route handlers.
  app.use("/api/*", apiAccessPolicy())

  const requireLibrary = requireInitializedLibrary(() => archiveDir)
  app.use(
    "/api/*",
    requireInitializedLibrary(
      () => archiveDir,
      (path) => path === "/api/health" || path === "/api/init" || path.startsWith("/api/init/"),
    ),
  )
  app.use("/read/*", requireLibrary)
  app.use(`/${SHARED_ASSETS_DIR_NAME}/*`, requireLibrary)

  app.use("/api/*", async (c, next) => {
    const index = libraryIndex
    await next()
    if (!c.res.ok) return
    const refresh = (work: Promise<void>) => {
      void work.catch((error: unknown) =>
        console.warn("[htdr] Library index refresh failed; use Rescan:", error),
      )
    }
    if (c.req.path === "/api/ingest" && c.req.method === "POST") {
      const result = (await c.res.clone().json()) as { docId?: string }
      if (result.docId) refresh(index.update(result.docId))
    } else if (
      c.req.path.startsWith("/api/annotations/") &&
      ["PUT", "DELETE"].includes(c.req.method)
    ) {
      const result = (await c.res.clone().json()) as { docId?: string }
      if (result.docId) refresh(index.updateAnnotations(result.docId))
    } else if (c.req.path === "/api/init" && c.req.method === "POST" && index === libraryIndex) {
      refresh(index.rescan())
    }
  })

  // 2. Health check
  app.get("/api/health", (c) => {
    return c.json({
      status: "ok",
      service: "htdr",
      version: VERSION,
      archiveDir,
      libraryDir: archiveDir,
    })
  })

  // 3. Mount Onboarding / Init API (/api/init)
  app.route(
    "/api/init",
    createInitRouter({
      getArchiveDir: () => archiveDir,
      setArchiveDir,
      openFolder,
      pickFolder,
      checkOtherDaemon: async (targetDir: string) => {
        try {
          const discovered = await discoverActiveDaemon({
            archiveDir: targetDir,
            host: options?.host,
          })
          if (discovered && discovered.port !== (options?.port ?? DEFAULT_PORT)) {
            return discovered.port
          }
        } catch {
          // ignore probe error
        }
        return null
      },
    }),
  )

  app.route(
    "/api/settings",
    createSettingsRouter(() => archiveDir, openSettingsInSystem),
  )
  app.get("/settings", async (c) => {
    if (!(await isLibraryInitialized(archiveDir))) return c.redirect("/init")
    return c.html(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>htdr: settings</title><link rel="icon" href="/favicon.svg?page=settings"><style id="settings-styles">${SETTINGS_CSS}</style></head><body><div id="settings-root"><main><div class="heading"><div><h1>${SETTINGS_HEADING_ICON_SVG}Settings</h1></div></div></main></div><noscript>Enable JavaScript to use the settings page, or edit settings.json directly.</noscript><script src="/static/htdr-settings.js"></script></body></html>`,
    )
  })

  // 4. Mount Annotations API
  app.route(
    "/api/annotations",
    createAnnotationsRouter(() => archiveDir),
  )

  // 5. Mount Ingestion API (/api/preflight, /api/ingest)
  app.route(
    "/api",
    createIngestRouter(() => ingestService),
  )

  app.get("/api/documents/lookup", async (c) => {
    c.header("Cache-Control", "no-store")
    const url = c.req.query("url")?.trim()
    if (!url) return c.json({ error: "A source URL is required." }, 400)

    let docId: string
    try {
      docId = await normalizeDocId(url)
    } catch {
      return c.json({ error: "Invalid source URL." }, 400)
    }

    const documentDir = getDocumentDir(archiveDir, docId)
    const found = resolveDocumentAssetFile(documentDir, "", "")?.isHtml
    return c.json({ readerPath: found ? `/read/${encodeURIComponent(docId)}/` : null })
  })

  // 6. Mount Prune API (/api/prune)
  app.route(
    "/api/prune",
    createPruneRouter(
      () => archiveDir,
      () => ingestService,
    ),
  )

  app.route(
    "/api/library",
    createLibraryRouter({
      getArchiveDir: () => archiveDir,
      getIndex: () => libraryIndex,
      openFolder,
      trashFolder,
    }),
  )

  // 8. Serve internal static assets (/static/*)
  const staticFilesRoot = resolveDistDir()

  app.get("/static/*", async (c) => {
    const url = new URL(c.req.url)
    const subPath = url.pathname.replace(/^\/static\/?/, "")
    const res = await serveStaticFromDir(staticFilesRoot, subPath)
    return res ?? c.text("Not Found", 404)
  })

  // 9. Dynamic HTML injection & static serving for archived documents (/read/*)
  app.get("/read/:docId", (c) => {
    const docId = c.req.param("docId")
    return c.redirect(`/read/${docId}/`, 301)
  })

  app.get("/read/:docId/*", async (c) => {
    const docId = c.req.param("docId")
    const url = new URL(c.req.url)
    const subPath = url.pathname.replace(/^\/read\/[^/]+\/?/, "")
    const documentDir = getDocumentDir(archiveDir, docId)

    const resolved = resolveDocumentAssetFile(documentDir, subPath, url.search)
    if (!resolved) {
      return c.text("File not found", 404)
    }

    if (resolved.isHtml) {
      const [rawHtml, snapshot] = await Promise.all([
        readFile(resolved.filePath, "utf8"),
        readSettingsSnapshot(archiveDir).catch(() => null),
      ])
      const injectedHtml = injectAnnotationScript(rawHtml, { docId })
      if (!snapshot) return c.html(injectedHtml)
      const { styleOverrideMode, pruneRules } = snapshot.settings
      const layoutSettings: ReaderLayoutSettings = {
        styleOverrideMode,
        pruneRules: pruneRules
          .filter((rule) => (rule.isDefault || rule.styleCss) && rule.styleEnabled !== false)
          .map(({ host, isDefault, styleCss }) => ({ host, isDefault, styleCss })),
      }
      const content = escapeHtmlAttr(JSON.stringify(layoutSettings))
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
      const meta = `<meta name="${READER_LAYOUT_SETTINGS_META}" content="${content}" data-htdr-injected="true">`
      const head = /<head\b[^>]*>/i
      return c.html(
        head.test(injectedHtml)
          ? injectedHtml.replace(head, (opening) => `${opening}\n${meta}`)
          : `${injectedHtml}\n${meta}`,
      )
    }

    const fileStat = await stat(resolved.filePath)
    const contentType = getContentType(resolved.filePath, subPath)
    const total = fileStat.size
    const rangeHeader = c.req.header("range")
    if (rangeHeader) {
      const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i)
      if (match && (match[1] !== "" || match[2] !== "")) {
        const start =
          match[1] === ""
            ? Math.max(0, total - Number.parseInt(match[2], 10))
            : Number.parseInt(match[1], 10)
        const end =
          match[1] === "" || match[2] === ""
            ? total - 1
            : Math.min(Number.parseInt(match[2], 10), total - 1)
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          start >= total ||
          start > end
        ) {
          return new Response(null, {
            status: 416,
            headers: {
              "Content-Range": `bytes */${total}`,
            },
          })
        }
        const stream = Readable.toWeb(
          createReadStream(resolved.filePath, { start, end }),
        ) as unknown as ReadableStream
        return new Response(stream, {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Content-Length": String(end - start + 1),
            "Accept-Ranges": "bytes",
          },
        })
      }
    }
    const stream = Readable.toWeb(createReadStream(resolved.filePath)) as unknown as ReadableStream
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Content-Length": String(total),
      "Accept-Ranges": "bytes",
    }
    if (basename(resolved.filePath) === HTDR_READER_BUNDLE_NAME) {
      headers["Cache-Control"] = "no-cache"
    }
    return new Response(stream, {
      status: 200,
      headers,
    })
  })

  // 10. Serve central shared assets (/shared_assets/*)
  app.get(`/${SHARED_ASSETS_DIR_NAME}/*`, async (c) => {
    const url = new URL(c.req.url)
    const subPath = url.pathname.replace(new RegExp(`^\\/${SHARED_ASSETS_DIR_NAME}\\/?`), "")
    const sharedAssetsRoot = join(archiveDir, SHARED_ASSETS_DIR_NAME)
    const res = await serveStaticFromDir(sharedAssetsRoot, subPath)
    return res ?? c.text("Not Found", 404)
  })

  // 11. Standalone SVG Favicon & Web Pages (/, /init)
  app.get("/favicon.svg", (c) => {
    const pageParam = c.req.query("page")
    const variant: HtdrPageFaviconVariant =
      pageParam === "settings" || pageParam === "init" ? pageParam : "library"
    return c.body(getHtdrLogoSvg(HTDR_FAVICON_COLORS[variant]), 200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
    })
  })

  app.get("/init", async (c) => {
    const reqUrl = new URL(c.req.url)
    const fallbackUrl = `http://${formatHostForUrl(options?.host ?? DEFAULT_HOST)}:${options?.port ?? DEFAULT_PORT}`
    const serverUrl = reqUrl.origin && reqUrl.origin !== "null" ? reqUrl.origin : fallbackUrl

    const initialized = await isLibraryInitialized(archiveDir)
    const sampleAvailable = await isSamplePaperPresent(archiveDir)

    const html = await renderInitPageHtml({
      archiveDir,
      serverUrl,
      initialized,
      sampleAvailable,
    })
    return c.html(html)
  })

  app.get("/library", (c) => c.redirect("/"))
  app.get("/", async (c) => {
    if (!(await isLibraryInitialized(archiveDir))) return c.redirect("/init")
    return c.html(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${HTDR_PAGE_TITLES.library}</title><link rel="icon" href="${getHtdrFaviconDataUrl("library")}"><style id="library-styles">${LIBRARY_CSS}</style></head><body><div id="library-root"><main><div class="heading"><h1>${LIBRARY_HEADING_ICON_SVG}Library</h1></div></main></div><noscript>Enable JavaScript to search your library.</noscript><script src="/static/htdr-library.js"></script></body></html>`,
    )
  })

  return app
}

export class HtdrAlreadyRunningError extends Error {
  readonly url: string
  readonly archiveDir?: string

  constructor(url: string, archiveDir?: string) {
    super(`htdr is already running on ${url}`)
    this.name = "HtdrAlreadyRunningError"
    this.url = url
    this.archiveDir = archiveDir
  }
}

export type HtdrInstanceInfo = DiscoveredDaemon
export { formatHostForUrl } from "../shared/ports.ts"

export interface FindPortOptions {
  maxAttempts?: number
  checkExistingHtdr?: boolean
  archiveDir?: string
  timeoutMs?: number
}

/**
 * Probes a candidate host:port to determine if an active htdr daemon is running.
 */
export async function probeHtdrInstance(
  host: string,
  port: number,
  timeoutMs = 300,
): Promise<HtdrInstanceInfo | null> {
  return probeDaemon(host, port, { timeoutMs })
}

/**
 * Checks whether an active htdr daemon is responding at host:port.
 */
export async function isHtdrRunning(host: string, port: number, timeoutMs = 300): Promise<boolean> {
  const info = await probeHtdrInstance(host, port, timeoutMs)
  return info !== null
}

/**
 * Probes for an available port starting from startPort.
 * If an active htdr instance serving the same archiveDir is found, halts and throws HtdrAlreadyRunningError.
 */
export async function findAvailablePort(
  startPort = DEFAULT_PORT,
  host = DEFAULT_HOST,
  optionsOrMaxAttempts: FindPortOptions | number = PORT_SCAN_RANGE,
  legacyCheckExisting = true,
): Promise<number> {
  const options: FindPortOptions =
    typeof optionsOrMaxAttempts === "number"
      ? { maxAttempts: optionsOrMaxAttempts, checkExistingHtdr: legacyCheckExisting }
      : optionsOrMaxAttempts

  const maxAttempts = options.maxAttempts ?? PORT_SCAN_RANGE
  const checkExistingHtdr = options.checkExistingHtdr ?? true
  const targetArchiveDir = options.archiveDir ? resolve(options.archiveDir) : undefined
  const timeoutMs = options.timeoutMs ?? 300

  // 1. If checkExistingHtdr is enabled, discover if htdr is already running in the scan range
  if (checkExistingHtdr) {
    const existing = await discoverActiveDaemon({
      host,
      startPort,
      scanRange: maxAttempts,
      archiveDir: targetArchiveDir,
      matchArchiveDir: (candidate, target) => {
        if (!target) return true
        if (!candidate) return false
        return resolve(candidate) === resolve(target)
      },
      timeoutMs,
    })
    if (existing) {
      throw new HtdrAlreadyRunningError(existing.url, existing.archiveDir)
    }
  }

  // 2. Scan sequentially for the first available port
  for (let i = 0; i < maxAttempts; i++) {
    const port = startPort + i
    const available = await new Promise<boolean>((resolvePort, rejectPort) => {
      const probe = createServer()
      probe.once("error", (err) => {
        if (isAddrInUse(err)) {
          resolvePort(false)
        } else {
          rejectPort(err)
        }
      })
      probe.once("listening", () => {
        probe.close(() => resolvePort(true))
      })
      probe.listen(port, host)
    })
    if (available) {
      return port
    }
  }

  throw new Error(
    `Could not find an available port in range ${startPort}-${startPort + maxAttempts - 1}`,
  )
}

/**
 * Starts the htdr HTTP daemon.
 */
export async function startServer(options?: ServerOptions) {
  const host = options?.host ?? DEFAULT_HOST
  const envBase = process.env.HTDR_PORT_BASE
    ? Number.parseInt(process.env.HTDR_PORT_BASE, 10)
    : undefined
  const targetPort = options?.port ?? (!Number.isNaN(envBase) && envBase ? envBase : DEFAULT_PORT)
  const archiveDir = resolve(options?.archiveDir ?? getDefaultArchiveDir())
  const checkExistingHtdr = options?.checkExistingHtdr ?? true

  const port = await findAvailablePort(targetPort, host, {
    maxAttempts: PORT_SCAN_RANGE,
    checkExistingHtdr,
    archiveDir,
  })
  if (port !== targetPort) {
    console.warn(`[htdr] Port ${targetPort} is occupied. Falling back to port ${port}.`)
  }

  let stopSettingsWatch: (() => void) | undefined
  const watchArchiveSettings = (path: string) => {
    stopSettingsWatch?.()
    void readSettingsSnapshot(path, true).catch(() => {})
    stopSettingsWatch = watchSettings(path, () => {
      void readSettingsSnapshot(path).catch(() => {})
    })
  }
  const app = createApp({
    onArchiveDirChange: watchArchiveSettings,
    archiveDir,
    host,
    port,
    openFolder: options?.openFolder,
    trashFolder: options?.trashFolder,
    pickFolder: options?.pickFolder,
  })

  const alreadyInitialized = await isLibraryInitialized(archiveDir)

  if (alreadyInitialized) {
    await readSettingsSnapshot(archiveDir, true)
    watchArchiveSettings(archiveDir)
    // Ensure latest compiled dist/htdr-reader.js is synced to shared_assets/htdr-reader.js on disk
    ensureSharedReaderBundle(archiveDir, true).catch((err) => {
      console.warn("[htdr] Could not refresh shared_assets/htdr-reader.js:", err)
    })

    cleanupStagingDirectories(archiveDir)
      .then((count) => {
        if (count > 0) {
          console.log(`[htdr] Cleaned up ${count} orphaned staging/trash directories.`)
        }
      })
      .catch(() => {})
  }

  const urlHost = formatHostForUrl(host)
  const baseUrl = `http://${urlHost}:${port}`
  console.log(`[htdr] Daemon active at ${baseUrl}`)
  console.log(`[htdr] Archive path: ${archiveDir}`)

  const openUrl = options?.openUrl ?? openUrlInSystem
  const shouldOpenInit =
    Boolean(options?.openInitOnStart) ||
    (Boolean(options?.openInitOnFirstRun) && !alreadyInitialized)

  const server = serve(
    {
      fetch: app.fetch,
      port,
      hostname: host,
    },
    (info) => {
      const listenHost = formatHostForUrl(info.address || host)
      const listenUrl = `http://${listenHost}:${info.port}`
      console.log(`[htdr] Listening on ${listenUrl}/`)
      if (shouldOpenInit) {
        const initUrl = `${listenUrl}/init`
        console.log(`[htdr] Opening onboarding page at ${initUrl}`)
        openUrl(initUrl).catch(() => {})
      }
    },
  )

  server.on("close", () => stopSettingsWatch?.())
  return { server, port, host, archiveDir }
}
