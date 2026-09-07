import { Hono } from "@hono/hono"
import { join } from "@std/path"
import { getDocumentDir, HTDR_DATA_JS_FILE } from "../config.ts"
import { readHtdrDataFile, serializeHtdrData, writeTextFileAtomic } from "../storage.ts"
import type { W3CAnnotation } from "../../shared/types.ts"

export function createAnnotationsRouter(getArchiveDir: () => string) {
  const router = new Hono()

  router.get("/:docId", async (c) => {
    const docId = c.req.param("docId")
    if (!docId || docId.includes("..") || docId.includes("/")) {
      return c.json({ error: "Invalid document ID" }, 400)
    }

    const archiveDir = getArchiveDir()
    const filePath = join(getDocumentDir(archiveDir, docId), HTDR_DATA_JS_FILE)
    const htdrData = await readHtdrDataFile(filePath, {
      metadata: { id: docId },
      annotations: [],
    })

    return c.json(htdrData.annotations ?? [])
  })

  router.put("/:docId", async (c) => {
    const docId = c.req.param("docId")
    if (!docId || docId.includes("..") || docId.includes("/")) {
      return c.json({ error: "Invalid document ID" }, 400)
    }

    let payload: unknown
    try {
      payload = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }

    const incoming: W3CAnnotation[] = Array.isArray(payload)
      ? (payload as W3CAnnotation[])
      : [payload as W3CAnnotation]

    const archiveDir = getArchiveDir()
    const filePath = join(getDocumentDir(archiveDir, docId), HTDR_DATA_JS_FILE)
    const htdrData = await readHtdrDataFile(filePath, {
      metadata: { id: docId },
      annotations: [],
    })

    htdrData.annotations = incoming
    await writeTextFileAtomic(filePath, serializeHtdrData(htdrData))

    return c.json({
      ok: true,
      count: htdrData.annotations.length,
      docId,
    })
  })

  router.delete("/:docId", async (c) => {
    const docId = c.req.param("docId")
    if (!docId || docId.includes("..") || docId.includes("/")) {
      return c.json({ error: "Invalid document ID" }, 400)
    }

    const archiveDir = getArchiveDir()
    const filePath = join(getDocumentDir(archiveDir, docId), HTDR_DATA_JS_FILE)
    const htdrData = await readHtdrDataFile(filePath, {
      metadata: { id: docId },
      annotations: [],
    })

    htdrData.annotations = []
    await writeTextFileAtomic(filePath, serializeHtdrData(htdrData))

    return c.json({
      ok: true,
      count: 0,
      docId,
    })
  })

  return router
}
