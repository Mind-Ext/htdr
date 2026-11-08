import { StorageSection } from "./storage.tsx"
import { render } from "preact"
import { useEffect, useRef, useState } from "preact/hooks"
import {
  DEFAULT_SETTINGS,
  parseSettings,
  STYLE_MODES,
  type Settings,
  type SettingsSnapshot,
} from "../shared/settings.ts"
import { connectSettings } from "../shared/settings_client.ts"
import {
  HIGHLIGHT_COLORS,
  DESIGN_TOKENS_CSS,
  A11Y_BASELINE_CSS,
  applyThemeToElement,
  type HighlightColor,
} from "../ui/tokens.ts"
import { Button, ThemeToggle } from "../ui/primitives.tsx"
import {
  HtdrLogoIcon,
  SettingsIcon,
  PencilIcon,
  CheckIcon,
  RefreshCwIcon,
  TrashIcon,
  ExternalLinkIcon,
} from "../ui/icons.tsx"

const CSS = `${DESIGN_TOKENS_CSS}\n${A11Y_BASELINE_CSS}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  background: var(--htdr-bg-canvas);
  color: var(--htdr-text-primary);
  font:
    13px/1.5 system-ui,
    sans-serif;
}
a {
  color: var(--htdr-link);
}
button,
input,
select,
textarea {
  font: inherit;
}
header {
  border-bottom: 1px solid var(--htdr-border);
  background: var(--htdr-bg-surface);
}
.topbar {
  max-width: 1000px;
  margin: auto;
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 14px 24px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--htdr-text-primary);
  text-decoration: none;
  font-weight: 650;
}
.topbar nav {
  display: flex;
  gap: 20px;
  flex: 1;
}
.topbar nav a {
  text-decoration: none;
  color: var(--htdr-text-muted);
}
.topbar nav a[aria-current] {
  color: var(--htdr-text-primary);
  font-weight: 650;
}
fieldset {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
main {
  max-width: 1000px;
  margin: auto;
  padding: 28px 24px 100px;
}
h1 {
  font-size: 23px;
  margin: 0;
  display: flex;
  gap: 10px;
  align-items: center;
  font-weight: 600;
}
h2 {
  font-size: 14px;
  margin: 0 0 4px;
}
p {
  margin: 4px 0 16px;
  color: var(--htdr-text-muted);
}
.heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  margin-bottom: 22px;
}
.heading p {
  margin-bottom: 0;
}
.layout {
  display: grid;
  grid-template-columns: 145px minmax(0, 1fr);
  gap: 28px;
}
.sections {
  position: sticky;
  top: 20px;
  align-self: start;
  display: grid;
  gap: 6px;
}
.sections a {
  color: var(--htdr-text-muted);
  text-decoration: none;
  padding: 6px 8px;
  border-radius: 4px;
}
.sections a:hover {
  background: var(--htdr-bg-subtle);
}
section {
  background: var(--htdr-bg-surface);
  border: 1px solid var(--htdr-border);
  border-radius: 6px;
  margin-bottom: 16px;
  padding: 20px;
  scroll-margin-top: 20px;
}
.row {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: center;
  margin-top: 14px;
}
.row p {
  margin: 2px 0 0;
  font-size: 12px;
}
.field {
  display: grid;
  gap: 5px;
}
.defaults {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 16px;
}
input:not([type="checkbox"]):not([type="color"]),
select,
textarea {
  width: 100%;
  padding: 7px 8px;
  background: var(--htdr-bg-canvas);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
}
textarea {
  resize: vertical;
  min-height: 90px;
  font-family: ui-monospace, monospace;
  font-size: 12px;
}
input[type="color"] {
  width: 36px;
  height: 30px;
  padding: 2px;
  background: var(--htdr-bg-canvas);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
}
.style {
  border-top: 1px solid var(--htdr-border);
  margin-top: 16px;
  padding-top: 14px;
}
.style-fields {
  display: grid;
  grid-template-columns: 36px minmax(90px, 1fr) minmax(90px, 1fr) 70px 62px;
  gap: 8px;
  align-items: end;
}
.field-label {
  font-size: 11px;
  color: var(--htdr-text-muted);
}
.preview {
  margin-top: 10px;
  line-height: 1.9;
  color: var(--htdr-text-muted);
}
.preview span {
  color: var(--htdr-text-primary);
  padding: 2px 3px;
  box-decoration-break: clone;
}
.hint {
  font-size: 12px;
  color: var(--htdr-text-muted);
}
.prune-rule {
  border-top: 1px solid var(--htdr-border);
  padding-top: 14px;
  margin-top: 14px;
  display: grid;
  gap: 8px;
}
.prune-head {
  display: flex;
  gap: 8px;
  align-items: end;
}
.prune-head label {
  flex: 1;
}
.notice {
  padding: 10px 12px;
  border: 1px solid var(--htdr-border);
  border-left: 3px solid var(--htdr-status-warning);
  background: var(--htdr-bg-subtle);
  margin-bottom: 16px;
  border-radius: 4px;
}
.error {
  border-left-color: var(--htdr-status-danger);
}
.savebar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--htdr-bg-surface);
  border-top: 1px solid var(--htdr-border);
  z-index: 2;
}
.save-inner {
  max-width: 1000px;
  margin: auto;
  padding: 12px 24px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.save-inner [role="status"] {
  flex: 1;
  color: var(--htdr-text-muted);
}
.path {
  overflow-wrap: anywhere;
  font-family: ui-monospace, monospace;
  font-size: 12px;
}
.test-row {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.test-row input {
  flex: 1;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
.check {
  display: flex;
  gap: 8px;
  align-items: center;
}
.loading {
  padding: 40px;
}
@media (max-width: 760px) {
  .layout {
    grid-template-columns: 1fr;
    gap: 12px;
  }
  .sections {
    position: static;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
  }
  .heading {
    align-items: start;
    flex-direction: column;
  }
  .style-fields {
    grid-template-columns: 36px 1fr 1fr;
  }
  .style-fields .field:nth-last-child(-n + 2) {
    grid-column: auto;
  }
  .defaults {
    grid-template-columns: 1fr;
  }
  main {
    padding: 20px 14px 110px;
  }
  .topbar {
    padding: 12px 14px;
    gap: 16px;
  }
  .topbar nav {
    gap: 12px;
  }
  section {
    padding: 16px;
  }
  .save-inner {
    padding: 10px 14px;
  }
  .save-inner [role="status"] {
    font-size: 12px;
  }
}

`

