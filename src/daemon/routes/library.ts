import type { LibraryIndex } from "../library.ts"
import { Hono } from "hono"
import { lstat, realpath } from "node:fs/promises"
import { join, resolve } from "node:path"
import { getDocumentsDir } from "../config.ts"
import { isNotFound } from "../fs_util.ts"

export interface LibraryRouterOptions {
  getIndex: () => LibraryIndex
  getArchiveDir: () => string
  openFolder: (path: string) => Promise<boolean>
}

/** Resolve a direct document directory, rejecting traversal and symlinks. */
export async function resolveLibraryDocument(
  archiveDir: string,
  id: string,
): Promise<string | null> {
  if (!id || id.startsWith(".") || /[/\\]/.test(id) || id.includes(String.fromCharCode(0)))
    return null
  const root = resolve(getDocumentsDir(archiveDir))
  const path = join(root, id)
  try {
    if (!(await lstat(path)).isDirectory()) return null
    if ((await realpath(path)) !== join(await realpath(root), id)) return null
    return path
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

export function createLibraryRouter(options: LibraryRouterOptions) {
  const router = new Hono()
  router.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store")
    const origin = c.req.header("origin")
    if (
      c.req.header("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(c.req.url).origin)
    )
      return c.json({ error: "Library access requires a same-origin request." }, 403)
    await next()
  })
  router.get("/", async (c) => c.json(await options.getIndex().snapshot()))
  router.post("/rescan", async (c) => {
    const index = options.getIndex()
    await index.rescan()
    return c.json(await index.snapshot())
  })
  router.get("/:docId", async (c) => {
    const item = (await options.getIndex().snapshot()).items.find(
      (i) => i.id === c.req.param("docId"),
    )
    return item ? c.json(item) : c.json({ error: "Document not found." }, 404)
  })
  router.post("/open", async (c) => {
    const path = options.getArchiveDir()
    return (await options.openFolder(path))
      ? c.json({ ok: true })
      : c.json({ error: "Could not open library folder." }, 500)
  })
  router.post("/:docId/open", async (c) => {
    const path = await resolveLibraryDocument(options.getArchiveDir(), c.req.param("docId"))
    if (!path) return c.json({ error: "Document not found." }, 404)
    return (await options.openFolder(path))
      ? c.json({ ok: true, path })
      : c.json({ error: "Could not open folder." }, 500)
  })
  return router
}
