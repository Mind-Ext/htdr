/**
 * Invariant Document ID and flat folder normalization pipeline.
 *
 * Implements the 5-step deterministic normalization from PLAN_ingestion.md:
 * 1. Source Resolution: Prefer canonical URL href if present, fallback to document URL.
 * 2. Protocol & Hostname: Strip http/https, lowercase host, format non-standard ports as host_port.
 * 3. Path Sanitization: Decode URI, strip trailing slashes, strip index suffixes (.html, .php), strip .html/.htm, replace / with _.
 * 4. Query Parameter Whitelisting: Retain strictly functional keys (id, v, p, post, item, article, article_id, paper, doi, view), sort alphabetically as _key=val.
 * 5. Filesystem Safety & Length Cap: Replace unsafe chars with _, strip trailing dots/spaces, sanitize DOS device names, collapse __ to _, cap at 200 chars with 6-hex SHA-256 suffix.
 */

export const FUNCTIONAL_QUERY_KEYS = new Set([
  "id",
  "v",
  "p",
  "post",
  "item",
  "article",
  "article_id",
  "paper",
  "doi",
  "view",
])

const DOS_DEVICE_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
])

export async function computeSha256Hex(
  data: string | Uint8Array,
  length?: number,
): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  const hex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("")
  return length ? hex.slice(0, length) : hex
}

export async function normalizeDocId(url: string, canonicalUrl?: string): Promise<string> {
  // 1. Source Resolution
  let source = (canonicalUrl && canonicalUrl.trim().length > 0 ? canonicalUrl : url).trim()
  if (!/^https?:\/\//i.test(source)) {
    source = "http://" + source
  }

  const parsed = new URL(source)

  // 2. Protocol & Hostname
  let host = parsed.hostname.toLowerCase()
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    host = `${host}_${parsed.port}`
  }

  // 3. Path Sanitization
  let pathname = decodeURIComponent(parsed.pathname)
  // Strip trailing slashes
  pathname = pathname.replace(/\/+$/, "")
  // Strip redundant index suffixes (/index.html, /index.php, /index.htm)
  pathname = pathname.replace(/\/(index\.(html|php|htm))$/i, "")
  // Strip .html or .htm extension
  pathname = pathname.replace(/\.(html|htm)$/i, "")

  // Build base identifier from host and path
  let docId = host
  if (pathname.length > 0) {
    // Replace all slashes with underscore
    const sanitizedPath = pathname.replace(/\//g, "_")
    if (sanitizedPath.startsWith("_")) {
      docId = `${host}${sanitizedPath}`
    } else {
      docId = `${host}_${sanitizedPath}`
    }
  } else {
    docId = `${host}_index`
  }

  // 4. Query Parameter Whitelisting & Sorting
  const retainedParams: [string, string][] = []
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase()
    if (FUNCTIONAL_QUERY_KEYS.has(lowerKey)) {
      retainedParams.push([lowerKey, value])
    }
  })

  // Sort alphabetically by key
  retainedParams.sort((a, b) => a[0].localeCompare(b[0]))

  for (const [key, val] of retainedParams) {
    docId += `_${key}=${val}`
  }

  // 5. Filesystem Safety & Length Cap
  // Replace unsafe characters (/ \ : * ? " < > | ^) with _
  docId = docId.replace(/[\/\\:*?"<>|^]/g, "_")

  // Strip trailing dots and spaces
  docId = docId.replace(/[. ]+$/, "")

  // Collapse consecutive underscores
  docId = docId.replace(/__+/g, "_")

  // Sanitize Windows reserved DOS device names
  const upper = docId.toUpperCase()
  if (
    DOS_DEVICE_NAMES.has(upper) ||
    /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(_|\.|$)/i.test(docId)
  ) {
    docId = `_${docId}`
  }

  // Length Cap at 200 characters: if > 200, truncate to 190 chars + _ + 6-hex SHA-256
  if (docId.length > 200) {
    const hash6 = await computeSha256Hex(docId, 6)
    docId = `${docId.slice(0, 190)}_${hash6}`
  }

  return docId
}
