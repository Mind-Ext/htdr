import { SETTINGS_CSS } from "./styles.ts"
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
import { applyThemeToElement, resolveHighlightColors, type HighlightColor } from "../ui/tokens.ts"
import { Button, ThemeToggle } from "../ui/primitives.tsx"
import {
  ChevronRightIcon,
  PlusIcon,
  GripHorizontalIcon,
  LibraryIcon,
  RefreshCwIcon,
  SettingsIcon,
  TrashIcon,
} from "../ui/icons.tsx"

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
  const [savedEdits, setSavedEdits] = useState("")
  const [savedRows, setSavedRows] = useState("")
  const [savedPatterns, setSavedPatterns] = useState("")
  const [ruleErrors, setRuleErrors] = useState({ pruning: "", scripts: "" })
  const [retryable, setRetryable] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const pending = useRef<Settings | null>(null)
  const attempted = useRef("")
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const [url, setUrl] = useState("")
  const [testResult, setTestResult] = useState("")
  const edits = JSON.stringify(draft)
  const autoDirty = snapshot !== null && edits !== savedEdits
  const pruningDirty = snapshot !== null && JSON.stringify(rows) !== savedRows
  const scriptsDirty = snapshot !== null && patterns !== savedPatterns
  const dirty = autoDirty || pruningDirty || scriptsDirty
  const latest = useRef({ dirty, revision: snapshot?.revision })
  latest.current = { dirty, revision: snapshot?.revision }

  function accept(next: SettingsSnapshot) {
    attempted.current = ""
    setSavedEdits(JSON.stringify(next.settings))
    setSavedRows(JSON.stringify(rowsFor(next.settings)))
    setSavedPatterns(next.settings.scriptWhitelist.join("\n"))
    setRuleErrors({ pruning: "", scripts: "" })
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
          // The disk watcher can deliver our own write before the PUT response.
          if (
            pending.current &&
            JSON.stringify(next.settings) === JSON.stringify(pending.current)
          ) {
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

  useEffect(() => {
    if (attempted.current !== edits) attempted.current = ""
    if (!autoDirty || busy || saving || conflict || attempted.current === edits) return
    const timer = window.setTimeout(() => {
      void save()
    }, 350)
    return () => window.clearTimeout(timer)
  }, [edits, autoDirty, busy, saving, conflict, snapshot])

  async function save(section: "options" | "pruning" | "scripts" = "options") {
    if (pending.current || saving || busy || !snapshot || conflict) return
    if (section === "options") attempted.current = edits
    setSaving(true)
    if (section === "options") {
      setError("")
      setRetryable(false)
    } else {
      setRuleErrors((previous) => ({ ...previous, [section]: "" }))
    }
    let validated = false
    try {
      const pruneRules =
        section === "pruning"
          ? rows.map((r) => ({
              name: r.name.trim(),
              host: r.host.trim().toLowerCase(),
              selectors: lines(r.selectors),
              enabled: r.enabled,
              ...(r.isDefault ? { isDefault: true } : {}),
            }))
          : snapshot.settings.pruneRules
      const { pruneSelectors: _ignored, ...restDraft } =
        section === "options" ? draft : snapshot.settings
      const settings = parseSettings({
        ...restDraft,
        scriptWhitelist:
          section === "scripts" ? lines(patterns) : snapshot.settings.scriptWhitelist,
        pruneRules,
      })
      const markSaved = () => {
        if (section === "options") setSavedEdits(edits)
        else if (section === "pruning") setSavedRows(JSON.stringify(rows))
        else setSavedPatterns(patterns)
      }
      for (const rule of settings.pruneRules) {
        for (const selector of rule.selectors) {
          try {
            document.createDocumentFragment().querySelector(selector)
          } catch {
            throw new Error(`Invalid CSS selector: ${selector}`)
          }
        }
      }
      validated = true
      if (JSON.stringify(settings) === JSON.stringify(snapshot.settings)) {
        markSaved()
        return
      }
      pending.current = settings
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": snapshot.revision },
        body: JSON.stringify(settings),
      })
      const result = (await response.json()) as SettingsSnapshot & { error?: string }
      if (!response.ok) {
        if (response.status === 409) setConflict(true)
        throw new Error(result.error ?? "Could not save settings.")
      }
      latest.current.revision = result.revision
      // Keep raw text (including newlines and spaces) and any newer edits intact.
      setSnapshot(result)
      markSaved()
      if (section === "options") attempted.current = ""
      setStatus("Changes saved. Open readers have been updated.")
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (section === "options") {
        setError(message)
        setRetryable(validated)
      } else {
        setRuleErrors((previous) => ({ ...previous, [section]: message }))
      }
    } finally {
      pending.current = null
      setSaving(false)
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
      <main>
        <div class="heading">
          <div>
            <h1>
              <SettingsIcon size={21} />
              Settings
            </h1>
            {(error || status) && <p role="status">{error || status}</p>}
          </div>
          <div class="heading-actions">
            <a class="htdr-btn htdr-btn-secondary" href="/">
              <LibraryIcon />
              Library
            </a>
          </div>
        </div>
        {error && (
          <Button
            onClick={() => {
              void reload()
            }}
          >
            Retry
          </Button>
        )}
      </main>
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
            <p>Preferences save automatically. Apply script and pruning rule changes explicitly.</p>
          </div>
          <div class="heading-actions">
            <a class="htdr-btn htdr-btn-secondary" href="/">
              <LibraryIcon />
              Library
            </a>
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
                <div class="row">
                  <span>Color theme</span>
                  <ThemeToggle
                    currentTheme={draft.theme}
                    onChange={(theme) => change("theme", theme)}
                  />
                </div>
                <label class="row">
                  Show the reader minimap
                  <input
                    type="checkbox"
                    role="switch"
                    class="settings-switch"
                    checked={draft.minimapVisible}
                    onChange={(e) => change("minimapVisible", e.currentTarget.checked)}
                  />
                </label>
              </div>
              <div class="card" id="styles">
                <h3>Highlight styles</h3>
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
                          <span class="field-label">Name</span>
                          <input
                            value={style.label}
                            maxLength={80}
                            aria-label={`Style ${index + 1} name`}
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
                              <option value={mode}>
                                {mode
                                  .replaceAll("-", " ")
                                  .replace(/\b\w/g, (letter) => letter.toUpperCase())}
                              </option>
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
                          <GripHorizontalIcon />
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
                    <label class="shortcut-field" key={key}>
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
                      <span class="prune-title">
                        <ChevronRightIcon class="prune-chevron" />
                        {row.name.trim() || "Untitled rule"}
                      </span>
                      <div class="prune-controls" onClick={(e) => e.stopPropagation()}>
                        <label class="prune-toggle">
                          <input
                            type="checkbox"
                            role="switch"
                            class="settings-switch"
                            aria-label={`Enable ${row.name || `pruning rule ${i + 1}`}`}
                            checked={row.enabled}
                            onChange={(e) => {
                              const checked = e.currentTarget.checked
                              setRows((prev) =>
                                prev.map((r, j) => (j === i ? { ...r, enabled: checked } : r)),
                              )
                            }}
                          />
                        </label>
                      </div>
                    </summary>
                    <div class="prune-body">
                      <div class="prune-head">
                        <label class="field">
                          Name
                          <input
                            aria-label={`Pruning name ${i + 1}`}
                            value={row.name}
                            placeholder="Untitled rule"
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
                          : !row.host.trim() || !lines(row.selectors).length
                            ? "Complete the host and selectors before applying this rule."
                            : "One selector per line."}
                      </span>
                      {!row.isDefault && (
                        <Button
                          aria-label={`Remove pruning rule ${i + 1}`}
                          onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                        >
                          <TrashIcon />
                          Remove rule
                        </Button>
                      )}
                    </div>
                  </details>
                ))}
                <div class="row prune-add-rule">
                  <Button
                    onClick={() =>
                      setRows([
                        ...rows,
                        { name: "Untitled rule", host: "", selectors: "", enabled: true },
                      ])
                    }
                  >
                    <PlusIcon />
                    Add rule
                  </Button>
                </div>

                <div class="row">
                  <span class="hint">
                    {pruningDirty ? "Unapplied changes" : "All changes applied"}
                  </span>
                  <Button
                    disabled={!pruningDirty || busy || saving || conflict}
                    onClick={() => {
                      void save("pruning")
                    }}
                  >
                    Apply pruning rules
                  </Button>
                </div>
                {ruleErrors.pruning && (
                  <div class="notice error" role="alert">
                    {ruleErrors.pruning}
                  </div>
                )}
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
                <div class="hint">
                  One regular expression per line. Use Apply script rules to activate changes.
                </div>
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

                <div class="row">
                  <span class="hint">
                    {scriptsDirty ? "Unapplied changes" : "All changes applied"}
                  </span>
                  <Button
                    disabled={!scriptsDirty || busy || saving || conflict}
                    onClick={() => {
                      void save("scripts")
                    }}
                  >
                    Apply script rules
                  </Button>
                </div>
                {ruleErrors.scripts && (
                  <div class="notice error" role="alert">
                    {ruleErrors.scripts}
                  </div>
                )}
              </div>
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
            </section>
          </div>
        </fieldset>
      </main>
      <div class="savebar">
        <div class="save-inner">
          <span role="status" aria-live="polite">
            {busy
              ? "Loading…"
              : saving
                ? "Saving…"
                : conflict
                  ? "Auto-save paused: reload settings to continue"
                  : autoDirty
                    ? error
                      ? "Changes not saved"
                      : "Waiting to save…"
                    : pruningDirty || scriptsDirty
                      ? "Unapplied rule changes"
                      : status || "All changes saved"}
          </span>
          {autoDirty && error && retryable && !conflict && (
            <Button
              disabled={busy || saving}
              onClick={() => {
                void save()
              }}
            >
              Retry save
            </Button>
          )}
        </div>
      </div>
    </>
  )
}

if (!document.getElementById("settings-styles")) {
  const style = document.createElement("style")
  style.id = "settings-styles"
  style.textContent = SETTINGS_CSS
  document.head.appendChild(style)
}
const root = document.getElementById("settings-root")
if (root) render(<SettingsApp />, root)
