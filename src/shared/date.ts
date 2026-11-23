/**
 * Formats an archival or publication date string into `YYYY-MM-DD` (or `YYYY-MM` / `YYYY`),
 * normalizing slash-separated Highwire dates (e.g. `2025/06/23` -> `2025-06-23`) and ISO timestamps
 * without inventing day numbers for partial month-year strings like `"Nov 2023"`.
 */
export function formatDate(iso?: string): string {
  if (!iso) return ""
  const trimmed = iso.trim()
  const ymd = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (ymd) return `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`
  const ym = trimmed.match(/^(\d{4})[-/](\d{1,2})$/)
  if (ym) return `${ym[1]}-${ym[2].padStart(2, "0")}`
  if (/^\d{4}$/.test(trimmed)) return trimmed
  if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) {
    const d = new Date(trimmed)
    if (!Number.isNaN(d.getTime())) {
      const year = d.getFullYear()
      const month = String(d.getMonth() + 1).padStart(2, "0")
      const day = String(d.getDate()).padStart(2, "0")
      return `${year}-${month}-${day}`
    }
  }
  return trimmed
}
