import { render } from "preact"
import { useEffect, useRef, useState } from "preact/hooks"
import { filterLibrary, type LibraryItemSummary, type LibrarySnapshot } from "../shared/library.ts"
import { connectSettings } from "../shared/settings_client.ts"
import { A11Y_BASELINE_CSS, DESIGN_TOKENS_CSS, applyThemeToElement } from "../ui/tokens.ts"
import { Badge, Button, SearchInput } from "../ui/primitives.tsx"
import {
  BookOpenIcon,
  CopyIcon,
  FolderOpenIcon,
  HtdrLogoIcon,
  NotebookIcon,
  RefreshCwIcon,
  SettingsIcon,
} from "../ui/icons.tsx"

const CSS = `${DESIGN_TOKENS_CSS}\n${A11Y_BASELINE_CSS}
body { margin:0; background:var(--htdr-bg-canvas); color:var(--htdr-text-primary); font:13px/1.5 system-ui,sans-serif; }
a { color:var(--htdr-link); } header { border-bottom:1px solid var(--htdr-border); background:var(--htdr-bg-surface); }
.topbar, main { max-width:1040px; margin:auto; padding:18px 28px; } .topbar, .heading, .tools, .actions, .counts { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.topbar { justify-content:space-between; padding-block:12px; } .brand { display:flex; align-items:center; gap:8px; font-size:18px; font-weight:700; text-decoration:none; color:var(--htdr-text-primary); }
nav { display:flex; gap:16px; } main { padding-top:36px; } h1 { font-size:26px; margin:0; letter-spacing:-.6px; } h2 { font-size:15px; margin:0 0 5px; line-height:1.5; }
p { margin:5px 0 16px; color:var(--htdr-text-muted); } .heading { justify-content:space-between; margin-bottom:22px; }
.tools { flex-wrap:nowrap; margin-bottom:16px; } .tools input { flex:1; min-width:0; padding:10px 12px; } select { padding:9px; background:var(--htdr-bg-surface); color:var(--htdr-text-primary); border:1px solid var(--htdr-border); border-radius:4px; font:inherit; max-width:100%; }
.counts { justify-content:space-between; color:var(--htdr-text-muted); margin-bottom:10px; font-size:12px; }
ul { list-style:none; padding:0; margin:0; border:1px solid var(--htdr-border); border-radius:7px; overflow:hidden; }
.paper { background:var(--htdr-bg-surface); padding:18px 20px; border-bottom:1px solid var(--htdr-border); } .paper:last-child { border-bottom:0; } h2 a { color:var(--htdr-text-primary); text-decoration:none; } h2 a:hover { text-decoration:underline; }
.meta { color:var(--htdr-text-muted); overflow-wrap:anywhere; margin-bottom:10px; } .authors { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:100%; } .paper-footer { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; } .activity { display:flex; align-items:center; gap:10px; color:var(--htdr-text-dim); font-size:12px; }
.actions { gap:5px; } .empty { text-align:center; padding:60px 20px; background:var(--htdr-bg-surface); border:1px dashed var(--htdr-border); border-radius:7px; } .empty h2 { font-size:18px; } .notice { margin:12px 0; padding:12px; background:var(--htdr-bg-subtle); border:1px solid var(--htdr-border); border-radius:5px; overflow-wrap:anywhere; } [role=alert] { color:var(--htdr-status-danger); } .status { min-height:24px; color:var(--htdr-text-muted); }
@media(max-width:600px) { .topbar, main { padding:16px; } main { padding-top:24px; } .tools { flex-wrap:wrap; } .tools input { flex-basis:100%; } .paper { padding:14px; } .actions { flex-wrap:wrap; } }
`

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  const result = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(result.error || "Library request failed. Try again.")
  return result
}
function source(item: LibraryItemSummary): string {
  try {
    return item.sourceUrl ? new URL(item.sourceUrl).hostname.replace(/^www\./, "") : "Local paper"
  } catch {
    return "Local paper"
  }
}
function savedDate(iso: string): string {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000))
  return days === 0
    ? "Saved today"
    : days === 1
      ? "Saved yesterday"
      : days < 30
        ? `Saved ${days} days ago`
        : `Saved ${new Date(iso).toLocaleDateString()}`
}
export function LibraryApp() {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState("newest")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const generation = useRef(0)
  const loading = useRef(false)
  const acting = useRef(false)
  async function load(rescan = false) {
    loading.current = true
    const current = ++generation.current
    setBusy(true)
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
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    void load()
    const cleanup = connectSettings((next) =>
      applyThemeToElement(document.documentElement, next.settings.theme),
    )
    const focus = () => {
      if (!loading.current && !acting.current) void load()
    }
    const shortcut = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (
        event.key === "/" &&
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
  async function action(item: LibraryItemSummary, kind: "copy" | "open") {
    acting.current = true
    setBusy(true)
    setError("")
    setStatus("")
    try {
      const path = `/api/library/${encodeURIComponent(item.id)}`
      if (kind === "copy") {
        await navigator.clipboard.writeText(
          new URL(`/read/${encodeURIComponent(item.id)}/`, window.location.origin).href,
        )
        setStatus(`Copied link to “${item.title}”.`)
      } else if (kind === "open") {
        await request(`${path}/open`, { method: "POST" })
        setStatus(`Opened folder for “${item.title}”.`)
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      acting.current = false
      setBusy(false)
    }
  }
  const items = filterLibrary(snapshot?.items ?? [], query).sort((a, b) =>
    sort === "title"
      ? a.title.localeCompare(b.title)
      : sort === "notes"
        ? b.annotationCount - a.annotationCount || a.title.localeCompare(b.title)
        : (sort === "oldest" ? 1 : -1) * a.capturedAt.localeCompare(b.capturedAt) ||
          a.id.localeCompare(b.id),
  )
  return (
    <>
      <header>
        <div class="topbar">
          <a class="brand" href="/">
            <HtdrLogoIcon />
            htdr
          </a>
          <nav aria-label="Main navigation">
            <a href="/" aria-current="page">
              Library
            </a>
            <a href="/settings">
              <SettingsIcon /> Settings
            </a>
            <a href="/init">Setup</a>
          </nav>
        </div>
      </header>
      <main>
        <div class="heading">
          <div>
            <h1>Your library</h1>
            <p>Saved papers, ready to read. Use Reveal to manage files, then Rescan to refresh.</p>
          </div>
          <Button
            disabled={busy}
            onClick={() => {
              void load(true)
            }}
          >
            <RefreshCwIcon />
            {busy ? "Working…" : "Rescan"}
          </Button>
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
              <option value="title">Title A–Z</option>
              <option value="notes">Most annotated</option>
            </select>
          </label>
        </div>
        <div class="counts" role="status">
          {snapshot
            ? query.trim()
              ? `Showing ${items.length} of ${snapshot.stats.totalPapers} papers`
              : `${snapshot.stats.totalPapers} papers · ${snapshot.stats.annotatedPapers} annotated · ${snapshot.stats.totalAnnotations} annotations`
            : "Loading library…"}
          <span>Press / to search</span>
        </div>
        {error && (
          <div class="notice" role="alert">
            {error}{" "}
            <Button
              disabled={busy}
              onClick={() => {
                void load()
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
        {snapshot && items.length === 0 ? (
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
            {items.map((item) => (
              <li class="paper" key={item.id}>
                <h2>
                  <a href={`/read/${encodeURIComponent(item.id)}/`}>{item.title}</a>
                </h2>
                <div class="meta">
                  {item.authors?.length ? (
                    <span class="authors" title={item.authors.join(", ")}>
                      {item.authors.join(", ")}
                    </span>
                  ) : null}
                  {[
                    item.date,
                    source(item),
                    item.arxivId ? `arXiv ${item.arxivId}` : undefined,
                    item.doi,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                <div class="paper-footer">
                  <div class="activity">
                    <Badge>
                      <NotebookIcon />
                      {item.annotationCount} annotations
                    </Badge>
                    <time
                      dateTime={item.capturedAt}
                      title={new Date(item.capturedAt).toLocaleString()}
                    >
                      {savedDate(item.capturedAt)}
                    </time>
                  </div>
                  <div class="actions">
                    <a
                      class="htdr-btn htdr-btn-primary"
                      href={`/read/${encodeURIComponent(item.id)}/`}
                    >
                      <BookOpenIcon />
                      Read
                    </a>
                    <Button
                      disabled={busy}
                      aria-label={`Copy link to ${item.title}`}
                      onClick={() => {
                        void action(item, "copy")
                      }}
                    >
                      <CopyIcon />
                      Copy link
                    </Button>
                    <Button
                      disabled={busy}
                      aria-label={`Reveal ${item.title}`}
                      onClick={() => {
                        void action(item, "open")
                      }}
                    >
                      <FolderOpenIcon />
                      Reveal
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  )
}
const style = document.createElement("style")
style.textContent = CSS
document.head.append(style)
const root = document.getElementById("library-root")
if (root) render(<LibraryApp />, root)
