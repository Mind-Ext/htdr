import { Hono } from "@hono/hono"
import { cors } from "@hono/hono/cors"
import { serveStatic } from "@hono/hono/deno"
import { fromFileUrl, join } from "@std/path"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  getDefaultArchiveDir,
  getPaperDir,
  SHARED_ASSETS_DIR_NAME,
} from "./config.ts"
import { createAnnotationsRouter } from "./routes/annotations.ts"
import { injectAnnotationScript } from "./core/annotator.ts"

export interface ServerOptions {
  port?: number
  host?: string
  archiveDir?: string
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

export function resolvePaperAssetFile(
  paperDir: string,
  subPath: string,
  search: string,
): { filePath: string; isHtml: boolean } | null {
  // If subPath is empty or index.html, look for index.html or first .html file
  if (!subPath || subPath === "index.html") {
    const indexPath = join(paperDir, "index.html")
    try {
      if (Deno.statSync(indexPath).isFile) {
        return { filePath: indexPath, isHtml: true }
      }
    } catch {
      try {
        for (const entry of Deno.readDirSync(paperDir)) {
          if (entry.isFile && entry.name.endsWith(".html")) {
            return { filePath: join(paperDir, entry.name), isHtml: true }
          }
        }
      } catch {
        return null
      }
    }
  }

  const candidates = [
    join(paperDir, subPath),
    join(paperDir, subPath + search),
    join(paperDir, subPath + search + ".css"),
    join(paperDir, subPath.replace(/\.css$/, "") + search),
    join(paperDir, subPath.replace(/\.css$/, "") + search + ".css"),
    join(paperDir, decodeURIComponent(subPath)),
    join(paperDir, decodeURIComponent(subPath + search)),
  ]

  for (const candidate of candidates) {
    try {
      const stat = Deno.statSync(candidate)
      if (stat.isFile) {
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

export function createApp(options?: { archiveDir?: string }): Hono {
  const app = new Hono()
  const archiveDir = options?.archiveDir ?? getDefaultArchiveDir()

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
    return c.json({ status: "ok", archiveDir })
  })

  // 3. Mount Annotations API
  app.route("/api/annotations", createAnnotationsRouter(() => archiveDir))

  // 4. Serve internal static assets (/static/*)
  const currentModuleDir = fromFileUrl(new URL(".", import.meta.url))
  const staticFilesRoot = join(currentModuleDir, "static")

  app.use(
    "/static/*",
    serveStatic({
      root: staticFilesRoot,
      rewriteRequestPath: (path) => path.replace(/^\/static/, ""),
    }),
  )

  // 5. Dynamic HTML injection & static serving for archived papers (/papers/*)
  app.get("/papers/:paperId", (c) => {
    const paperId = c.req.param("paperId")
    return c.redirect(`/papers/${paperId}/`, 301)
  })

  app.get("/papers/:paperId/*", async (c) => {
    const paperId = c.req.param("paperId")
    const url = new URL(c.req.url)
    const subPath = url.pathname.replace(new RegExp(`^/papers/${paperId}/?`), "")
    const paperDir = getPaperDir(archiveDir, paperId)

    const resolved = resolvePaperAssetFile(paperDir, subPath, url.search)
    if (!resolved) {
      return c.text("File not found", 404)
    }

    if (resolved.isHtml) {
      const rawHtml = await Deno.readTextFile(resolved.filePath)
      const injectedHtml = injectAnnotationScript(rawHtml, { paperId })
      return c.html(injectedHtml)
    }

    const fileBytes = await Deno.readFile(resolved.filePath)
    const contentType = getContentType(resolved.filePath, subPath)
    return new Response(fileBytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Access-Control-Allow-Origin": "*",
      },
    })
  })

  // 6. Serve central shared assets (/.shared_assets/*)
  const sharedAssetsRoot = join(archiveDir, SHARED_ASSETS_DIR_NAME)
  app.use(
    `/${SHARED_ASSETS_DIR_NAME}/*`,
    serveStatic({
      root: sharedAssetsRoot,
      rewriteRequestPath: (path) => path.replace(new RegExp(`^\\/${SHARED_ASSETS_DIR_NAME}`), ""),
    }),
  )

  // 7. Root redirect / welcome
  app.get("/", (c) => {
    return c.html(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>htdr — Local Paper Workspace</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 800px; margin: 40px auto; padding: 0 20px; line-height: 1.6; color: #18181b; }
    h1 { color: #09090b; }
    code { background: #f4f4f5; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
  </style>
</head>
<body>
  <h1>htdr — Local Paper Workspace</h1>
  <p>Ingestion and reading daemon is active.</p>
  <p>Archive directory: <code>${archiveDir}</code></p>
  <p>Papers are served at <code>/papers/&lt;paper-id&gt;/index.html</code></p>
</body>
</html>`)
  })

  return app
}

/**
 * Probes for an available port starting from desiredPort.
 */
export function findAvailablePort(
  startPort: number,
  host: string,
  maxAttempts = 10,
): number {
  for (let i = 0; i < maxAttempts; i++) {
    const port = startPort + i
    try {
      const listener = Deno.listen({ port, hostname: host })
      listener.close()
      return port
    } catch (err) {
      if (err instanceof Deno.errors.AddrInUse || (err as { name?: string }).name === "AddrInUse") {
        continue
      }
      throw err
    }
  }
  throw new Error(
    `Could not find an available port in range ${startPort}-${startPort + maxAttempts - 1}`,
  )
}

/**
 * Starts the htdr HTTP daemon.
 */
export function startServer(options?: ServerOptions) {
  const host = options?.host ?? DEFAULT_HOST
  const targetPort = options?.port ?? DEFAULT_PORT
  const archiveDir = options?.archiveDir ?? getDefaultArchiveDir()

  const port = findAvailablePort(targetPort, host)
  if (port !== targetPort) {
    console.warn(`[htdr] Port ${targetPort} is occupied. Falling back to port ${port}.`)
  }

  const app = createApp({ archiveDir })

  console.log(`[htdr] Daemon active at http://${host}:${port}`)
  console.log(`[htdr] Archive path: ${archiveDir}`)

  const server = Deno.serve(
    {
      port,
      hostname: host,
      onListen({ port, hostname }) {
        console.log(`[htdr] Listening on http://${hostname}:${port}/`)
      },
    },
    app.fetch,
  )

  return { server, port, host, archiveDir }
}
