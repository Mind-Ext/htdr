/**
 * Reads the canonical URL from serialized HTML. Keep its serialized spelling
 * so lookups use the same document IDs as existing captures.
 */
export function extractCanonicalUrlFromHtml(html: string): string | undefined {
  const match =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)
  return match ? match[1].trim() : undefined
}
