import { render } from "preact"
import { useEffect, useRef, useState } from "preact/hooks"
import { normalizeAuthors } from "../shared/author.ts"
import { formatDate } from "../shared/date.ts"
import { filterLibrary, type LibraryItemSummary, type LibrarySnapshot } from "../shared/library.ts"
import { connectSettings } from "../shared/settings_client.ts"
import { applyThemeToElement } from "../ui/tokens.ts"
import { Button, SearchInput } from "../ui/primitives.tsx"
import {
  BookOpenIcon,
  BookOpenTextIcon,
  CopyIcon,
  EllipsisVerticalIcon,
  FolderOpenIcon,
  LibraryIcon,
  RefreshCwIcon,
  SettingsIcon,
  TrashIcon,
} from "../ui/icons.tsx"
import { LIBRARY_CSS } from "./styles.ts"

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  const result = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(result.error || "Library request failed. Try again.")
  return result
}
function sourceHost(item: LibraryItemSummary): string | undefined {
  if (!item.sourceUrl) return undefined
  try {
    return new URL(item.sourceUrl).hostname.replace(/^www\./, "") || undefined
  } catch {
    return undefined
  }
}
function safeExternalUrl(url?: string): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined
  } catch {
    return undefined
  }
}
function formatRelativeDate(prefix: string, iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return prefix
  const days = Math.max(0, Math.floor((Date.now() - parsed) / 86400000))
  return days === 0
    ? `${prefix} today`
    : days === 1
      ? `${prefix} yesterday`
      : days <= 7
        ? `${prefix} ${days} days ago`
        : `${prefix} ${new Date(parsed).toLocaleDateString()}`
}
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    document.body.append(textarea)
    textarea.select()
    const copied = document.execCommand("copy")
    textarea.remove()
    return copied
  } catch {
    return false
  }
}
export function LibraryApp() {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState("newest")
  const [rescanning, setRescanning] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [revealingIds, setRevealingIds] = useState<string[]>([])
  const [deletingIds, setDeletingIds] = useState<string[]>([])
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<LibraryItemSummary | null>(null)
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const generation = useRef(0)
  const loading = useRef(false)
  const acting = useRef(0)
  const dialogOpenRef = useRef(false)
  dialogOpenRef.current = confirmDeleteItem !== null
  async function load(mode: "initial" | "focus" | "rescan" | "retry" = "initial") {
    const rescan = mode === "rescan"
    const retry = mode === "retry"
    loading.current = true
    const current = ++generation.current
    if (rescan) setRescanning(true)
    if (retry) setRetrying(true)
    try {
      const next = await request<LibrarySnapshot>(
        rescan ? "/api/library/rescan" : "/api/library",
        rescan ? { method: "POST" } : undefined,
      )
      if (current !== generation.current) return
      setSnapshot(next)
      setError("")
      if (rescan) setStatus("Library rescanned.")
    } catch (error) {
      if (current === generation.current)
        setError(error instanceof Error ? error.message : String(error))
    } finally {
      if (current === generation.current) {
        loading.current = false
        setRescanning(false)
        setRetrying(false)
      }
    }
  }
  useEffect(() => {
    void load("initial")
    const cleanup = connectSettings((next) =>
      applyThemeToElement(document.documentElement, next.settings.theme),
    )
    const focus = () => {
      if (!loading.current && acting.current === 0) void load("focus")
    }
    const shortcut = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (
        event.key === "/" &&
        !dialogOpenRef.current &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !target?.closest("input,textarea,select,[contenteditable]")
      ) {
        event.preventDefault()
        document.getElementById("library-search")?.focus()
      }
    }
    window.addEventListener("focus", focus)
    document.addEventListener("keydown", shortcut)
    return () => {
      generation.current++
      cleanup()
      window.removeEventListener("focus", focus)
      document.removeEventListener("keydown", shortcut)
    }
  }, [])
  useEffect(() => {
    if (!openMenuId) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (!target?.closest(".action-menu-wrap")) setOpenMenuId(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuId(null)
    }
    document.addEventListener("mousedown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [openMenuId])
  useEffect(() => {
    if (!confirmDeleteItem) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deletingIds.includes(confirmDeleteItem.id)) {
        setConfirmDeleteItem(null)
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [confirmDeleteItem, deletingIds])
  async function reveal(item: LibraryItemSummary) {
    acting.current++
    setRevealingIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
    setError("")
    setStatus("")
    try {
      await request(`/api/library/${encodeURIComponent(item.id)}/open`, { method: "POST" })
      setStatus(`Opened folder for “${item.title}”.`)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      acting.current = Math.max(0, acting.current - 1)
      setRevealingIds((prev) => prev.filter((id) => id !== item.id))
    }
  }
  async function copyPath(item: LibraryItemSummary) {
    setError("")
    setStatus("")
    if (!item.path) {
      setError(`Path is unavailable for “${item.title}”.`)
      return
    }
    const copied = await copyTextToClipboard(item.path)
    if (copied) {
      setStatus(`Copied path for “${item.title}”.`)
    } else {
      setError(`Could not copy path for “${item.title}”.`)
    }
  }
  async function deletePaper(item: LibraryItemSummary) {
    acting.current++
    setDeletingIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
    setError("")
    setStatus("")
    try {
      const result = await request<{ ok: boolean; snapshot?: LibrarySnapshot }>(
        `/api/library/${encodeURIComponent(item.id)}`,
        { method: "DELETE" },
      )
      if (result.snapshot) {
        setSnapshot(result.snapshot)
      } else {
        setSnapshot((prev) => {
          if (!prev) return prev
          const remaining = prev.items.filter((entry) => entry.id !== item.id)
          return {
            ...prev,
            items: remaining,
            stats: {
              totalPapers: remaining.length,
              annotatedPapers: remaining.filter((entry) => entry.annotationCount > 0).length,
              totalAnnotations: remaining.reduce((sum, entry) => sum + entry.annotationCount, 0),
            },
          }
        })
      }
      setConfirmDeleteItem(null)
      setStatus(`Moved “${item.title}” to trash.`)
    } catch (error) {
      setConfirmDeleteItem(null)
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      acting.current = Math.max(0, acting.current - 1)
      setDeletingIds((prev) => prev.filter((id) => id !== item.id))
    }
  }
  const items = filterLibrary(snapshot?.items ?? [], query).sort((a, b) => {
    if (sort === "title") return a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
    if (sort === "notes") {
      return (
        b.annotationCount - a.annotationCount ||
        b.capturedAt.localeCompare(a.capturedAt) ||
        a.id.localeCompare(b.id)
      )
    }
    if (sort === "annotated") {
      if (a.lastAnnotatedAt && b.lastAnnotatedAt) {
        return b.lastAnnotatedAt.localeCompare(a.lastAnnotatedAt) || a.id.localeCompare(b.id)
      }
      if (a.lastAnnotatedAt) return -1
      if (b.lastAnnotatedAt) return 1
      return b.capturedAt.localeCompare(a.capturedAt) || a.id.localeCompare(b.id)
    }
    return (
      (sort === "oldest" ? 1 : -1) * a.capturedAt.localeCompare(b.capturedAt) ||
      a.id.localeCompare(b.id)
    )
  })
  return (
    <main>
      <div class="heading">
        <h1>
          <LibraryIcon size={21} />
          Library
        </h1>
        <div class="heading-actions">
          <Button
            disabled={rescanning}
            onClick={() => {
              void load("rescan")
            }}
          >
            <RefreshCwIcon />
            {rescanning ? "Scanning" : "Rescan"}
          </Button>
          <a class="htdr-btn htdr-btn-secondary" href="/settings">
            <SettingsIcon />
            Settings
          </a>
        </div>
      </div>
      <div class="tools">
        <SearchInput
          id="library-search"
          label="Search papers and notes"
          placeholder="Search titles, authors, identifiers, dates, or notes…"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <label>
          Sort{" "}
          <select
            aria-label="Sort papers"
            value={sort}
            onChange={(e) => setSort(e.currentTarget.value)}
          >
            <option value="newest">Newest saved</option>
            <option value="oldest">Oldest saved</option>
            <option value="annotated">Recently annotated</option>
            <option value="notes">Most annotated</option>
            <option value="title">Title A–Z</option>
          </select>
        </label>
      </div>
      <div class="counts" role="status">
        <span class="counts-summary">
          {snapshot ? (
            query.trim() ? (
              `Showing ${items.length} of ${snapshot.stats.totalPapers} papers`
            ) : (
              <>
                <span>{snapshot.stats.totalPapers} papers</span>
                <span class="meta-sep" aria-hidden="true">
                  ·
                </span>
                <span>{snapshot.stats.annotatedPapers} annotated</span>
                <span class="meta-sep" aria-hidden="true">
                  ·
                </span>
                <span>{snapshot.stats.totalAnnotations} annotations</span>
              </>
            )
          ) : (
            ""
          )}
        </span>
        <span>Press / to search</span>
      </div>
      {error && (
        <div class="notice" role="alert">
          {error}{" "}
          <Button
            disabled={retrying || rescanning}
            onClick={() => {
              void load("retry")
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {snapshot?.warnings.map((warning) => (
        <div class="notice" key={warning}>
          {warning}
        </div>
      ))}
      <div class="status" role="status">
        {status}
      </div>
      {snapshot &&
        (items.length === 0 ? (
          <div class="empty">
            <BookOpenIcon size={28} />
            <h2>
              {snapshot.items.length ? "No matching papers" : "Your reading shelf starts here"}
            </h2>
            <p>
              {snapshot.items.length
                ? "Try another title, author, identifier, or note."
                : "Capture an HTML paper with the browser connector to add it to your library."}
            </p>
            {snapshot.items.length ? (
              <Button onClick={() => setQuery("")}>Clear search</Button>
            ) : (
              <a class="htdr-btn htdr-btn-primary" href="/init">
                Set up browser capture
              </a>
            )}
          </div>
        ) : (
          <ul aria-label="Saved papers">
            {items.map((item) => {
              const originalUrl = safeExternalUrl(item.sourceUrl)
              const host = originalUrl ? sourceHost(item) : undefined
              const isArxivHost = host === "arxiv.org" || Boolean(host?.endsWith(".arxiv.org"))
              const formattedAuthors = normalizeAuthors(item.authors)
              const formattedDate = formatDate(item.date)
              const hostLink =
                originalUrl && host ? (
                  <a
                    href={originalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open original"
                    aria-label={`Open original for ${item.title} (${host})`}
                  >
                    {host}
                  </a>
                ) : undefined
              const textMetaParts = [
                item.arxivId ? (isArxivHost ? item.arxivId : `arXiv ${item.arxivId}`) : undefined,
                item.doi,
                formattedDate || undefined,
              ].filter((part): part is string => Boolean(part))
              return (
                <li class="paper" key={item.id}>
                  <h2>
                    <a
                      href={`/read/${encodeURIComponent(item.id)}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {item.title}
                    </a>
                  </h2>
                  {(formattedAuthors?.length || hostLink || textMetaParts.length > 0) && (
                    <div class="meta">
                      {formattedAuthors?.length ? (
                        <span class="authors" title={formattedAuthors.join(", ")}>
                          {formattedAuthors.join(", ")}
                        </span>
                      ) : null}
                      {(hostLink || textMetaParts.length > 0) && (
                        <div class="meta-details">
                          {hostLink}
                          {textMetaParts.flatMap((part, index) =>
                            index > 0
                              ? [
                                  <span key={`sep-${index}`} class="meta-sep" aria-hidden="true">
                                    ·
                                  </span>,
                                  part,
                                ]
                              : [part],
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  <div class="paper-footer">
                    <div class="activity">
                      <time
                        dateTime={item.capturedAt}
                        title={new Date(item.capturedAt).toLocaleString()}
                      >
                        {formatRelativeDate("Saved", item.capturedAt)}
                      </time>
                      {item.annotationCount > 0 && (
                        <>
                          <span class="meta-sep" aria-hidden="true">
                            ·
                          </span>
                          <span>
                            {item.annotationCount === 1
                              ? "1 annotation"
                              : `${item.annotationCount} annotations`}
                          </span>
                        </>
                      )}
                      {sort === "annotated" && item.lastAnnotatedAt && (
                        <>
                          <span class="meta-sep" aria-hidden="true">
                            ·
                          </span>
                          <time
                            dateTime={item.lastAnnotatedAt}
                            title={new Date(item.lastAnnotatedAt).toLocaleString()}
                          >
                            {formatRelativeDate("Annotated", item.lastAnnotatedAt)}
                          </time>
                        </>
                      )}
                    </div>
                    <div class="actions">
                      <a
                        class="htdr-btn htdr-btn-secondary action-icon-btn"
                        href={`/read/${encodeURIComponent(item.id)}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Read"
                        aria-label={`Read ${item.title}`}
                      >
                        <BookOpenTextIcon />
                      </a>
                      <Button
                        class="action-icon-btn"
                        disabled={revealingIds.includes(item.id) || deletingIds.includes(item.id)}
                        title="Reveal in folder"
                        aria-label={`Reveal ${item.title}`}
                        onClick={() => {
                          void reveal(item)
                        }}
                      >
                        <FolderOpenIcon />
                      </Button>
                      <div class="action-menu-wrap">
                        <Button
                          class="action-icon-btn"
                          disabled={deletingIds.includes(item.id)}
                          title="More actions"
                          aria-label={`More actions for ${item.title}`}
                          aria-haspopup="menu"
                          aria-expanded={openMenuId === item.id}
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpenMenuId((prev) => (prev === item.id ? null : item.id))
                          }}
                        >
                          <EllipsisVerticalIcon />
                        </Button>
                        {openMenuId === item.id && (
                          <div
                            class="action-menu"
                            role="menu"
                            aria-label={`Actions for ${item.title}`}
                          >
                            <button
                              type="button"
                              class="action-menu-item"
                              role="menuitem"
                              disabled={!item.path}
                              onClick={() => {
                                setOpenMenuId(null)
                                void copyPath(item)
                              }}
                            >
                              <CopyIcon />
                              Copy path
                            </button>
                            <button
                              type="button"
                              class="action-menu-item action-menu-item-danger"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null)
                                setConfirmDeleteItem(item)
                              }}
                            >
                              <TrashIcon />
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        ))}
      {confirmDeleteItem && (
        <div
          class="dialog-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingIds.includes(confirmDeleteItem.id)) {
              setConfirmDeleteItem(null)
            }
          }}
        >
          <div
            class="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            aria-describedby="delete-dialog-desc"
          >
            <h2 id="delete-dialog-title">Move paper to trash?</h2>
            <p id="delete-dialog-desc">
              Move “{confirmDeleteItem.title}” and its annotations to the system trash?
            </p>
            <div class="dialog-actions">
              <Button
                disabled={deletingIds.includes(confirmDeleteItem.id)}
                onClick={() => setConfirmDeleteItem(null)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={deletingIds.includes(confirmDeleteItem.id)}
                onClick={() => {
                  void deletePaper(confirmDeleteItem)
                }}
              >
                <TrashIcon />
                {deletingIds.includes(confirmDeleteItem.id) ? "Moving…" : "Move to trash"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

if (!document.getElementById("library-styles")) {
  const style = document.createElement("style")
  style.id = "library-styles"
  style.textContent = LIBRARY_CSS
  document.head.append(style)
}
const root = document.getElementById("library-root")
if (root) render(<LibraryApp />, root)
