import { Hono } from "@hono/hono"
import { join } from "@std/path"
import { ANNOTATIONS_JSON_FILE, getPaperDir } from "../config.ts"
import { readJsonFile, writeJsonFileAtomic } from "../core/indexer.ts"

export function createAnnotationsRouter(getArchiveDir: () => string) {
  const router = new Hono()

  router.get("/:paperId", async (c) => {
    const paperId = c.req.param("paperId")
    if (!paperId || paperId.includes("..") || paperId.includes("/")) {
      return c.json({ error: "Invalid paper ID" }, 400)
    }

    const archiveDir = getArchiveDir()
    const filePath = join(getPaperDir(archiveDir, paperId), ANNOTATIONS_JSON_FILE)
    const annotations = await readJsonFile<unknown[]>(filePath, [])

    return c.json(annotations)
  })

  router.put("/:paperId", async (c) => {
    const paperId = c.req.param("paperId")
    if (!paperId || paperId.includes("..") || paperId.includes("/")) {
      return c.json({ error: "Invalid paper ID" }, 400)
    }

    let payload: unknown
    try {
      payload = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }

    const annotations = Array.isArray(payload) ? payload : [payload]
    const archiveDir = getArchiveDir()
    const filePath = join(getPaperDir(archiveDir, paperId), ANNOTATIONS_JSON_FILE)

    await writeJsonFileAtomic(filePath, annotations)

    return c.json({
      ok: true,
      count: annotations.length,
      paperId,
    })
  })

  router.delete("/:paperId", async (c) => {
    const paperId = c.req.param("paperId")
    if (!paperId || paperId.includes("..") || paperId.includes("/")) {
      return c.json({ error: "Invalid paper ID" }, 400)
    }

    const archiveDir = getArchiveDir()
    const filePath = join(getPaperDir(archiveDir, paperId), ANNOTATIONS_JSON_FILE)

    await writeJsonFileAtomic(filePath, [])

    return c.json({
      ok: true,
      count: 0,
      paperId,
    })
  })

  return router
}
