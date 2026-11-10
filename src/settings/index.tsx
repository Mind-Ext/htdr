import { LibraryFolderCard, StorageSection } from "./storage.tsx"
import { render } from "preact"
import { useEffect, useRef, useState } from "preact/hooks"
import {
  DEFAULT_SETTINGS,
  getOrderedStyleKeys,
  parseSettings,
  STYLE_MODES,
  type Settings,
  type SettingsSnapshot,
} from "../shared/settings.ts"
import { connectSettings } from "../shared/settings_client.ts"
import {
  DESIGN_TOKENS_CSS,
  A11Y_BASELINE_CSS,
  applyThemeToElement,
  resolveHighlightColors,
  type HighlightColor,
} from "../ui/tokens.ts"
import { Button, ThemeToggle } from "../ui/primitives.tsx"
import {
  CheckIcon,
  GripVerticalIcon,
  RefreshCwIcon,
  SettingsIcon,
  TrashIcon,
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
p {
  margin: 4px 0 16px;
  color: var(--htdr-text-muted);
}
.heading {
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
.settings-group {
  margin-bottom: 24px;
  scroll-margin-top: 20px;
}
.group-title {
  font-size: 16px;
  font-weight: 650;
  margin: 0 0 12px;
  color: var(--htdr-text-primary);
}
.card,
section:not(.settings-group) {
  background: var(--htdr-bg-surface);
  border: 1px solid var(--htdr-border);
  border-radius: 6px;
  margin-bottom: 16px;
  padding: 20px;
  scroll-margin-top: 20px;
}
.card h3,
section:not(.settings-group) h2 {
  font-size: 14px;
  margin: 0 0 4px;
  font-weight: 600;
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
.defaults,
.shortcuts-grid {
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
  grid-template-columns: 36px minmax(90px, 1fr) minmax(90px, 1fr) 70px 36px;
  gap: 8px;
  align-items: end;
}
.style-handle {
  width: 36px;
  height: 30px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
  color: var(--htdr-text-muted);
  cursor: grab;
  transition:
    background 0.12s ease,
    color 0.12s ease,
    border-color 0.12s ease;
}
.style-handle:hover {
  background: var(--htdr-bg-subtle);
  color: var(--htdr-text-primary);
}
.style-handle:active {
  cursor: grabbing;
}
.field-label {
  font-size: 11px;
  color: var(--htdr-text-muted);
}
.preview {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.preview-sample {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.5;
}
.preview-light {
  background: #faf9f8;
  color: #24201e;
  border: 1px solid var(--htdr-border);
}
.preview-light .preview-text {
  color: #24201e;
}
.preview-dark {
  background: #161413;
  color: #f3f0ee;
  border: 1px solid rgba(232, 227, 223, 0.14);
}
.preview-dark .preview-text {
  color: #f3f0ee;
}
.preview-badge {
  font-size: 10px;
  font-family: ui-monospace, monospace;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  opacity: 0.65;
  width: 38px;
  flex-shrink: 0;
  user-select: none;
}
.preview-text {
  padding: 1px 3px;
  border-radius: 2px;
}
.hint {
  font-size: 12px;
  color: var(--htdr-text-muted);
}
.prune-rule {
  border-top: 1px solid var(--htdr-border);
  padding-top: 12px;
  margin-top: 12px;
}
.prune-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: pointer;
  user-select: none;
  padding: 4px 0;
  gap: 12px;
}
.prune-summary:focus-visible {
  outline: 2px solid var(--htdr-focus);
  outline-offset: 2px;
  border-radius: 4px;
}
.prune-title {
  font-weight: 500;
  color: var(--htdr-text-primary);
}
.prune-controls {
  display: flex;
  align-items: center;
  gap: 12px;
}
.prune-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--htdr-text-muted);
  cursor: pointer;
  user-select: none;
}
.prune-toggle input[type="checkbox"] {
  cursor: pointer;
  margin: 0;
}
.prune-body {
  display: grid;
  gap: 10px;
  padding: 10px 0 4px;
}
.prune-head {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
input:disabled,
textarea:disabled {
  opacity: 0.7;
  cursor: not-allowed;
  background: var(--htdr-bg-subtle);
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
.folder-row {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.folder-row input {
  flex: 1 1 240px;
}
.status-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  font-size: 12px;
  flex-wrap: wrap;
}
.status-success {
  color: var(--htdr-status-success);
}
.status-error {
  color: var(--htdr-status-danger);
}
.actions {
  display: flex;
  gap: 8px;
  margin-top: 14px;
  flex-wrap: wrap;
}
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 16px;
  margin: 14px 0;
  font-size: 13px;
}
dt {
  color: var(--htdr-text-muted);
}
dd {
  margin: 0;
  font-family: ui-monospace, monospace;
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
  .style-fields {
    grid-template-columns: 36px 1fr 1fr;
  }
  .style-fields .field:nth-last-child(-n + 2) {
    grid-column: auto;
  }
  .defaults,
  .shortcuts-grid {
    grid-template-columns: 1fr;
  }
  main {
    padding: 20px 14px 110px;
  }
  .card,
  section:not(.settings-group) {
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

type PruneRow = {
  name: string
  host: string
  selectors: string
  enabled: boolean
  isDefault?: boolean
}
const rowsFor = (settings: Settings): PruneRow[] =>
  (settings.pruneRules ?? []).map((rule) => ({
    name: rule.name,
    host: rule.host,
    selectors: rule.selectors.join("\n"),
    enabled: rule.enabled,
    ...(rule.isDefault ? { isDefault: true } : {}),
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
      const pruneRules = rows.map((r) => ({
        name: r.name.trim(),
        host: r.host.trim().toLowerCase(),
        selectors: lines(r.selectors),
        enabled: r.enabled,
        ...(r.isDefault ? { isDefault: true } : {}),
      }))
      const { pruneSelectors: _ignored, ...restDraft } = draft
      const settings = parseSettings({
        ...restDraft,
        scriptWhitelist: lines(patterns),
        pruneRules,
      })
      for (const rule of settings.pruneRules) {
        for (const selector of rule.selectors) {
          try {
            document.createDocumentFragment().querySelector(selector)
          } catch {
            throw new Error(`Invalid CSS selector: ${selector}`)
          }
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

  const orderedKeys = getOrderedStyleKeys(draft)

  const reorderStyles = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= orderedKeys.length ||
      toIndex >= orderedKeys.length
    ) {
      return
    }
    const nextKeys = [...orderedKeys]
    const [movedKey] = nextKeys.splice(fromIndex, 1)
    nextKeys.splice(toIndex, 0, movedKey)
    const nextStyles = {} as Settings["styles"]
    for (const k of nextKeys) {
      nextStyles[k] = draft.styles[k]
    }
    change("styles", nextStyles)
  }

  const styleSelect = (key: "defaultHighlightStyle" | "defaultAnnotationStyle", label: string) => (
    <label class="field">
      {label}
      <select
        value={draft[key]}
        onChange={(e) => change(key, e.currentTarget.value as HighlightColor)}
      >
        {orderedKeys.map((color) => (
          <option value={color}>{draft.styles[color].label}</option>
        ))}
      </select>
    </label>
  )

  return (
    <>
      <main>
        <div class="heading">
          <div>
            <h1>
              <SettingsIcon size={21} />
              Settings
            </h1>
            <p>Make this workspace yours. Changes apply when you save.</p>
          </div>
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
            <a href="#reader">Reader</a>
            <a href="#library">Library</a>
            <a href="#ingestion">Ingestion</a>
          </nav>
          <div>
            <section id="reader" class="settings-group">
              <h2 class="group-title">Reader</h2>
              <div class="card" id="appearance">
                <h3>Appearance</h3>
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
              </div>
              <div class="card" id="styles">
                <h3>Highlight styles</h3>
                <p>Five reusable highlight styles for passages and notes.</p>
                <div class="defaults">
                  {styleSelect("defaultHighlightStyle", "Default highlight style")}
                  {styleSelect("defaultAnnotationStyle", "Default annotation style")}
                </div>
                {orderedKeys.map((key, index) => {
                  const style = draft.styles[key]
                  const edit = (patch: Partial<typeof style>) =>
                    change("styles", { ...draft.styles, [key]: { ...style, ...patch } })
                  const lightColors = resolveHighlightColors(style.color, style.opacity, "light")
                  const darkColors = resolveHighlightColors(style.color, style.opacity, "dark")
                  return (
                    <div
                      class="style"
                      key={key}
                      draggable={true}
                      onDragStart={(e) => {
                        e.dataTransfer?.setData("text/plain", String(index))
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"
                      }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        if (e.dataTransfer) e.dataTransfer.dropEffect = "move"
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        const fromStr = e.dataTransfer?.getData("text/plain")
                        if (fromStr !== undefined) {
                          const from = Number.parseInt(fromStr, 10)
                          if (Number.isFinite(from)) {
                            reorderStyles(from, index)
                          }
                        }
                      }}
                    >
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
                        <button
                          type="button"
                          class="style-handle"
                          aria-label={`Reorder style ${index + 1}`}
                          title="Click or drag to reorder"
                          onClick={() => {
                            if (index === 0) {
                              reorderStyles(0, 1)
                            } else {
                              reorderStyles(index, index - 1)
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowUp") {
                              e.preventDefault()
                              if (index > 0) reorderStyles(index, index - 1)
                            } else if (e.key === "ArrowDown") {
                              e.preventDefault()
                              if (index < orderedKeys.length - 1) reorderStyles(index, index + 1)
                            }
                          }}
                        >
                          <GripVerticalIcon />
                        </button>
                      </div>
                      <div class="preview">
                        <div class="preview-sample preview-light">
                          <span class="preview-badge">Light</span>
                          <span
                            class="preview-text"
                            style={{
                              backgroundColor: style.mode.includes("fill")
                                ? lightColors.rgba
                                : "transparent",
                              borderBottom:
                                style.mode === "fill"
                                  ? "none"
                                  : `2px solid ${lightColors.underline}`,
                            }}
                          >
                            A passage worth remembering.
                          </span>
                        </div>
                        <div class="preview-sample preview-dark">
                          <span class="preview-badge">Dark</span>
                          <span
                            class="preview-text"
                            style={{
                              backgroundColor: style.mode.includes("fill")
                                ? darkColors.rgba
                                : "transparent",
                              borderBottom:
                                style.mode === "fill"
                                  ? "none"
                                  : `2px solid ${darkColors.underline}`,
                            }}
                          >
                            A passage worth remembering.
                          </span>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div class="card" id="shortcuts">
                <h3>Keyboard shortcuts</h3>
                <p>
                  Single-key shortcuts without modifiers. Highlight style shortcuts apply while the
                  selection toolbar or annotation viewer is open.
                </p>
                <div class="shortcuts-grid">
                  {(
                    [
                      { key: "highlightStyle1", label: "Apply highlight style 1" },
                      { key: "highlightStyle2", label: "Apply highlight style 2" },
                      { key: "highlightStyle3", label: "Apply highlight style 3" },
                      { key: "highlightStyle4", label: "Apply highlight style 4" },
                      { key: "highlightStyle5", label: "Apply highlight style 5" },
                      { key: "toggleOutlineSidebar", label: "Toggle outline sidebar" },
                      { key: "toggleAnnotationSidebar", label: "Toggle annotation sidebar" },
                    ] as const
                  ).map(({ key, label }) => (
                    <label class="field" key={key}>
                      {label}
                      <input
                        type="text"
                        value={draft.shortcuts?.[key] ?? ""}
                        aria-label={label}
                        onKeyDown={(e) => {
                          if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Tab") return
                          if (e.key === "Backspace" || e.key === "Delete") {
                            e.preventDefault()
                            change("shortcuts", {
                              ...draft.shortcuts,
                              [key]: "",
                            })
                            return
                          }
                          if (e.key.length === 1 && !/\s/.test(e.key)) {
                            e.preventDefault()
                            change("shortcuts", {
                              ...draft.shortcuts,
                              [key]: e.key.toLowerCase(),
                            })
                          }
                        }}
                        onInput={(e) => {
                          const val = e.currentTarget.value.trim().slice(-1).toLowerCase()
                          change("shortcuts", {
                            ...draft.shortcuts,
                            [key]: val,
                          })
                        }}
                      />
                    </label>
                  ))}
                </div>
              </div>
            </section>
            <section id="library" class="settings-group">
              <h2 class="group-title">Library</h2>
              <LibraryFolderCard
                archiveDir={snapshot.path.replace(/[/\\]settings\.json$/, "")}
                theme={draft.theme}
                onLibraryChange={() => {
                  void reload()
                }}
              />
              <StorageSection archiveDir={snapshot.path.replace(/[/\\]settings\.json$/, "")} />
            </section>
            <section id="ingestion" class="settings-group">
              <h2 class="group-title">Ingestion</h2>
              <div class="card" id="media">
                <h3>Media archival</h3>
                <p>
                  Maximum file size for video and audio assets downloaded during capture. Set to 0
                  to disable downloading and keep external links.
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
              </div>
              <div class="card" id="scripts">
                <h3>Third-party script rules</h3>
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
              </div>
              <div class="card" id="pruning">
                <h3>DOM pruning</h3>
                <p>
                  Remove page clutter before fetching assets in future captures. Use * for all
                  sites; host rules also apply to subdomains.
                </p>
                {rows.map((row, i) => (
                  <details
                    class="prune-rule"
                    key={row.isDefault ? `default-${row.name}` : `custom-${i}`}
                  >
                    <summary class="prune-summary">
                      <span class="prune-title">{row.name.trim() || "Untitled rule"}</span>
                      <div class="prune-controls" onClick={(e) => e.stopPropagation()}>
                        <label class="prune-toggle">
                          <input
                            type="checkbox"
                            aria-label={`Enable ${row.name || `pruning rule ${i + 1}`}`}
                            checked={row.enabled}
                            onChange={(e) => {
                              const checked = e.currentTarget.checked
                              setRows((prev) =>
                                prev.map((r, j) => (j === i ? { ...r, enabled: checked } : r)),
                              )
                            }}
                          />
                          <span>{row.enabled ? "Enabled" : "Disabled"}</span>
                        </label>
                        {!row.isDefault && (
                          <Button
                            aria-label={`Remove pruning rule ${i + 1}`}
                            onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                          >
                            <TrashIcon />
                          </Button>
                        )}
                      </div>
                    </summary>
                    <div class="prune-body">
                      <div class="prune-head">
                        <label class="field">
                          Name
                          <input
                            aria-label={`Pruning name ${i + 1}`}
                            value={row.name}
                            placeholder="Global"
                            disabled={Boolean(row.isDefault)}
                            onInput={(e) => {
                              const value = e.currentTarget.value
                              setRows((prev) =>
                                prev.map((r, j) => (j === i ? { ...r, name: value } : r)),
                              )
                            }}
                          />
                        </label>
                        <label class="field">
                          Host
                          <input
                            aria-label={`Pruning host ${i + 1}`}
                            value={row.host}
                            placeholder="example.org"
                            disabled={Boolean(row.isDefault)}
                            onInput={(e) => {
                              const value = e.currentTarget.value
                              setRows((prev) =>
                                prev.map((r, j) => (j === i ? { ...r, host: value } : r)),
                              )
                            }}
                          />
                        </label>
                      </div>
                      <label class="field">
                        CSS selectors
                        <textarea
                          aria-label={`Pruning selectors ${i + 1}`}
                          spellcheck={false}
                          value={row.selectors}
                          disabled={Boolean(row.isDefault)}
                          onInput={(e) => {
                            const value = e.currentTarget.value
                            setRows((prev) =>
                              prev.map((r, j) => (j === i ? { ...r, selectors: value } : r)),
                            )
                          }}
                        />
                      </label>
                      <span class="hint">
                        {row.isDefault
                          ? "Default rules cannot be edited, but can be disabled."
                          : "One selector per line."}
                      </span>
                    </div>
                  </details>
                ))}
                <div class="row">
                  <Button
                    onClick={() =>
                      setRows([...rows, { name: "", host: "", selectors: "", enabled: true }])
                    }
                  >
                    Add rule
                  </Button>
                </div>
              </div>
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
