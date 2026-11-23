export interface LibraryItemSummary {
  id: string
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
  diskSizeBytes: number
}
export interface LibraryStats {
  totalPapers: number
  annotatedPapers: number
  totalAnnotations: number
  totalStorageBytes: number
  casStorageBytes: number
  estimatedSpaceSavedBytes: number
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
