import { resolve } from "node:path"
import { Hono } from "hono"
import {
  collectStorageStats,
  LibraryValidationError,
  pruneSharedAssets,
} from "../storage_maintenance.ts"
import type { IngestionService } from "../ingest_service.ts"

/**
 * Checks whether an incoming HTTP Origin header is trusted for mutating library operations.
 */
function isTrustedOrigin(origin?: string): boolean {
  if (!origin) {
    // Non-browser requests (e.g. curl, node, CLI) have no Origin header
    return true
  }

  try {
    const parsed = new URL(origin)
    const hostname = parsed.hostname.toLowerCase()
    const protocol = parsed.protocol.toLowerCase()

    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") {
      return true
    }

    if (protocol === "moz-extension:" || protocol === "chrome-extension:") {
      return true
    }
  } catch {
    // Malformed origin
    return false
  }

  return false
}

export function createPruneRouter(
  getArchiveDir: () => string,
  getIngestService?: () => IngestionService,
) {
  const router = new Hono()

  /**
   * GET /api/prune
   * Previews unreferenced assets and storage metrics without deleting anything.
   */
  router.get("/", async (c) => {
    try {
      const archiveDir = getArchiveDir()
      const stats = await collectStorageStats(archiveDir, {
        includeDocSizes: c.req.query("includeDocSizes") === "true",
      })
      return c.json({ ok: true, stats })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const status = err instanceof LibraryValidationError ? 400 : 500
      return c.json({ ok: false, error: message }, status)
    }
  })

  /**
   * POST /api/prune
   * Executes prune on unreferenced shared assets.
   * Requires explicit application/json confirmation body { confirm: true } or { dryRun: true }.
   */
  router.post("/", async (c) => {
    const origin = c.req.header("origin")
    if (!isTrustedOrigin(origin)) {
      return c.json({ ok: false, error: "Cross-origin requests to /api/prune are forbidden" }, 403)
    }

    // Check ingest concurrency
    const ingestService = getIngestService?.()
    if (ingestService?.hasInFlightIngestions()) {
      return c.json(
        {
          ok: false,
          error: "Cannot prune while document ingestion is in progress. Please retry shortly.",
        },
        409,
      )
    }

    const contentType = c.req.header("content-type") || ""
    if (!contentType.includes("application/json")) {
      return c.json(
        {
          ok: false,
          error:
            "Must provide Content-Type: application/json with explicit 'confirm: true' or 'dryRun: true'",
        },
        400,
      )
    }

    let dryRun = false
    try {
      const body = await c.req.json<{ dryRun?: boolean; confirm?: boolean; archiveDir?: string }>()
      if (!body || typeof body !== "object") {
        return c.json(
          {
            ok: false,
            error: "Invalid JSON body. Explicit 'confirm: true' or 'dryRun: true' is required.",
          },
          400,
        )
      }

      if (body.archiveDir) {
        const currentArchive = resolve(getArchiveDir())
        const requestedArchive = resolve(body.archiveDir)
        if (currentArchive !== requestedArchive) {
          return c.json(
            {
              ok: false,
              error: `Daemon is serving archive ${currentArchive}, but prune was requested for ${requestedArchive}`,
            },
            400,
          )
        }
      }

      if (body.dryRun === true) {
        dryRun = true
      } else if (body.confirm === true || body.dryRun === false) {
        dryRun = false
      } else {
        return c.json(
          {
            ok: false,
            error:
              "Explicit confirmation required: specify { confirm: true } to purge or { dryRun: true } to simulate.",
          },
          400,
        )
      }
    } catch {
      return c.json({ ok: false, error: "Invalid JSON in request body." }, 400)
    }

    try {
      const archiveDir = getArchiveDir()
      const result = await pruneSharedAssets(archiveDir, { dryRun })
      return c.json({ ok: true, result })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const status = err instanceof LibraryValidationError ? 400 : 500
      return c.json({ ok: false, error: message }, status)
    }
  })

  return router
}
