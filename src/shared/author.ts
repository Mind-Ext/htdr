const GENERATIONAL_SUFFIX_RE = /^(?:jr\.?|sr\.?|ii|iii|iv|v|vi)$/i

const UNAMBIGUOUS_SUFFIX_RE =
  /^(?:jr\.?|sr\.?|ph\.?d\.?|d\.?phil\.?|sc\.?d\.?|ed\.?d\.?|m\.?sc\.?|b\.?sc\.?|esq\.?|inc\.?|llc|ltd\.?|corp\.?|gmbh)$/i

// Abbreviations that can also be author initials (e.g. "Smith, J.D.", "Lee, M.S.", "Smith, V").
// Only treat them as non-flip suffixes when the left side already has multiple words
// (e.g. "Jane Doe, M.D." or "Robert Martin, III").
const AMBIGUOUS_SUFFIX_RE =
  /^(?:ii|iii|iv|v|vi|m\.?d\.?|j\.?d\.?|m\.?s\.?|b\.?s\.?|co\.?|s\.?a\.?)$/i

const INSTITUTION_KEYWORD_RE =
  /\b(?:university|institute|department|laboratory|labs?|research|team|group|center|centre|college|school|consortium|collaboration|foundation|association|committee)\b/i

const SURNAME_PARTICLE_RE =
  /^(?:van|von|de|del|della|der|den|da|di|du|la|le|lo|st\.?|san|santa|al|el|bin|ibn|ben|mac|mc)\b/i

function isGenerationalSuffix(part: string): boolean {
  return GENERATIONAL_SUFFIX_RE.test(part)
}

function wordCount(text: string): number {
  return text.split(" ").filter(Boolean).length
}

function isNonFlipSuffix(left: string, right: string): boolean {
  if (UNAMBIGUOUS_SUFFIX_RE.test(right)) return true
  if (AMBIGUOUS_SUFFIX_RE.test(right) && wordCount(left) >= 2) return true
  return false
}

/**
 * Normalizes an author name into `"First Last"` display order when it is given in
 * `"Last, First"` (or `"Last, Jr., First"` / `"Last, First, Jr."`) format, while
 * leaving `"First Last"`, suffixes (`"John Smith, Jr."`), credentials (`"Jane Doe, PhD"`),
 * combined multi-author strings (`"Jane Doe, John Smith"`), and institutional names
 * (`"Department of CS, Stanford University"`) intact.
 */
export function formatAuthorName(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ")
  if (!trimmed || !trimmed.includes(",")) return trimmed

  const parts = trimmed
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)

  if (parts.length === 0) return ""
  if (parts.length === 1) return parts[0]

  if (parts.length === 2) {
    const [left, right] = parts
    if (isNonFlipSuffix(left, right)) return `${left}, ${right}`
    if (INSTITUTION_KEYWORD_RE.test(left) || INSTITUTION_KEYWORD_RE.test(right)) {
      return `${left}, ${right}`
    }
    if (wordCount(left) >= 2 && wordCount(right) >= 2 && !SURNAME_PARTICLE_RE.test(left)) {
      return `${left}, ${right}`
    }
    return `${right} ${left}`
  }

  if (parts.length === 3) {
    const [p0, p1, p2] = parts
    if (isGenerationalSuffix(p1)) {
      return `${p2} ${p0}, ${p1}`
    }
    if (isGenerationalSuffix(p2)) {
      return `${p1} ${p0}, ${p2}`
    }
  }

  return trimmed
}

/**
 * Normalizes a list of author names, trimming empty entries and deduplicating
 * while preserving order. Returns `undefined` if no non-empty authors remain.
 */
export function normalizeAuthors(authors?: readonly string[]): string[] | undefined {
  if (!Array.isArray(authors)) return undefined
  const normalized: string[] = []
  for (const author of authors) {
    if (typeof author !== "string") continue
    const formatted = formatAuthorName(author)
    if (formatted && !normalized.includes(formatted)) {
      normalized.push(formatted)
    }
  }
  return normalized.length > 0 ? normalized : undefined
}
