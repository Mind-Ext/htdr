import type { HtdrMetadata } from "../shared/types.ts"

/**
 * Strips HTML tags and collapses whitespace.
 */
export function stripHtmlTags(text: string): string {
  return decodeHtmlEntities(text.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Decodes basic HTML entities commonly found in titles and abstracts.
 */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/")
    .replace(/&nbsp;/g, " ")
}

/**
 * Extracts canonical URL from <link rel="canonical" href="...">.
 */
export function extractCanonicalUrlFromHtml(html: string): string | undefined {
  const match =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)
  return match ? match[1].trim() : undefined
}

/**
 * Extracts base URL from the first <base href="..."> in HTML.
 */
export function extractBaseHrefFromHtml(html: string): string | undefined {
  const match = html.match(/<base[^>]+href=["']?([^"'\s>]+)["']?/i)
  return match ? match[1].trim() : undefined
}

/**
 * Extracts arXiv ID from a URL or text string (e.g. "2401.00001", "2401.00001v1", "math/0306233").
 */
export function extractArxivId(urlOrText: string): string | undefined {
  // New style: 2401.00001 or 2401.00001v2
  const newStyleMatch = urlOrText.match(
    /(?:arxiv\.org\/(?:abs|html|pdf)\/|arXiv:)?([0-9]{4}\.[0-9]{4,5}(?:v[0-9]+)?)/i,
  )
  if (newStyleMatch) {
    return newStyleMatch[1]
  }

  // Old style: hep-th/9901001 or math.AG/0306233
  const oldStyleMatch = urlOrText.match(
    /(?:arxiv\.org\/(?:abs|html|pdf)\/|arXiv:)?([a-z-]+(?:\.[a-z]{2})?\/[0-9]{7}(?:v[0-9]+)?)/i,
  )
  if (oldStyleMatch) {
    return oldStyleMatch[1]
  }

  return undefined
}

/**
 * Extracts DOI from a URL or text.
 */
export function extractDoi(urlOrText: string): string | undefined {
  const match = urlOrText.match(/(?:doi\.org\/|10\.[0-9]{4,9}\/)([-._;()/:A-Za-z0-9]+)/i)
  if (match) {
    let doi = match[0].startsWith("10.") ? match[0] : match[1]
    // Strip trailing punctuation
    doi = doi.replace(/[.,;)]+$/, "")
    return doi
  }
  return undefined
}

/**
 * Extracts Highwire Press metadata tags (<meta name="citation_*">).
 */
export function extractHighwireMetadata(html: string): Partial<HtdrMetadata> {
  const result: Partial<HtdrMetadata> = {}
  const authors: string[] = []

  // Extract all <meta> tags
  const metaRegex =
    /<meta\s+[^>]*name=["']citation_([^"']+)["'][^>]*content=["']([^"']*)["'][^>]*>/gi
  const metaRegexReversed =
    /<meta\s+[^>]*content=["']([^"']*)["'][^>]*name=["']citation_([^"']+)["'][^>]*>/gi

  const matches: Array<{ name: string; content: string }> = []
  let m: RegExpExecArray | null

  while ((m = metaRegex.exec(html)) !== null) {
    matches.push({ name: m[1].toLowerCase(), content: decodeHtmlEntities(m[2].trim()) })
  }
  while ((m = metaRegexReversed.exec(html)) !== null) {
    matches.push({ name: m[2].toLowerCase(), content: decodeHtmlEntities(m[1].trim()) })
  }

  for (const { name, content } of matches) {
    if (!content) continue

    if (name === "title") {
      result.title = content
    } else if (name === "author") {
      authors.push(content)
    } else if (name === "date" || name === "publication_date" || name === "online_date") {
      if (!result.date || name === "date" || name === "publication_date") {
        result.date = content
      }
    } else if (name === "doi") {
      result.doi = content
    } else if (name === "arxiv_id") {
      result.arxivId = content
    } else if (name === "abstract") {
      result.abstract = content
    }
  }

  if (authors.length > 0) {
    result.authors = authors
  }

  return result
}

/**
 * Extracts OpenGraph / Dublin Core / standard HTML metadata tags.
 */
