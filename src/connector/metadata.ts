/**
 * Client-side metadata extraction from live DOM.
 * Extracts Highwire Press, Dublin Core, and OpenGraph tags to assist the daemon.
 */

import type { IngestClientMetadata } from "../shared/types.ts"

export function extractClientMetadata(doc: Document): IngestClientMetadata {
  const metadata: IngestClientMetadata = {}

  // 1. Title
  const citationTitle = doc.querySelector('meta[name="citation_title" i]')?.getAttribute("content")
  const dcTitle = doc.querySelector('meta[name="dc.title" i]')?.getAttribute("content")
  const ogTitle = doc.querySelector('meta[property="og:title" i]')?.getAttribute("content")
  const docTitle = doc.title || ""
  metadata.title = citationTitle || dcTitle || ogTitle || docTitle || undefined

  // 2. Authors
  const authors: string[] = []
  const citationAuthors = doc.querySelectorAll('meta[name="citation_author" i]')
  citationAuthors.forEach((el) => {
    const val = el.getAttribute("content")?.trim()
    if (val && !authors.includes(val)) authors.push(val)
  })

  if (authors.length === 0) {
    const dcCreators = doc.querySelectorAll('meta[name="dc.creator" i], meta[name="author" i]')
    dcCreators.forEach((el) => {
      const val = el.getAttribute("content")?.trim()
      if (val && !authors.includes(val)) authors.push(val)
    })
  }

  if (authors.length > 0) {
    metadata.authors = authors
  }

  // 3. Date
  const citationDate = doc
    .querySelector(
      'meta[name="citation_publication_date" i], meta[name="citation_date" i], meta[name="dc.date" i], meta[property="article:published_time" i]',
    )
    ?.getAttribute("content")
  if (citationDate) {
    metadata.date = citationDate.trim()
  }

  // 4. DOI
  const citationDoi = doc.querySelector('meta[name="citation_doi" i]')?.getAttribute("content")
  if (citationDoi) {
    metadata.doi = citationDoi.trim()
  }

  // 5. arXiv ID
  const citationArxiv = doc
    .querySelector('meta[name="citation_arxiv_id" i]')
    ?.getAttribute("content")
  if (citationArxiv) {
    metadata.arxivId = citationArxiv.trim()
  } else {
    // Try URL match if on arxiv.org
    const href = typeof globalThis !== "undefined" ? globalThis.location?.href || "" : ""
    const match = href.match(/arxiv\.org\/(?:abs|html|pdf)\/([0-9]+\.[0-9]+(?:v[0-9]+)?)/i)
    if (match?.[1]) {
      metadata.arxivId = match[1]
    }
  }

  // 6. Abstract
  const citationAbstract = doc
    .querySelector(
      'meta[name="citation_abstract" i], meta[name="description" i], meta[property="og:description" i]',
    )
    ?.getAttribute("content")
  if (citationAbstract) {
    metadata.abstract = citationAbstract.trim()
  }

  return metadata
}
