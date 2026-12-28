import { useRef } from "preact/hooks"
import { Button } from "../ui/primitives.tsx"
import { ChevronRightIcon, PlusIcon, TrashIcon } from "../ui/icons.tsx"

export interface SiteRow {
  id: number
  name: string
  host: string
  selectors: string
  enabled: boolean
  styleCss: string
  styleEnabled: boolean
  isDefault?: boolean
}

interface SiteRulesProps {
  rows: SiteRow[]
  savedRowsById: ReadonlyMap<number, SiteRow>
  dirtyRowIds: ReadonlySet<number>
  controlsDisabled: boolean
  errors: ReadonlyMap<number, string>
  onUpdate: (id: number, fields: Partial<SiteRow>) => void
  onAdd: () => void
  onSave: (row: SiteRow, remove?: boolean) => void
}

const displayName = (row: SiteRow) => row.name.trim() || "Untitled rule"

export function SiteRules({
  rows,
  savedRowsById,
  dirtyRowIds,
  controlsDisabled,
  errors,
  onUpdate,
  onAdd,
  onSave,
}: SiteRulesProps) {
  const openedDrafts = useRef(new WeakSet<HTMLDetailsElement>())
  const groups = new Map<string | number, { row: SiteRow; i: number }[]>()
  rows.forEach((row, i) => {
    const host = savedRowsById.get(row.id)?.host.trim().toLowerCase()
    const key = host || row.id
    const group = groups.get(key)
    if (group) group.push({ row, i })
    else groups.set(key, [{ row, i }])
  })

  const compareNames = (a: SiteRow, b: SiteRow) => {
    const savedA = savedRowsById.get(a.id)
    const savedB = savedRowsById.get(b.id)
    if (!savedA || !savedB) return Number(!savedA) - Number(!savedB)
    return displayName(savedA).localeCompare(displayName(savedB), undefined, {
      sensitivity: "base",
    })
  }
  const globalGroup = groups.get("*")
  const sortedGroups = Array.from(groups.values())
    .filter((group) => group !== globalGroup)
    .sort((a, b) => compareNames(a[0].row, b[0].row))
  if (globalGroup) sortedGroups.unshift(globalGroup)

  return (
    <section id="sites" class="settings-group">
      <h2 class="group-title">Sites</h2>
      <div class="card" id="pruning">
        <h3>Site rules</h3>
        <p>
          Separate hosts with commas. Rules also apply to subdomains. Use * to prune on all sites.
        </p>
        {sortedGroups.map((entries) => {
          const [{ row: first }] = entries
          const host = (savedRowsById.get(first.id)?.host ?? first.host).trim()
          const builtIn = entries.find(({ row }) => row.isDefault)?.row
          const sortedEntries = entries.toSorted((a, b) => compareNames(a.row, b.row))
          return (
            <details
              class="prune-rule"
              key={first.id}
              ref={(details) => {
                if (details && !savedRowsById.has(first.id) && !openedDrafts.current.has(details)) {
                  details.open = true
                  openedDrafts.current.add(details)
                }
              }}
            >
              <summary class="prune-summary">
                <span class="prune-title">
                  <ChevronRightIcon class="prune-chevron" />
                  {displayName(first)}
                </span>
                {host && <span class="hint">{host}</span>}
              </summary>
              {sortedEntries.map(({ row, i }) => {
                const update = (fields: Partial<SiteRow>) => onUpdate(row.id, fields)
                const hasCss = Boolean(row.styleCss.trim())
                const rowDirty = dirtyRowIds.has(row.id)
                const error = errors.get(row.id)
                const name = displayName(row)
                return (
                  <div class="prune-body" key={row.id}>
                    {entries.length > 1 && (
                      <h4>
                        {name}
                        {!row.isDefault && builtIn && name === displayName(builtIn)
                          ? " (custom)"
                          : ""}
                      </h4>
                    )}
                    <div class="prune-head">
                      <label class="field">
                        Name
                        <input
                          aria-label={`Rule name ${i + 1}`}
                          value={row.isDefault ? displayName(row) : row.name}
                          placeholder="Untitled rule"
                          readOnly={row.isDefault}
                          onInput={(e) => update({ name: e.currentTarget.value })}
                        />
                      </label>
                      <label class="field">
                        Host
                        <input
                          aria-label={`Rule host ${i + 1}`}
                          value={row.host}
                          placeholder="example.org, example.com"
                          readOnly={row.isDefault}
                          onInput={(e) => update({ host: e.currentTarget.value })}
                        />
                      </label>
                    </div>
                    <div class="row">
                      <span id={`prune-selectors-label-${row.id}`}>Pruning selectors</span>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-labelledby={`prune-selectors-label-${row.id}`}
                        class="settings-switch"
                        checked={row.enabled}
                        onChange={(e) => update({ enabled: e.currentTarget.checked })}
                      />
                    </div>
                    <textarea
                      aria-label={`Pruning selectors ${i + 1}`}
                      spellcheck={false}
                      rows={4}
                      value={row.selectors}
                      readOnly={row.isDefault}
                      onInput={(e) => update({ selectors: e.currentTarget.value })}
                    />
                    <span class="hint">One CSS selector per line. Applies to future captures.</span>
                    {(row.host.trim() !== "*" || hasCss) && (
                      <>
                        <div class="row">
                          <span id={`style-override-label-${row.id}`}>Style override</span>
                          <input
                            type="checkbox"
                            role="switch"
                            aria-labelledby={`style-override-label-${row.id}`}
                            class="settings-switch"
                            checked={row.styleEnabled}
                            onChange={(e) => update({ styleEnabled: e.currentTarget.checked })}
                          />
                        </div>
                        <textarea
                          aria-label={`Style override CSS ${i + 1}`}
                          spellcheck={false}
                          rows={6}
                          value={row.styleCss}
                          readOnly={row.isDefault}
                          onInput={(e) => update({ styleCss: e.currentTarget.value })}
                        />
                        <span class="hint">
                          {row.isDefault && !hasCss
                            ? "No built-in style override for this site."
                            : "Applies when opening saved articles."}
                        </span>
                      </>
                    )}
                    {row.isDefault ? (
                      <span class="hint">Default rules cannot be edited, but can be disabled.</span>
                    ) : (
                      <div class="row site-rule-actions">
                        <div class="rule-save">
                          <Button
                            disabled={!rowDirty || controlsDisabled}
                            onClick={() => onSave(row)}
                          >
                            Save rule
                          </Button>
                          <span class="hint" role="status">
                            {rowDirty ? "Unsaved changes" : ""}
                          </span>
                        </div>
                        <Button disabled={controlsDisabled} onClick={() => onSave(row, true)}>
                          <TrashIcon />
                          Remove rule
                        </Button>
                      </div>
                    )}
                    {error && (
                      <>
                        <div class="notice error" role="alert">
                          {error}
                        </div>
                        {row.isDefault && (
                          <Button disabled={controlsDisabled} onClick={() => onSave(row)}>
                            Retry save
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )
              })}
            </details>
          )
        })}
        <div class="row prune-add-rule">
          <Button onClick={onAdd}>
            <PlusIcon />
            Add rule
          </Button>
        </div>
      </div>
    </section>
  )
}
