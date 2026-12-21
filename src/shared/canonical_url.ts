export function stripUrlHash(url: string): string {
  const hashIndex = url.indexOf("#")
  return hashIndex >= 0 ? url.slice(0, hashIndex) : url
}

/**
 * Reads the canonical URL from serialized HTML. Keep its serialized spelling
 * (minus any anchor fragment) so lookups use the same document IDs as existing captures.
 */
export function extractCanonicalUrlFromHtml(html: string): string | undefined {
  const match =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)
  return match ? stripUrlHash(match[1].trim()) : undefined
}
