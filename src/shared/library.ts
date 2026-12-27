import { normalizeAuthors } from "./author.ts"

export interface LibraryItemSummary {
  id: string
  path?: string
  title: string
  authors?: string[]
  date?: string
  arxivId?: string
  doi?: string
  sourceUrl?: string
  capturedAt: string
  lastAnnotatedAt?: string
  annotationCount: number
  noteText: string
}
export interface LibraryStats {
  totalPapers: number
  annotatedPapers: number
  totalAnnotations: number
}
export interface LibrarySnapshot {
  items: LibraryItemSummary[]
  stats: LibraryStats
  warnings: string[]
}

export function filterLibrary(items: LibraryItemSummary[], query: string): LibraryItemSummary[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const text = [
      item.id,
      item.title,
      ...(item.authors ?? []),
      ...(normalizeAuthors(item.authors) ?? []),
      item.date,
      item.arxivId,
      item.doi,
      item.sourceUrl,
      item.capturedAt,
      item.noteText,
    ]
      .join(" ")
      .toLocaleLowerCase()
    return terms.every((term) => text.includes(term))
  })
}
