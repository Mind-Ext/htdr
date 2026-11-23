import { lstat, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { LibraryItemSummary, LibrarySnapshot } from "../shared/library.ts"
import type { HtdrData, W3CAnnotation } from "../shared/types.ts"
import { getDocumentsDir, getSharedAssetsDir, HTDR_DATA_JS_FILE } from "./config.ts"
import { isNotFound } from "./fs_util.ts"
import { extractGeneralMetaTags } from "./metadata.ts"
import { readHtdrDataFile } from "./storage.ts"
import { resolveLibraryDocument } from "./routes/library.ts"

type Files = Map<string, number>
async function filesIn(path: string, files: Files = new Map()): Promise<Files> {
  try {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = join(path, entry.name)
      if (entry.isDirectory()) await filesIn(file, files)
      else if (entry.isFile()) {
        const info = await lstat(file)
        files.set(`${info.dev}:${info.ino}`, info.size)
      }
    }
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
  return files
}
const sum = (files: Files) => [...files.values()].reduce((a, b) => a + b, 0)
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
  private items = new Map<string, { summary: LibraryItemSummary; files: Files; dataKey?: string }>()
  private cas: Files = new Map()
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
    try {
      if (!(await lstat(join(path, "index.html"))).isFile()) {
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
    const files = await filesIn(path)
    let dataKey: string | undefined
    try {
      const info = await lstat(join(path, HTDR_DATA_JS_FILE))
      dataKey = `${info.dev}:${info.ino}`
    } catch {
      /* HTML-only documents are supported. */
    }
    const info = await lstat(join(path, "index.html"))
    const captured = text(metadata.capturedAt)
    this.items.set(id, {
      files,
      dataKey,
      summary: {
        id,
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
        diskSizeBytes: sum(files),
      },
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
      this.cas = await filesIn(getSharedAssetsDir(this.archiveDir))
    })
  }
  update(id: string): Promise<void> {
    return this.enqueue(async () => {
      await this.load(id)
      this.cas = await filesIn(getSharedAssetsDir(this.archiveDir))
    })
  }
  updateAnnotations(id: string): Promise<void> {
    return this.enqueue(async () => {
      const entry = this.items.get(id)
      if (!entry) {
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
      if (entry.dataKey) entry.files.delete(entry.dataKey)
      entry.dataKey = `${info.dev}:${info.ino}`
      entry.files.set(entry.dataKey, info.size)
      this.warnings.delete(id)
      entry.summary = {
        ...entry.summary,
        lastAnnotatedAt: lastAnnotated(annotations),
        annotationCount: annotations.length,
        noteText: notes(annotations),
        diskSizeBytes: sum(entry.files),
      }
    })
  }
  refreshCas(): Promise<void> {
    return this.enqueue(async () => {
      this.cas = await filesIn(getSharedAssetsDir(this.archiveDir))
    })
  }
  async snapshot(): Promise<LibrarySnapshot> {
    await this.pending
    const items = [...this.items.values()].map((entry) => entry.summary)
    const unique = new Map(this.cas)
    let logical = sum(this.cas)
    for (const entry of this.items.values()) {
      logical += sum(entry.files)
      for (const [key, size] of entry.files) unique.set(key, size)
    }
    return {
      items,
      stats: {
        totalPapers: items.length,
        annotatedPapers: items.filter((i) => i.annotationCount > 0).length,
        totalAnnotations: items.reduce((n, i) => n + i.annotationCount, 0),
        totalStorageBytes: sum(unique),
        casStorageBytes: sum(this.cas),
        estimatedSpaceSavedBytes: Math.max(0, logical - sum(unique)),
      },
      warnings: [...this.warnings.values()],
    }
  }
}
