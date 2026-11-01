import { serve } from "@hono/node-server"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { readdirSync, statSync } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import { createServer } from "node:net"
import { join, resolve, sep } from "node:path"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  getDefaultArchiveDir,
  getDocumentDir,
  resolveDistDir,
  SHARED_ASSETS_DIR_NAME,
  VERSION,
} from "./config.ts"
import { isAddrInUse, openFolderInSystem } from "./fs_util.ts"
import { createAnnotationsRouter } from "./routes/annotations.ts"
import { createIngestRouter } from "./routes/ingest.ts"
import { createPruneRouter } from "./routes/prune.ts"
import { cleanupStagingDirectories, IngestionService } from "./ingest_service.ts"
import { injectAnnotationScript } from "./ingest.ts"
import { ensureSharedReaderBundle } from "./cas.ts"

export interface ServerOptions {
  port?: number
  host?: string
  archiveDir?: string
  openFolder?: (folderPath: string) => Promise<boolean>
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
  if (check.includes(".woff2") || check.includes("primer=")) return "font/woff2"
  if (check.includes(".woff")) return "font/woff"
  if (check.includes(".ttf")) return "font/ttf"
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
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Access-Control-Allow-Origin": "*",
      },
    })
  } catch {
    return null
  }
}

export function createApp(options?: {
  archiveDir?: string
  host?: string
  port?: number
  ingestService?: IngestionService
  openFolder?: (folderPath: string) => Promise<boolean>
}): Hono {
  const app = new Hono()
  const archiveDir = options?.archiveDir ?? getDefaultArchiveDir()
  const openFolder = options?.openFolder ?? openFolderInSystem
  const ingestService =
    options?.ingestService ??
    new IngestionService({
      archiveDir,
      host: options?.host,
      port: options?.port,
    })

  // 1. Enable CORS for all routes
  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
    }),
  )

  // 2. Health check
  app.get("/api/health", (c) => {
    return c.json({ status: "ok", service: "htdr", version: VERSION, archiveDir })
  })

  // 3. Mount Annotations API
  app.route(
    "/api/annotations",
    createAnnotationsRouter(() => archiveDir),
  )

  // 4. Mount Ingestion API (/api/preflight, /api/ingest)
  app.route(
    "/api",
    createIngestRouter(() => ingestService),
  )

  // 5. Mount Prune API (/api/prune)
  app.route(
    "/api/prune",
    createPruneRouter(
      () => archiveDir,
      () => ingestService,
    ),
  )

  // 6. Mount Library folder opening API (/api/library/:docId/open)
  app.post("/api/library/:docId/open", async (c) => {
    const docId = c.req.param("docId")
    const docDir = getDocumentDir(archiveDir, docId)
    const success = await openFolder(docDir)
    if (!success) {
      return c.json({ ok: false, error: "Could not open folder" }, 404)
    }
    return c.json({ ok: true, path: docDir })
  })

  // 6. Serve internal static assets (/static/*)
  const staticFilesRoot = resolveDistDir()

  app.get("/static/*", async (c) => {
    const url = new URL(c.req.url)
    const subPath = url.pathname.replace(/^\/static\/?/, "")
    const res = await serveStaticFromDir(staticFilesRoot, subPath)
    return res ?? c.text("Not Found", 404)
  })

  // 6. Dynamic HTML injection & static serving for archived documents (/read/*)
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
      const rawHtml = await readFile(resolved.filePath, "utf8")
      const injectedHtml = injectAnnotationScript(rawHtml, { docId })
      return c.html(injectedHtml)
    }

    const fileBytes = await readFile(resolved.filePath)
    const contentType = getContentType(resolved.filePath, subPath)
    return new Response(new Uint8Array(fileBytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Access-Control-Allow-Origin": "*",
      },
    })
  })

  // 7. Serve central shared assets (/.shared_assets/*)
  const sharedAssetsRoot = join(archiveDir, SHARED_ASSETS_DIR_NAME)
  app.get(`/${SHARED_ASSETS_DIR_NAME}/*`, async (c) => {
    const url = new URL(c.req.url)
    const subPath = url.pathname.replace(new RegExp(`^\\/${SHARED_ASSETS_DIR_NAME}\\/?`), "")
    const res = await serveStaticFromDir(sharedAssetsRoot, subPath)
    return res ?? c.text("Not Found", 404)
  })

  // 8. Root redirect / welcome
  app.get("/", (c) => {
    return c.html(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>htdr — Local Document Workspace</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 800px; margin: 40px auto; padding: 0 20px; line-height: 1.6; color: #18181b; }
    h1 { color: #09090b; }
    code { background: #f4f4f5; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
  </style>
</head>
<body>
  <h1>htdr — Local Document Workspace</h1>
  <p>Ingestion and reading daemon is active.</p>
  <p>Archive directory: <code>${archiveDir}</code></p>
  <p>Documents are served at <code>/read/&lt;doc-id&gt;/</code></p>
</body>
</html>`)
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

export interface HtdrInstanceInfo {
  running: boolean
  url: string
  archiveDir?: string
  version?: string
}

export interface FindPortOptions {
  maxAttempts?: number
  checkExistingHtdr?: boolean
  archiveDir?: string
  timeoutMs?: number
}

/**
 * Normalizes host strings into valid URL host components (e.g. bracket IPv6 addresses, map 0.0.0.0 to 127.0.0.1).
 * Note: mapping '::' to '[::1]' targets IPv6 loopback; if a service is bound to IPv4 127.0.0.1 only, dual-stack
 * probing may need explicit host targeting.
 */
export function formatHostForUrl(host: string): string {
  if (host === "0.0.0.0") return "127.0.0.1"
  if (host === "::") return "[::1]"
  if (host.includes(":") && !host.startsWith("[")) return `[${host}]`
  return host
}

/**
 * Probes a candidate host:port to determine if an active htdr daemon is running.
 * Verifies that the endpoint responds on /api/health with service: "htdr" (or valid htdr health payload).
 */
export async function probeHtdrInstance(
  host: string,
  port: number,
  timeoutMs = 300,
): Promise<HtdrInstanceInfo | null> {
  const urlHost = formatHostForUrl(host)
  const url = `http://${urlHost}:${port}`
  try {
    const res = await fetch(`${url}/api/health`, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    const data = (await res.json()) as {
      status?: string
      service?: string
      version?: string
      archiveDir?: string
    }
    const isHtdr =
      data?.service === "htdr" || (data?.status === "ok" && typeof data?.archiveDir === "string")
    if (!isHtdr) return null

    return {
      running: true,
      url,
      archiveDir: data.archiveDir,
      version: data.version,
    }
  } catch {
    return null
  }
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
  startPort: number,
  host: string,
  optionsOrMaxAttempts: FindPortOptions | number = 10,
  legacyCheckExisting = true,
): Promise<number> {
  const options: FindPortOptions =
    typeof optionsOrMaxAttempts === "number"
      ? { maxAttempts: optionsOrMaxAttempts, checkExistingHtdr: legacyCheckExisting }
      : optionsOrMaxAttempts

  const maxAttempts = options.maxAttempts ?? 10
  const checkExistingHtdr = options.checkExistingHtdr ?? true
  const targetArchiveDir = options.archiveDir ? resolve(options.archiveDir) : undefined
  const timeoutMs = options.timeoutMs ?? 300

  // 1. If checkExistingHtdr is enabled, probe candidate fallback ports (startPort..startPort + maxAttempts - 1)
  // concurrently to detect if htdr is already running for the target archiveDir.
  if (checkExistingHtdr) {
    const candidatePorts = Array.from({ length: maxAttempts }, (_, i) => startPort + i)
    const probeResults = await Promise.all(
      candidatePorts.map((p) => probeHtdrInstance(host, p, timeoutMs)),
    )
    for (const info of probeResults) {
      if (info) {
        // If an archiveDir was specified, compare resolved paths; if different, allow separate daemon
        if (targetArchiveDir && info.archiveDir) {
          if (resolve(info.archiveDir) === targetArchiveDir) {
            throw new HtdrAlreadyRunningError(info.url, info.archiveDir)
          }
        } else {
          throw new HtdrAlreadyRunningError(info.url, info.archiveDir)
        }
      }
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
  const targetPort = options?.port ?? DEFAULT_PORT
  const archiveDir = options?.archiveDir ?? getDefaultArchiveDir()
  const checkExistingHtdr = options?.checkExistingHtdr ?? true

  const port = await findAvailablePort(targetPort, host, {
    maxAttempts: 10,
    checkExistingHtdr,
    archiveDir,
  })
  if (port !== targetPort) {
    console.warn(`[htdr] Port ${targetPort} is occupied. Falling back to port ${port}.`)
  }

  const app = createApp({ archiveDir, host, port, openFolder: options?.openFolder })

  // Ensure latest compiled dist/htdr-reader.js is synced to .shared_assets/htdr-reader.js on disk
  ensureSharedReaderBundle(archiveDir, true).catch((err) => {
    console.warn("[htdr] Could not refresh .shared_assets/htdr-reader.js:", err)
  })

  cleanupStagingDirectories(archiveDir)
    .then((count) => {
      if (count > 0) {
        console.log(`[htdr] Cleaned up ${count} orphaned staging/trash directories.`)
      }
    })
    .catch(() => {})

  const urlHost = formatHostForUrl(host)
  console.log(`[htdr] Daemon active at http://${urlHost}:${port}`)
  console.log(`[htdr] Archive path: ${archiveDir}`)

  const server = serve(
    {
      fetch: app.fetch,
      port,
      hostname: host,
    },
    (info) => {
      const listenHost = formatHostForUrl(info.address || host)
      console.log(`[htdr] Listening on http://${listenHost}:${info.port}/`)
    },
  )

  return { server, port, host, archiveDir }
}