export function extractGeneralMetaTags(html: string): Partial<HtdrMetadata> {
  const result: Partial<HtdrMetadata> = {}

  // OpenGraph title: <meta property="og:title" content="...">
  const ogTitleMatch =
    html.match(/<meta\s+[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\s+[^>]*content=["']([^"']*)["'][^>]*property=["']og:title["']/i)
  if (ogTitleMatch && ogTitleMatch[1].trim()) {
    result.title = decodeHtmlEntities(ogTitleMatch[1].trim())
  }

  // OpenGraph description / abstract
  const ogDescMatch =
    html.match(/<meta\s+[^>]*property=["']og:description["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\s+[^>]*content=["']([^"']*)["'][^>]*property=["']og:description["']/i) ||
    html.match(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\s+[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i)
  if (ogDescMatch && ogDescMatch[1].trim()) {
    result.abstract = decodeHtmlEntities(ogDescMatch[1].trim())
  }

  // Standard <title>
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i)
  if (titleMatch && titleMatch[1].trim() && !result.title) {
    let rawTitle = decodeHtmlEntities(titleMatch[1].trim())
    // Strip common site suffixes (e.g. " | arXiv", " - Nature")
    rawTitle = rawTitle
      .replace(/\s*(\||-)\s*(arXiv|Nature|ScienceDirect|SpringerLink|OpenReview).*$/i, "")
      .trim()
    // Strip leading [2401.00001]
    rawTitle = rawTitle.replace(/^\[[0-9]{4}\.[0-9]{4,5}(?:v[0-9]+)?\]\s*/i, "").trim()
    result.title = rawTitle
  }

  // Author meta tag: <meta name="author" content="...">
  const authorMatch = html.match(/<meta\s+[^>]*name=["']author["'][^>]*content=["']([^"']*)["']/i)
  if (authorMatch && authorMatch[1].trim()) {
    const authorsRaw = decodeHtmlEntities(authorMatch[1].trim())
    result.authors = authorsRaw
      .split(/[,;]\s*|\s+and\s+/i)
      .map((a) => a.trim())
      .filter((a) => a.length > 0)
  }

  return result
}

/**
 * Extracts arXiv-specific DOM structures generated by LaTeXML / ar5iv.
 */
export function extractArxivLatexmlMetadata(html: string): Partial<HtdrMetadata> {
  const result: Partial<HtdrMetadata> = {}

  // 1. Title: <h1 class="...ltx_title_document...">...</h1>
  const titleMatch = html.match(
    /<h1[^>]*class=["'][^"']*ltx_title_document[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i,
  )
  if (titleMatch && titleMatch[1].trim()) {
    result.title = stripHtmlTags(titleMatch[1])
  }

  // 2. Authors: <span class="ltx_personname">...</span> inside .ltx_authors
  const authorMatches = html.matchAll(
    /<span[^>]*class=["'][^"']*ltx_personname[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
  )
  const authors: string[] = []
  for (const match of authorMatches) {
    const cleanAuthor = stripHtmlTags(match[1])
    if (cleanAuthor.length > 0 && !authors.includes(cleanAuthor)) {
      authors.push(cleanAuthor)
    }
  }
  if (authors.length > 0) {
    result.authors = authors
  }

  // 3. Date: <div class="ltx_dates">...</div>
  const dateMatch = html.match(
    /<div[^>]*class=["'][^"']*ltx_dates[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
  )
  if (dateMatch && dateMatch[1].trim()) {
    result.date = stripHtmlTags(dateMatch[1])
  }

  // 4. Abstract: <h2 ...>Abstract</h2> followed by <div class="ltx_para"><p class="ltx_p">...</p>
  const abstractMatch =
    html.match(
      /<h[1-6][^>]*class=["'][^"']*ltx_title_section[^"']*["'][^>]*>\s*Abstract\s*<\/h[1-6]>[\s\S]*?<p[^>]*class=["'][^"']*ltx_p[^"']*["'][^>]*>([\s\S]*?)<\/p>/i,
    ) ||
    html.match(
      /<div[^>]*class=["'][^"']*ltx_abstract[^"']*["'][^>]*>[\s\S]*?<p[^>]*class=["'][^"']*ltx_p[^"']*["'][^>]*>([\s\S]*?)<\/p>/i,
    )
  if (abstractMatch && abstractMatch[1].trim()) {
    result.abstract = stripHtmlTags(abstractMatch[1])
  }

  return result
}

/**
 * Fetches canonical metadata from https://arxiv.org/abs/<id> in the background.
 */
export async function fetchArxivAbsMetadata(
  arxivId: string,
  timeoutMs = 3000,
): Promise<Partial<HtdrMetadata> | null> {
  const absUrl = `https://arxiv.org/abs/${arxivId}`
  try {
    const resp = await fetch(absUrl, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent": "htdr/0.1.0 (academic document archiver; https://github.com/htdr)",
      },
    })
    if (!resp.ok) {
      return null
    }
    const html = await resp.text()
    return extractHighwireMetadata(html)
  } catch {
    // Network failure, rate limit, or timeout: gracefully fallback
    return null
  }
}

/**
 * Comprehensive metadata extractor combining in-page DOM parsing with optional network enrichment.
 */
export async function extractDocumentMetadata(
  html: string,
  url: string,
  options?: {
    enableNetworkEnrichment?: boolean
    fetchTimeoutMs?: number
  },
): Promise<HtdrMetadata> {
  // 1. In-page Highwire Press extraction (standard for Nature, IEEE, ACM, Springer, etc.)
  const highwire = extractHighwireMetadata(html)

  // 2. OpenGraph / Dublin Core / general tags
  const general = extractGeneralMetaTags(html)

  // 3. arXiv LaTeXML extraction (for arXiv HTML papers)
  const isArxiv = url.includes("arxiv.org") || html.includes("ltx_document")
  const latexml = isArxiv ? extractArxivLatexmlMetadata(html) : {}

  // 4. Identifier extraction from URL
  const urlArxivId = extractArxivId(url)
  const urlDoi = extractDoi(url)

  // Base in-page metadata (offline first)
  const merged: HtdrMetadata = {
    title: highwire.title || latexml.title || general.title,
    authors: highwire.authors || latexml.authors || general.authors,
    date: highwire.date || latexml.date || general.date,
    doi: highwire.doi || urlDoi,
    arxivId: highwire.arxivId || urlArxivId,
    abstract: highwire.abstract || latexml.abstract || general.abstract,
  }

  // 5. Tier-2 Background Enrichment for arXiv papers
  const arxivId = merged.arxivId || urlArxivId
  if (arxivId && isArxiv && options?.enableNetworkEnrichment !== false) {
    const absMeta = await fetchArxivAbsMetadata(arxivId, options?.fetchTimeoutMs ?? 3000)
    if (absMeta) {
      if (absMeta.title) merged.title = absMeta.title
      if (absMeta.authors && absMeta.authors.length > 0) merged.authors = absMeta.authors
      if (absMeta.date) merged.date = absMeta.date
      if (absMeta.doi) merged.doi = absMeta.doi
      if (absMeta.abstract) merged.abstract = absMeta.abstract
      if (absMeta.arxivId) merged.arxivId = absMeta.arxivId
    }
  }

  return merged
}
