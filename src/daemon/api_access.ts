import type { Context, MiddlewareHandler } from "hono"
import { cors } from "hono/cors"
import { CONNECTOR_VERSION_HEADER } from "../shared/version.ts"

/** The shipped connector supports ordinary fetch as well as privileged userscript requests.
 * These exact capabilities intentionally remain public: sites can read capture settings and
 * submit captures without pairing. A token/pairing flow is needed to remove that exposure.
 * Everything else, including future API routes, requires same-origin browser access.
 */
const CONNECTOR_METHODS: Readonly<Record<string, readonly string[]>> = {
  "/api/health": ["GET", "HEAD"],
  "/api/settings": ["GET", "HEAD"],
  "/api/preflight": ["POST"],
  "/api/ingest": ["POST"],
}
const connectorCors = cors({
  origin: "*",
  allowMethods: (_origin, c) => [...(CONNECTOR_METHODS[c.req.path] ?? [])],
  allowHeaders: ["Content-Type", "Authorization", CONNECTOR_VERSION_HEADER],
})
const normalizeHost = (host: string) => host.toLowerCase().replace(/^\[|\]$/g, "")

/** Host validation also protects a loopback-only daemon against DNS rebinding.
 * Check the explicit Host header as well as the URL so in-process requests follow the same rule.
 */
export function hostAccessPolicy(configuredHost?: string): MiddlewareHandler {
  const allowed = new Set(["localhost", "127.0.0.1", "::1"])
  if (configuredHost) allowed.add(normalizeHost(configuredHost))
  return async (c, next) => {
    const url = new URL(c.req.url)
    let valid = allowed.has(normalizeHost(url.hostname))
    const host = c.req.header("host")
    if (host !== undefined) {
      try {
        const parsed = new URL(`http://${host}`)
        valid =
          valid &&
          parsed.username === "" &&
          parsed.password === "" &&
          parsed.pathname === "/" &&
          parsed.search === "" &&
          parsed.hash === "" &&
          allowed.has(normalizeHost(parsed.hostname))
      } catch {
        valid = false
      }
    }
    if (!valid) return c.json({ ok: false, error: "Unrecognized daemon host." }, 403)
    await next()
  }
}

function isForeign(c: Context): boolean {
  const origin = c.req.header("origin")
  const site = c.req.header("sec-fetch-site")
  return (
    (origin !== undefined && origin !== new URL(c.req.url).origin) ||
    (site !== undefined && site !== "same-origin" && site !== "none")
  )
}

/** API browser boundary; origin-less CLI and privileged userscript calls work.
 * This complements Host validation but does not authenticate clients for network hosting.
 */
export function apiAccessPolicy(): MiddlewareHandler {
  return async (c, next) => {
    // Public snapshots differ for cross-origin callers; caches must not reuse a local response.
    c.header("Vary", "Origin, Sec-Fetch-Site", { append: true })
    const method =
      c.req.method === "OPTIONS"
        ? (c.req.header("access-control-request-method") ?? "")
        : c.req.method
    const connector = CONNECTOR_METHODS[c.req.path]?.includes(method) ?? false
    const foreign = isForeign(c)
    // Check actual requests too: CORS headers alone do not prevent side effects.
    if (foreign && !connector)
      return c.json({ ok: false, error: "This API requires a same-origin request." }, 403)
    if (!connector) {
      if (c.req.method === "OPTIONS") return c.body(null, 204)
      await next()
      return
    }
    return connectorCors(c, async () => {
      await next()
      // The connector needs settings and daemon identity, but not local filesystem paths.
      if (
        foreign &&
        c.req.method === "GET" &&
        c.res.ok &&
        ["/api/health", "/api/settings"].includes(c.req.path)
      ) {
        const data = (await c.res.clone().json()) as Record<string, unknown>
        delete data.archiveDir
        delete data.libraryDir
        delete data.path
        const headers = new Headers(c.res.headers)
        headers.delete("Content-Length")
        c.res = new Response(JSON.stringify(data), { status: c.res.status, headers })
      }
    })
  }
}
