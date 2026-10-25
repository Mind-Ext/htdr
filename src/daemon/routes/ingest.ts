import { Hono } from "hono"
import { IngestionService, type UploadedBlobItem } from "../ingest_service.ts"
import type { IngestMetadataPart, IngestPayloadJSON, PreflightRequest } from "../../shared/types.ts"

const MAX_INGEST_PAYLOAD_BYTES = 128 * 1024 * 1024 // 128 MB
const MAX_DOM_SNAPSHOT_BYTES = 20 * 1024 * 1024 // 20 MB
const MAX_ASSET_BYTES = 32 * 1024 * 1024 // 32 MB

export function createIngestRouter(getIngestService: () => IngestionService) {
  const router = new Hono()

  /**
   * POST /preflight
   * Quick CAS check to skip uploading existing shared assets.
   */
  router.post("/preflight", async (c) => {
    let body: PreflightRequest
    try {
      body = await c.req.json<PreflightRequest>()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }

    if (!body || !Array.isArray(body.manifest)) {
      return c.json({ error: "Missing or invalid manifest array" }, 400)
    }

    const service = getIngestService()
    const result = await service.preflight(body)
    return c.json(result)
  })

  /**
   * POST /ingest
   * Ingests captured document, performs CAS deduplication, and commits to disk.
   * Supports both multipart/form-data and application/json.
   */
  router.post("/ingest", async (c) => {
    const contentLength = c.req.header("content-length")
    if (contentLength && parseInt(contentLength, 10) > MAX_INGEST_PAYLOAD_BYTES) {
      return c.json({ error: "Total request payload exceeds maximum size of 128 MB" }, 413)
    }

    const contentType = c.req.header("content-type") || ""
    const service = getIngestService()

    try {
      if (contentType.includes("multipart/form-data")) {
        const formData = await c.req.formData()
        const metaField = formData.get("metadata")

        if (!metaField || typeof metaField !== "string") {
          return c.json({ error: "Missing metadata JSON part in multipart body" }, 400)
        }

        let metaPart: IngestMetadataPart
        try {
          metaPart = JSON.parse(metaField) as IngestMetadataPart
        } catch {
          return c.json({ error: "Invalid JSON in metadata part" }, 400)
        }

        if (!metaPart.url || !metaPart.html) {
          return c.json({ error: "Missing url or html in metadata part" }, 400)
        }

        if (metaPart.html.length > MAX_DOM_SNAPSHOT_BYTES) {
          return c.json({ error: "DOM snapshot exceeds maximum size of 20 MB" }, 413)
        }

        const uploadedBlobs = new Map<string, UploadedBlobItem>()
        for (const [key, value] of formData.entries()) {
          if (key.startsWith("asset_") && value instanceof File) {
            const hash = key.slice(6)
            if (value.size > MAX_ASSET_BYTES) {
              console.warn(
                `[htdr] Skipping asset ${key}: exceeds 32 MB limit (${value.size} bytes)`,
              )
              continue
            }
            const buffer = new Uint8Array(await value.arrayBuffer())
            const cleanName =
              value.name && value.name !== "asset" && value.name !== "blob" ? value.name : undefined
            uploadedBlobs.set(hash, {
              hash,
              data: buffer,
              contentType: value.type,
              name: cleanName,
            })
          }
        }

        const response = await service.ingest({
          url: metaPart.url,
          html: metaPart.html,
          metadata: metaPart.metadata,
          assetManifest: metaPart.assetManifest,
          uploadedBlobs,
        })

        return c.json(response)
      } else {
        // Fallback: application/json
        let payload: IngestPayloadJSON
        try {
          payload = await c.req.json<IngestPayloadJSON>()
        } catch {
          return c.json({ error: "Invalid JSON body" }, 400)
        }

        if (!payload.url || !payload.html) {
          return c.json({ error: "Missing url or html in payload" }, 400)
        }

        if (payload.html.length > MAX_DOM_SNAPSHOT_BYTES) {
          return c.json({ error: "DOM snapshot exceeds maximum size of 20 MB" }, 413)
        }

        const response = await service.ingest({
          url: payload.url,
          html: payload.html,
          metadata: payload.metadata,
          assetManifest: payload.assetManifest,
          jsonBlobs: payload.newAssetBlobs,
        })

        return c.json(response)
      }
    } catch (error) {
      console.error("[htdr] Ingestion error:", error)
      const message = error instanceof Error ? error.message : "Internal ingestion failure"
      return c.json({ error: message }, 500)
    }
  })

  return router
}
