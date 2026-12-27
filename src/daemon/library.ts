import type { Stats } from "node:fs"
import { lstat, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { LibraryItemSummary, LibrarySnapshot } from "../shared/library.ts"
import type { HtdrData, W3CAnnotation } from "../shared/types.ts"
import { getDocumentsDir, HTDR_DATA_JS_FILE } from "./config.ts"
import { isNotFound } from "./fs_util.ts"
import { extractGeneralMetaTags } from "./metadata.ts"
import { readHtdrDataFile } from "./storage.ts"
import { resolveLibraryDocument } from "./routes/library.ts"

const text = (value: unknown) => (typeof value === "string" ? value : undefined)
function notes(annotations: W3CAnnotation[]): string {
  return annotations
    .flatMap((annotation) => {
      if (!annotation || typeof annotation !== "object") return []
      const body = annotation.body ?? annotation.bodies
      return (Array.isArray(body) ? body : [body]).flatMap((b: unknown) => {
        if (!b || typeof b !== "object" || !("value" in b)) return []
        const purpose = "purpose" in b ? b.purpose : undefined
        return (!purpose || purpose === "commenting") && typeof b.value === "string"
          ? [b.value]
          : []
      })
    })
    .join("\n")
}
function lastAnnotated(annotations: W3CAnnotation[]): string | undefined {
  let latestMs = -Infinity
  for (const annotation of annotations) {
    if (!annotation || typeof annotation !== "object") continue
    const targets = Array.isArray(annotation.target) ? annotation.target : [annotation.target]
    const candidates: unknown[] = [annotation.modified, annotation.created]
    for (const target of targets) {
      if (target && typeof target === "object") {
        const record = target as Record<string, unknown>
        candidates.push(record.updated, record.created)
      }
    }
    for (const candidate of candidates) {
      if (typeof candidate !== "string") continue
      const ms = Date.parse(candidate)
      if (Number.isFinite(ms) && ms > latestMs) latestMs = ms
    }
  }
  return Number.isFinite(latestMs) ? new Date(latestMs).toISOString() : undefined
}

/** Filesystem remains authoritative. Work is serialized so a scan cannot overwrite a newer save. */
export class LibraryIndex {
  private items = new Map<string, LibraryItemSummary>()
  private warnings = new Map<string, string>()
  private pending: Promise<void> = Promise.resolve()
  readonly archiveDir: string
  constructor(archiveDir: string) {
    this.archiveDir = archiveDir
    void this.rescan().catch(() => {})
  }
  private enqueue(work: () => Promise<void>): Promise<void> {
    const next = this.pending.then(work)
    this.pending = next.catch(() => {
      this.warnings.set("scan", "Library refresh failed. Check folder access and try Rescan.")
    })
    return next
  }
  private async load(id: string) {
    this.warnings.delete(id)
    const path = await resolveLibraryDocument(this.archiveDir, id)
    if (!path) {
      this.items.delete(id)
      return
    }
    let info: Stats
    try {
      info = await lstat(join(path, "index.html"))
      if (!info.isFile()) {
        this.items.delete(id)
        return
      }
    } catch (error) {
      if (isNotFound(error)) {
        this.items.delete(id)
        return
      }
      throw error
    }
    let data: HtdrData = { metadata: {}, annotations: [] }
    try {
      const dataPath = join(path, HTDR_DATA_JS_FILE)
      try {
        if (!(await lstat(dataPath)).isFile()) throw new Error("Invalid data file")
      } catch (error) {
        if (!isNotFound(error)) throw error
      }
      data = await readHtdrDataFile(dataPath)
    } catch {
      this.warnings.set(id, `Could not read metadata for ${id}; showing available HTML metadata.`)
    }
    const metadata = data?.metadata && typeof data.metadata === "object" ? data.metadata : {}
    const fallback = text(metadata.title)
      ? {}
      : extractGeneralMetaTags(await readFile(join(path, "index.html"), "utf8"))
    const annotations = Array.isArray(data?.annotations) ? data.annotations : []
    const captured = text(metadata.capturedAt)
    this.items.set(id, {
      id,
      path,
      title: text(metadata.title) || fallback.title || id,
      authors: Array.isArray(metadata.authors)
        ? metadata.authors.filter((a): a is string => typeof a === "string")
        : fallback.authors,
      date: text(metadata.date),
      doi: text(metadata.doi),
      arxivId: text(metadata.arxivId),
      sourceUrl: text(metadata.sourceUrl) || text(metadata.canonicalUrl),
      capturedAt:
        captured && Number.isFinite(Date.parse(captured))
          ? new Date(captured).toISOString()
          : info.mtime.toISOString(),
      lastAnnotatedAt: lastAnnotated(annotations),
      annotationCount: annotations.length,
      noteText: notes(annotations),
    })
  }
  rescan(): Promise<void> {
    return this.enqueue(async () => {
      this.warnings.clear()
      const ids = new Set<string>()
      try {
        for (const entry of await readdir(getDocumentsDir(this.archiveDir), {
          withFileTypes: true,
        })) {
          if (!entry.isDirectory() || entry.name.startsWith(".")) continue
          ids.add(entry.name)
          try {
            await this.load(entry.name)
          } catch {
            this.items.delete(entry.name)
            this.warnings.set(entry.name, `Could not scan ${entry.name}.`)
          }
        }
      } catch (error) {
        if (!isNotFound(error)) throw error
      }
      for (const id of this.items.keys()) if (!ids.has(id)) this.items.delete(id)
    })
  }
  update(id: string): Promise<void> {
    return this.enqueue(async () => {
      await this.load(id)
    })
  }
  updateAnnotations(id: string): Promise<void> {
    return this.enqueue(async () => {
      const summary = this.items.get(id)
      if (!summary) {
        await this.load(id)
        return
      }
      const path = await resolveLibraryDocument(this.archiveDir, id)
      if (!path) {
        this.items.delete(id)
        return
      }
      const dataPath = join(path, HTDR_DATA_JS_FILE)
      const info = await lstat(dataPath)
      if (!info.isFile()) throw new Error("Invalid document data file")
      const data = await readHtdrDataFile(dataPath)
      const annotations = Array.isArray(data.annotations) ? data.annotations : []
      this.warnings.delete(id)
      this.items.set(id, {
        ...summary,
        lastAnnotatedAt: lastAnnotated(annotations),
        annotationCount: annotations.length,
        noteText: notes(annotations),
      })
    })
  }
  async snapshot(): Promise<LibrarySnapshot> {
    await this.pending
    const items = [...this.items.values()]
    return {
      items,
      stats: {
        totalPapers: items.length,
        annotatedPapers: items.filter((i) => i.annotationCount > 0).length,
        totalAnnotations: items.reduce((n, i) => n + i.annotationCount, 0),
      },
      warnings: [...this.warnings.values()],
    }
  }
}