type PruneRow = { host: string; selectors: string }
const rowsFor = (settings: Settings): PruneRow[] =>
  Object.entries(settings.pruneSelectors).map(([host, selectors]) => ({
    host,
    selectors: selectors.join("\n"),
  }))
const lines = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
export function SettingsApp() {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null)
  const [draft, setDraft] = useState<Settings>(structuredClone(DEFAULT_SETTINGS))
  const [rows, setRows] = useState<PruneRow[]>([])
  const [patterns, setPatterns] = useState("")
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const [url, setUrl] = useState("")
  const [testResult, setTestResult] = useState("")
  const dirty =
    snapshot !== null &&
    (JSON.stringify(draft) !== JSON.stringify(snapshot.settings) ||
      JSON.stringify(rows) !== JSON.stringify(rowsFor(snapshot.settings)) ||
      patterns !== snapshot.settings.scriptWhitelist.join("\n"))
  const latest = useRef({ dirty, revision: snapshot?.revision })
  latest.current = { dirty, revision: snapshot?.revision }
  function accept(next: SettingsSnapshot) {
    setSnapshot(next)
    setDraft(structuredClone(next.settings))
    setRows(rowsFor(next.settings))
    setPatterns(next.settings.scriptWhitelist.join("\n"))
    setConflict(false)
  }
  useEffect(
    () =>
      connectSettings(
        (next) => {
          if (!latest.current.revision) {
            accept(next)
            setError("")
            return
          }
          if (next.revision === latest.current.revision) {
            setSnapshot(next)
            return
          }
          if (latest.current.dirty) {
            setConflict(true)
            return
          }
          accept(next)
          setStatus("Settings updated from disk.")
          setError("")
        },
        "",
        () => setStatus("Connection interrupted. Reconnecting…"),
      ),
    [],
  )
  useEffect(() => {
    applyThemeToElement(document.documentElement, draft.theme)
  }, [draft.theme])
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault()
        event.returnValue = ""
      }
    }
    window.addEventListener("beforeunload", beforeUnload)
    return () => window.removeEventListener("beforeunload", beforeUnload)
  }, [dirty])
  const change = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value }))
    setStatus("")
    setError("")
  }
  async function reload() {
    setBusy(true)
    try {
      const response = await fetch("/api/settings")
      if (!response.ok) throw new Error("Could not reload settings.")
      accept((await response.json()) as SettingsSnapshot)
      setError("")
      setStatus("Saved settings loaded.")
    } catch (error) {
      setError(String(error instanceof Error ? error.message : error))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    setBusy(true)
    setError("")
    try {
      const hosts = rows.map((r) => r.host.trim().toLowerCase())
      if (new Set(hosts).size !== hosts.length)
        throw new Error("Each pruning host can appear only once.")
      const settings = parseSettings({
        ...draft,
        scriptWhitelist: lines(patterns),
        pruneSelectors: Object.fromEntries(rows.map((r, i) => [hosts[i], lines(r.selectors)])),
      })
      for (const selectors of Object.values(settings.pruneSelectors))
        for (const selector of selectors) {
          try {
            document.createDocumentFragment().querySelector(selector)
          } catch {
            throw new Error(`Invalid CSS selector: ${selector}`)
          }
        }
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": snapshot!.revision },
        body: JSON.stringify(settings),
      })
      const result = (await response.json()) as SettingsSnapshot & { error?: string }
      if (!response.ok) {
        if (response.status === 409) setConflict(true)
        throw new Error(result.error ?? "Could not save settings.")
      }
      accept(result)
      setStatus("Changes saved. Open readers have been updated.")
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  async function openEditor() {
    try {
      const response = await fetch("/api/settings/open", { method: "POST" })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(result.error)
      setStatus("Opened settings.json in the default application.")
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    }
  }
  async function testRegex() {
    setTestResult("")
    try {
      const response = await fetch("/api/settings/test-regex", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patterns: lines(patterns), url }),
      })
      const result = (await response.json()) as {
        error?: string
        allowed: boolean
        matches: { pattern: string; matches: boolean }[]
      }
      if (!response.ok) throw new Error(result.error)
      setTestResult(
        result.allowed
          ? `Allowed by: ${result.matches
              .filter((m) => m.matches)
              .map((m) => m.pattern)
              .join(", ")}`
          : "Blocked. No script rule matches this URL.",
      )
    } catch (error) {
      setTestResult(error instanceof Error ? error.message : String(error))
    }
  }
  if (!snapshot)
    return (
      <div class="loading" role="status">
        {error || status || "Loading settings…"}
        <Button
          onClick={() => {
            void reload()
          }}
        >
          Retry
        </Button>
      </div>
    )
  const styleSelect = (key: "defaultHighlightStyle" | "defaultAnnotationStyle", label: string) => (
    <label class="field">
      {label}
      <select
        value={draft[key]}
        onChange={(e) => change(key, e.currentTarget.value as HighlightColor)}
      >
        {HIGHLIGHT_COLORS.map((color) => (
          <option value={color}>{draft.styles[color].label}</option>
        ))}
      </select>
    </label>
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
            <a href="/">Library</a>
            <a href="/settings" aria-current="page">
              Settings
            </a>
            <a href="/init">Setup</a>
          </nav>
        </div>
      </header>
      <main>
        <div class="heading">
          <div>
            <h1>
              <SettingsIcon size={21} />
              Settings
            </h1>
            <p>Make this workspace yours. Changes apply when you save.</p>
          </div>
          <Button
            onClick={() => {
              void openEditor()
            }}
          >
            <PencilIcon />
            Edit in text editor
            <ExternalLinkIcon size={12} />
          </Button>
        </div>
        {snapshot.warning && (
          <div class="notice" role="alert">
            {snapshot.warning} The file has been preserved. Saving will replace its invalid
            contents.
          </div>
        )}
        {conflict && (
          <div class="notice" role="alert">
            Settings changed on disk while you were editing. Your draft is preserved. Reload saved
            settings to discard your draft and continue.
            <div>
              <Button
                disabled={busy}
                onClick={() => {
                  void reload()
                }}
              >
                <RefreshCwIcon />
                Reload saved settings
              </Button>
            </div>
          </div>
        )}
        {error && (
          <div class="notice error" role="alert">
            {error}
          </div>
        )}
        <fieldset class="layout" disabled={busy}>
          <nav class="sections" aria-label="Settings sections">
            <a href="#appearance">Appearance</a>
            <a href="#styles">Annotation styles</a>
            <a href="#media">Media archival</a>
            <a href="#scripts">Script rules</a>
            <a href="#pruning">DOM pruning</a>
            <a href="#storage">Library storage</a>
            <a href="#file">Settings file</a>
          </nav>
          <div>
            <section id="appearance">
              <h2>Appearance</h2>
              <p>Theme previews here before saving.</p>
              <div class="row">
                <div>
                  Color theme<p>Match your system, or choose light or dark.</p>
                </div>
                <ThemeToggle
                  currentTheme={draft.theme}
                  onChange={(theme) => change("theme", theme)}
                />
              </div>
              <div class="row">
                <label class="check">
                  <input
                    type="checkbox"
                    checked={draft.minimapVisible}
                    onChange={(e) => change("minimapVisible", e.currentTarget.checked)}
                  />
                  Show the reader minimap
                </label>
              </div>
            </section>
            <section id="styles">
              <h2>Annotation styles</h2>
              <p>
                Five reusable styles for highlights and notes. Shortcuts work while the selection
                toolbar is open.
              </p>
              <div class="defaults">
                {styleSelect("defaultHighlightStyle", "Default highlight style")}
                {styleSelect("defaultAnnotationStyle", "Default annotation style")}
              </div>
              {HIGHLIGHT_COLORS.map((key, index) => {
                const style = draft.styles[key]
                const edit = (patch: Partial<typeof style>) =>
                  change("styles", { ...draft.styles, [key]: { ...style, ...patch } })
                const fill = `${style.color}${Math.round(style.opacity * 255)
                  .toString(16)
                  .padStart(2, "0")}`
                return (
                  <div class="style" key={key}>
                    <div class="style-fields">
                      <label class="field">
                        <span class="field-label">Color</span>
                        <input
                          type="color"
                          value={style.color}
                          aria-label={`Style ${index + 1} color`}
                          onInput={(e) => edit({ color: e.currentTarget.value })}
                        />
                      </label>
                      <label class="field">
                        <span class="field-label">Label</span>
                        <input
                          value={style.label}
                          maxLength={80}
                          aria-label={`Style ${index + 1} label`}
                          onInput={(e) => edit({ label: e.currentTarget.value })}
                        />
                      </label>
                      <label class="field">
                        <span class="field-label">Mode</span>
                        <select
                          value={style.mode}
                          aria-label={`Style ${index + 1} mode`}
                          onChange={(e) =>
                            edit({ mode: e.currentTarget.value as typeof style.mode })
                          }
                        >
                          {STYLE_MODES.map((mode) => (
                            <option value={mode}>{mode.replaceAll("-", " ")}</option>
                          ))}
                        </select>
                      </label>
                      <label class="field">
                        <span class="field-label">Opacity</span>
                        <input
                          type="number"
                          min="0"
                          max="1"
                          step="0.05"
                          value={style.opacity}
                          aria-label={`Style ${index + 1} opacity`}
                          onInput={(e) => {
                            const opacity = e.currentTarget.valueAsNumber
                            if (Number.isFinite(opacity))
                              edit({ opacity: Math.max(0, Math.min(1, opacity)) })
                          }}
                        />
                      </label>
                      <label class="field">
                        <span class="field-label">Shortcut</span>
                        <input
                          value={style.shortcut}
                          maxLength={1}
                          inputMode="numeric"
                          aria-label={`Style ${index + 1} shortcut`}
                          onInput={(e) => edit({ shortcut: e.currentTarget.value })}
                        />
                      </label>
                    </div>
                    <div class="preview">
                      Preview:{" "}
                      <span
                        style={{
                          background: style.mode.includes("fill") ? fill : "transparent",
                          textDecoration: style.mode === "fill" ? "none" : "underline",
                          textDecorationStyle: style.mode === "wavy" ? "wavy" : "solid",
                          textDecorationColor: style.color,
                          textDecorationThickness: "2px",
                          textUnderlineOffset: "3px",
                        }}
                      >
                        A passage worth remembering.
                      </span>
                    </div>
                  </div>
                )
              })}
            </section>
            <section id="media">
              <h2>Media archival</h2>
              <p>
                Maximum file size for video and audio assets downloaded during capture. Set to 0 to
                disable downloading and keep external links.
              </p>
              <div class="defaults">
                <label class="field">
                  Video limit (MB)
                  <input
                    type="number"
                    min="0"
                    max="1024"
                    step="1"
                    value={draft.maxVideoSizeMb}
                    aria-label="Video limit (MB)"
                    onInput={(e) => {
                      const val = e.currentTarget.valueAsNumber
                      change("maxVideoSizeMb", Number.isFinite(val) ? Math.max(0, val) : 0)
                    }}
                  />
                  <span class="hint">0 to disable video download</span>
                </label>
                <label class="field">
                  Audio limit (MB)
                  <input
                    type="number"
                    min="0"
                    max="1024"
                    step="1"
                    value={draft.maxAudioSizeMb}
                    aria-label="Audio limit (MB)"
                    onInput={(e) => {
                      const val = e.currentTarget.valueAsNumber
                      change("maxAudioSizeMb", Number.isFinite(val) ? Math.max(0, val) : 0)
                    }}
                  />
                  <span class="hint">0 to disable audio download</span>
                </label>
              </div>
            </section>
            <section id="scripts">
              <h2>Third-party script rules</h2>
              <p>
                Allow matching external scripts in future captures. All other external scripts are
                blocked. Patterns are case insensitive.
              </p>
              <label class="field">
                Allowed URL patterns
                <textarea
                  spellcheck={false}
                  value={patterns}
                  onInput={(e) => {
                    setPatterns(e.currentTarget.value)
                    setTestResult("")
                  }}
                />
              </label>
              <div class="hint">One regular expression per line.</div>
              <div class="test-row">
                <input
                  aria-label="Script URL to test"
                  type="url"
                  placeholder="https://arxiv.org/static/example.js"
                  value={url}
                  onInput={(e) => {
                    setUrl(e.currentTarget.value)
                    setTestResult("")
                  }}
                />
                <Button
                  onClick={() => {
                    void testRegex()
                  }}
                  disabled={!url.trim()}
                >
                  Test URL
                </Button>
              </div>
              <div role="status" class="hint">
                {testResult}
              </div>
            </section>
            <section id="pruning">
              <h2>DOM pruning</h2>
              <p>
                Remove page clutter before fetching assets in future captures. Use * for all sites;
                host rules also apply to subdomains.
              </p>
              {rows.map((row, i) => (
                <div class="prune-rule">
                  <div class="prune-head">
                    <label class="field">
                      Host
                      <input
                        aria-label={`Pruning host ${i + 1}`}
                        value={row.host}
                        placeholder="example.org"
                        onInput={(e) =>
                          setRows(
                            rows.map((r, j) =>
                              j === i ? { ...r, host: e.currentTarget.value } : r,
                            ),
                          )
                        }
                      />
                    </label>
                    <Button
                      aria-label={`Remove pruning rule ${i + 1}`}
                      onClick={() => setRows(rows.filter((_, j) => j !== i))}
                    >
                      <TrashIcon />
                    </Button>
                  </div>
                  <label class="field">
                    CSS selectors
                    <textarea
                      spellcheck={false}
                      value={row.selectors}
                      onInput={(e) =>
                        setRows(
                          rows.map((r, j) =>
                            j === i ? { ...r, selectors: e.currentTarget.value } : r,
                          ),
                        )
                      }
                    />
                  </label>
                  <span class="hint">One selector per line.</span>
                </div>
              ))}
              <div class="row">
                <Button onClick={() => setRows([...rows, { host: "", selectors: "" }])}>
                  Add host rule
                </Button>
              </div>
            </section>
            <StorageSection archiveDir={snapshot.path.replace(/[/\\]settings\.json$/, "")} />
            <section id="file">
              <h2>Settings file</h2>
              <p>Edit this file directly to sync changes across open readers.</p>
              <div class="path">{snapshot.path}</div>
            </section>
          </div>
        </fieldset>
      </main>
      <div class="savebar">
        <div class="save-inner">
          <span role="status" aria-live="polite">
            {busy ? "Working…" : dirty ? "Unsaved changes" : status || "All changes saved"}
          </span>
          <Button
            onClick={() => {
              accept(snapshot)
              setError("")
              setStatus("")
            }}
            disabled={!dirty || busy || conflict}
          >
            Discard changes
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              void save()
            }}
            disabled={!dirty || busy || conflict}
          >
            <CheckIcon />
            Save changes
          </Button>
        </div>
      </div>
    </>
  )
}
const style = document.createElement("style")
style.textContent = CSS
document.head.appendChild(style)
const root = document.getElementById("settings-root")
if (root) render(<SettingsApp />, root)
