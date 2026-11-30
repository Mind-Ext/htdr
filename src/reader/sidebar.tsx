import { useEffect, useRef, useState } from "preact/hooks"
import type { W3CAnnotation } from "../shared/types.ts"
import { DEFAULT_SETTINGS } from "../shared/settings.ts"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  LibraryIcon,
  ListIcon,
  NotebookIcon,
  PencilIcon,
  PlusIcon,
  SettingsIcon,
  SquareTextIcon,
  TrashIcon,
} from "../ui/icons.tsx"
import {
  activeSelection,
  annotations,
  extractAnnotationColor,
  extractNoteText,
  extractQuoteText,
  filteredAnnotations,
  formatAnnotationMarkdown,
  isFreeNoteAnnotation,
  isOutlineSidebarOpen,
  isReadOnlyMode,
  isSidebarOpen,
  MAX_OUTLINE_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_OUTLINE_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  minimapRightOffset,
  minimapTicks,
  outlineExpandedSet,
  type OutlineNode,
  outlineSidebarWidth,
  outlineTree,
  readerPalette,
  readerSettings,
  searchQuery,
  setOutlineSidebarOpen,
  setOutlineSidebarWidth,
  setSidebarWidth,
  sidebarWidth,
  toggleOutlineNodeExpanded,
  type HighlightColor,
} from "./state.ts"
import type { LayoutControls } from "./layout_controls.ts"

export interface SidebarLayerProps {
  onJumpToAnnotation: (annotationId: string) => void
  onSaveNote: (annotationId: string, noteText: string, color: HighlightColor) => void
  onDeleteAnnotation: (annotationId: string) => void
  onCreateFreeNote?: (noteText: string) => void
  layoutControls?: LayoutControls
}

function formatTimestamp(iso?: string): string {
  if (!iso) return ""
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ""
    return d.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

function shortcutTitle(label: string, shortcut: string): string {
  return shortcut ? `${label} (${shortcut.toUpperCase()})` : label
}

export function StickyNoteToggle() {
  const count = annotations.value.length
  const open = isSidebarOpen.value
  const shortcut = (readerSettings.value?.shortcuts ?? DEFAULT_SETTINGS.shortcuts)
    .toggleAnnotationSidebar

  return (
    <button
      id="htdr-sidebar-toggle"
      type="button"
      class="htdr-sticky-toggle"
      title={shortcutTitle(
        open ? "Close annotations sidebar" : "Open annotations sidebar",
        shortcut,
      )}
      aria-label="Annotations sidebar"
      aria-pressed={open}
      aria-keyshortcuts={shortcut || undefined}
      aria-expanded={open}
      aria-controls="htdr-sidebar-drawer"
      onClick={() => {
        const nextOpen = !isSidebarOpen.value
        isSidebarOpen.value = nextOpen
        if (
          nextOpen &&
          isOutlineSidebarOpen.value &&
          typeof window !== "undefined" &&
          window.innerWidth > 0 &&
          outlineSidebarWidth.value + sidebarWidth.value + 48 > window.innerWidth
        ) {
          setOutlineSidebarOpen(false)
        }
      }}
    >
      <NotebookIcon size={16} />
      {count > 0 && (
        <span class="htdr-badge-count" aria-hidden="true">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  )
}

export function SideStripMinimap({
  onJumpToAnnotation,
}: {
  onJumpToAnnotation: (annotationId: string) => void
}) {
  const ticks = minimapTicks.value
  const rightOffset = minimapRightOffset.value
  const [hoveredTickId, setHoveredTickId] = useState<string | null>(null)

  if (readerSettings.value?.minimapVisible === false || ticks.length === 0) return null

  return (
    <div
      id="htdr-minimap"
      class="htdr-minimap-strip"
      style={rightOffset > 0 ? { right: `${rightOffset}px` } : undefined}
      role="navigation"
      aria-label="Annotation minimap"
    >
      {ticks.map((tick) => {
        const palette = readerPalette.value[tick.color] ?? readerPalette.value.yellow
        const isHovered = hoveredTickId === tick.id
        const snippet = tick.quote.length > 90 ? `${tick.quote.slice(0, 90)}…` : tick.quote

        return (
          <button
            key={tick.id}
            type="button"
            class="htdr-minimap-tick"
            style={{
              top: `${Math.min(99, Math.max(0.5, tick.topPercent)).toFixed(2)}%`,
              backgroundColor: palette.hex,
            }}
            aria-label={snippet ? `Jump to highlight: ${snippet}` : "Jump to highlight"}
            onMouseEnter={() => setHoveredTickId(tick.id)}
            onMouseLeave={() => setHoveredTickId(null)}
            onFocus={() => setHoveredTickId(tick.id)}
            onBlur={() => setHoveredTickId(null)}
            onClick={(e) => {
              e.stopPropagation()
              onJumpToAnnotation(tick.id)
            }}
          >
            {isHovered && snippet && <span class="htdr-minimap-tooltip">{snippet}</span>}
          </button>
        )
      })}
    </div>
  )
}

interface AnnotationCardProps {
  annotation: W3CAnnotation
  readOnly: boolean
  onJump: (id: string) => void
  onSaveNote: (id: string, note: string, color: HighlightColor) => void
  onDelete: (id: string) => void
}

function SidebarAnnotationCard({
  annotation,
  readOnly,
  onJump,
  onSaveNote,
  onDelete,
}: AnnotationCardProps) {
  const id = String(annotation.id ?? "")
  const quote = extractQuoteText(annotation)
  const note = extractNoteText(annotation)
  const isFreeNote = isFreeNoteAnnotation(annotation)
  const color = extractAnnotationColor(annotation)
  const palette = readerPalette.value[color] ?? readerPalette.value.yellow
  const timestamp = formatTimestamp(annotation.modified ?? annotation.created)

  const [isEditing, setIsEditing] = useState(false)
  const [editDraft, setEditDraft] = useState(note)
  const [copied, setCopied] = useState(false)

  const isEditInvalid = isFreeNote && editDraft.trim().length === 0

  const saveEdit = () => {
    if (isEditInvalid) return
    onSaveNote(id, editDraft, color)
    setIsEditing(false)
  }

  const handleCopyMarkdown = (e: MouseEvent) => {
    e.stopPropagation()
    const md = formatAnnotationMarkdown(annotation)
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(md).catch(() => {})
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const cardAriaLabel = quote
    ? `Annotation: ${quote.slice(0, 60)}`
    : note
      ? `Document note: ${note.slice(0, 60)}`
      : "Document note"

  return (
    <div
      class={`htdr-sidebar-card ${isFreeNote ? "htdr-sidebar-card-static" : ""}`}
      tabIndex={isEditing || isFreeNote ? -1 : 0}
      role="article"
      aria-label={cardAriaLabel}
      onClick={() => {
        if (!isFreeNote && !isEditing && id) {
          onJump(id)
        }
      }}
      onKeyDown={(e) => {
        if (isFreeNote || isEditing || !id) return
        if (e.target !== e.currentTarget) return
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onJump(id)
        }
      }}
    >
      {quote && (
        <blockquote class="htdr-card-quote" style={{ borderLeftColor: palette.hex }}>
          {quote}
        </blockquote>
      )}

      {isEditing ? (
        <div class="htdr-sidebar-edit-box" onClick={(e) => e.stopPropagation()}>
          <textarea
            class="htdr-note-textarea"
            rows={3}
            aria-label="Edit annotation note"
            value={editDraft}
            onInput={(e) => setEditDraft((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault()
                saveEdit()
              } else if (e.key === "Escape") {
                e.preventDefault()
                setIsEditing(false)
              }
            }}
          />
          <div class="htdr-sidebar-edit-actions">
            <button type="button" class="htdr-text-btn" onClick={() => setIsEditing(false)}>
              Cancel
            </button>
            <button type="button" class="htdr-save-btn" disabled={isEditInvalid} onClick={saveEdit}>
              Save
            </button>
          </div>
        </div>
      ) : (
        note && <div class="htdr-card-note">{note}</div>
      )}

      <div class="htdr-card-meta">
        <span class="htdr-card-time">{timestamp}</span>
        <div class="htdr-card-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            class={`htdr-icon-btn htdr-copy-btn ${copied ? "copied" : ""}`}
            title={copied ? "Copied!" : "Copy as Markdown"}
            aria-label={copied ? "Copied!" : "Copy as Markdown"}
            onClick={handleCopyMarkdown}
          >
            <CopyIcon />
          </button>
          {!readOnly && (
            <>
              <button
                type="button"
                class="htdr-icon-btn htdr-edit-btn"
                title={note ? "Edit Note" : "Add Note"}
                aria-label="Edit Note"
                onClick={() => {
                  setEditDraft(note)
                  setIsEditing(true)
                }}
              >
                <PencilIcon />
              </button>
              <button
                type="button"
                class="htdr-icon-btn htdr-danger-btn"
                title="Delete"
                aria-label="Delete"
                onClick={() => onDelete(id)}
              >
                <TrashIcon />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export function SidebarLayer({
  onJumpToAnnotation,
  onSaveNote,
  onDeleteAnnotation,
  onCreateFreeNote,
  layoutControls,
}: SidebarLayerProps) {
  const open = isSidebarOpen.value
  const list = filteredAnnotations.value
  const totalCount = annotations.value.length
  const readOnly = isReadOnlyMode.value
  const width = sidebarWidth.value
  const [isResizing, setIsResizing] = useState(false)
  const [isComposingNote, setIsComposingNote] = useState(false)
  const [freeNoteDraft, setFreeNoteDraft] = useState("")
  const freeNoteInputRef = useRef<HTMLTextAreaElement | null>(null)
  const layout = layoutControls?.state.value
  const styleOverrideShortcut =
    readerSettings.value?.shortcuts.toggleStyleOverride ??
    DEFAULT_SETTINGS.shortcuts.toggleStyleOverride

  useEffect(() => {
    if (isComposingNote) {
      setTimeout(() => {
        freeNoteInputRef.current?.focus()
      }, 20)
    }
  }, [isComposingNote])

  const cancelFreeNote = () => {
    setFreeNoteDraft("")
    setIsComposingNote(false)
  }

  const submitFreeNote = () => {
    if (!onCreateFreeNote || freeNoteDraft.trim().length === 0) return
    onCreateFreeNote(freeNoteDraft)
    setFreeNoteDraft("")
    setIsComposingNote(false)
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.repeat ||
        activeSelection.value?.mode === "editor"
      ) {
        return
      }
      const target = event.composedPath?.()[0] ?? event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return
      }
      const shortcuts = readerSettings.value?.shortcuts ?? DEFAULT_SETTINGS.shortcuts
      const key = event.key.toLowerCase()

      if (shortcuts.toggleOutlineSidebar && key === shortcuts.toggleOutlineSidebar.toLowerCase()) {
        if (outlineTree.value.length > 0) {
          event.preventDefault()
          setOutlineSidebarOpen(!isOutlineSidebarOpen.value)
        }
      } else if (
        shortcuts.toggleAnnotationSidebar &&
        key === shortcuts.toggleAnnotationSidebar.toLowerCase()
      ) {
        event.preventDefault()
        const nextOpen = !isSidebarOpen.value
        isSidebarOpen.value = nextOpen
        if (
          nextOpen &&
          isOutlineSidebarOpen.value &&
          typeof window !== "undefined" &&
          window.innerWidth > 0 &&
          outlineSidebarWidth.value + sidebarWidth.value + 48 > window.innerWidth
        ) {
          setOutlineSidebarOpen(false)
        }
      } else if (
        layoutControls?.state.value.visible &&
        !event.shiftKey &&
        key === (shortcuts.toggleStyleOverride ?? DEFAULT_SETTINGS.shortcuts.toggleStyleOverride)
      ) {
        event.preventDefault()
        layoutControls.toggle()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [layoutControls])

  const handleResizeStart = (e: PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsResizing(true)

    const onPointerMove = (moveEvent: PointerEvent) => {
      const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 48)
      const nextWidth = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(maxAllowed, window.innerWidth - moveEvent.clientX),
      )
      setSidebarWidth(nextWidth)
    }

    const onPointerUp = () => {
      setIsResizing(false)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
  }

  const handleResizerKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 16
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      setSidebarWidth(width + step)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setSidebarWidth(width - step)
    }
  }

  return (
    <>
      <div class="htdr-page-controls" aria-hidden={open} inert={open}>
        <StickyNoteToggle />
        <OutlineToggle />
        {layoutControls && layout?.visible && (
          <div class="htdr-page-layout-controls">
            <button
              id="htdr-style-override"
              type="button"
              class="htdr-sticky-toggle"
              aria-label="Style override"
              aria-pressed={layout.active}
              aria-keyshortcuts={styleOverrideShortcut || undefined}
              title={shortcutTitle(
                layout.active ? "Disable style override" : "Enable style override",
                styleOverrideShortcut,
              )}
              onClick={() => layoutControls.toggle()}
            >
              <SquareTextIcon size={16} />
            </button>
            <div class="htdr-layout-feedback">
              <span class="htdr-layout-status" role="status">
                {layout.noFixFound ? "No layout fix found" : ""}
              </span>
            </div>
          </div>
        )}
      </div>
      <SideStripMinimap onJumpToAnnotation={onJumpToAnnotation} />
      <aside
        id="htdr-sidebar-drawer"
        class={`htdr-sidebar-drawer ${open ? "open" : ""} ${isResizing ? "resizing" : ""}`}
        style={{ width: `${width}px` }}
        aria-label="Annotations sidebar"
        aria-hidden={!open}
        inert={!open}
      >
        <div
          id="htdr-sidebar-resizer"
          class={`htdr-sidebar-resizer ${isResizing ? "active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize annotations sidebar"
          aria-valuenow={width}
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          tabIndex={open ? 0 : -1}
          title="Drag or use Left/Right arrows to resize sidebar"
          onPointerDown={handleResizeStart}
          onKeyDown={handleResizerKeyDown}
        />
        <div class="htdr-sidebar-header">
          <div class="htdr-sidebar-title-row">
            <div class="htdr-sidebar-title-group">
              <button
                id="htdr-sidebar-collapse"
                type="button"
                class="htdr-icon-btn"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
                onClick={() => {
                  isSidebarOpen.value = false
                }}
              >
                <ChevronRightIcon />
              </button>
              <span class="htdr-sidebar-title">
                Annotations {totalCount > 0 && <span class="htdr-count-pill">{totalCount}</span>}
              </span>
            </div>
            <div class="htdr-sidebar-header-controls">
              {!readOnly && onCreateFreeNote && (
                <button
                  id="htdr-btn-add-free-note"
                  type="button"
                  class="htdr-icon-btn htdr-add-note-btn"
                  title="Add document note"
                  aria-label="Add document note"
                  aria-expanded={isComposingNote}
                  onClick={() => {
                    if (isComposingNote) {
                      cancelFreeNote()
                    } else {
                      setIsComposingNote(true)
                    }
                  }}
                >
                  <PlusIcon size={15} />
                </button>
              )}
              {!readOnly && (
                <>
                  <a
                    id="htdr-sidebar-library"
                    href="/"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="htdr-icon-btn"
                    title="Open Library"
                    aria-label="Open Library"
                  >
                    <LibraryIcon size={15} />
                  </a>
                  <a
                    id="htdr-sidebar-settings"
                    href="/settings"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="htdr-icon-btn"
                    title="Open Settings"
                    aria-label="Open Settings"
                  >
                    <SettingsIcon size={15} />
                  </a>
                </>
              )}
            </div>
          </div>
          {open && layout?.visible && (
            <span class="htdr-layout-status" role="status">
              {layout.noFixFound ? "No layout fix found" : ""}
            </span>
          )}
          <input
            id="htdr-sidebar-search"
            type="search"
            class="htdr-search-input"
            aria-label="Filter quotes and notes"
            placeholder="Filter quotes & notes..."
            value={searchQuery.value}
            onInput={(e) => {
              searchQuery.value = (e.target as HTMLInputElement).value
            }}
          />
        </div>

        <div class="htdr-sidebar-list">
          {!readOnly && onCreateFreeNote && isComposingNote && (
            <div id="htdr-free-note-composer" class="htdr-sidebar-card htdr-sidebar-card-static">
              <textarea
                ref={freeNoteInputRef}
                id="htdr-free-note-input"
                class="htdr-note-textarea"
                rows={3}
                aria-label="New document note"
                placeholder="Add a note about this document... (Ctrl+Enter to save)"
                value={freeNoteDraft}
                onInput={(e) => setFreeNoteDraft((e.target as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault()
                    submitFreeNote()
                  } else if (e.key === "Escape") {
                    e.preventDefault()
                    cancelFreeNote()
                  }
                }}
              />
              <div class="htdr-sidebar-edit-actions">
                <button
                  id="htdr-free-note-cancel"
                  type="button"
                  class="htdr-text-btn"
                  onClick={cancelFreeNote}
                >
                  Cancel
                </button>
                <button
                  id="htdr-free-note-save"
                  type="button"
                  class="htdr-save-btn"
                  disabled={freeNoteDraft.trim().length === 0}
                  onClick={submitFreeNote}
                >
                  Save
                </button>
              </div>
            </div>
          )}

          {list.length === 0
            ? !isComposingNote && (
                <div class="htdr-sidebar-empty">
                  {totalCount === 0
                    ? readOnly
                      ? "No annotations in this archived copy."
                      : "Select text in the paper to highlight, or click + to add a document note."
                    : "No matching annotations."}
                </div>
              )
            : list.map((a, idx) => (
                <SidebarAnnotationCard
                  key={a.id ?? idx}
                  annotation={a}
                  readOnly={readOnly}
                  onJump={onJumpToAnnotation}
                  onSaveNote={onSaveNote}
                  onDelete={onDeleteAnnotation}
                />
              ))}
        </div>
      </aside>
    </>
  )
}

export interface OutlineSidebarLayerProps {
  onJumpToHeading: (headingId: string) => void
}

export function OutlineToggle() {
  const hasOutline = outlineTree.value.length > 0
  const open = isOutlineSidebarOpen.value
  const shortcut = (readerSettings.value?.shortcuts ?? DEFAULT_SETTINGS.shortcuts)
    .toggleOutlineSidebar

  if (!hasOutline) return null

  return (
    <button
      id="htdr-outline-toggle"
      type="button"
      class="htdr-sticky-toggle htdr-outline-toggle"
      title={shortcutTitle(open ? "Close outline sidebar" : "Open outline sidebar", shortcut)}
      aria-label="Outline sidebar"
      aria-pressed={open}
      aria-keyshortcuts={shortcut || undefined}
      aria-expanded={open}
      aria-controls="htdr-outline-drawer"
      onClick={() => {
        setOutlineSidebarOpen(!isOutlineSidebarOpen.value)
      }}
    >
      <ListIcon size={16} />
    </button>
  )
}

interface OutlineTreeItemProps {
  node: OutlineNode
  depth: number
  expandedSet: Set<string>
  onJumpToHeading: (headingId: string) => void
}

function OutlineTreeItem({ node, depth, expandedSet, onJumpToHeading }: OutlineTreeItemProps) {
  const hasChildren = node.children.length > 0
  const isExpanded = hasChildren && expandedSet.has(node.id)

  return (
    <li class="htdr-outline-item" data-level={node.level}>
      <div class="htdr-outline-row" style={{ paddingLeft: `${depth * 14 + 4}px` }}>
        {hasChildren ? (
          <button
            type="button"
            class={`htdr-outline-chevron ${isExpanded ? "expanded" : ""}`}
            aria-label={isExpanded ? `Collapse ${node.text}` : `Expand ${node.text}`}
            aria-expanded={isExpanded}
            title={isExpanded ? "Collapse subsections" : "Expand subsections"}
            onClick={(e) => {
              e.stopPropagation()
              toggleOutlineNodeExpanded(node.id)
            }}
          >
            <ChevronRightIcon size={13} />
          </button>
        ) : (
          <span class="htdr-outline-chevron-spacer" aria-hidden="true" />
        )}
        <button
          type="button"
          class={`htdr-outline-link htdr-outline-level-${node.level}`}
          title={node.text}
          onClick={() => onJumpToHeading(node.id)}
        >
          {node.text}
        </button>
      </div>
      {isExpanded && (
        <ul class="htdr-outline-sublist">
          {node.children.map((child) => (
            <OutlineTreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedSet={expandedSet}
              onJumpToHeading={onJumpToHeading}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

export function OutlineSidebarLayer({ onJumpToHeading }: OutlineSidebarLayerProps) {
  const open = isOutlineSidebarOpen.value
  const tree = outlineTree.value
  const width = outlineSidebarWidth.value
  const expandedSet = outlineExpandedSet.value
  const [isResizing, setIsResizing] = useState(false)

  const handleResizeStart = (e: PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsResizing(true)

    const onPointerMove = (moveEvent: PointerEvent) => {
      const maxAllowed = Math.min(MAX_OUTLINE_SIDEBAR_WIDTH, window.innerWidth - 48)
      const nextWidth = Math.max(MIN_OUTLINE_SIDEBAR_WIDTH, Math.min(maxAllowed, moveEvent.clientX))
      setOutlineSidebarWidth(nextWidth)
    }

    const onPointerUp = () => {
      setIsResizing(false)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
  }

  const handleResizerKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 16
    if (e.key === "ArrowRight") {
      e.preventDefault()
      setOutlineSidebarWidth(width + step)
    } else if (e.key === "ArrowLeft") {
      e.preventDefault()
      setOutlineSidebarWidth(width - step)
    }
  }

  return (
    <>
      <aside
        id="htdr-outline-drawer"
        class={`htdr-sidebar-drawer htdr-outline-drawer ${open ? "open" : ""} ${isResizing ? "resizing" : ""}`}
        style={{ width: `${width}px` }}
        aria-label="Outline sidebar"
        aria-hidden={!open}
        inert={!open}
      >
        <div
          id="htdr-outline-resizer"
          class={`htdr-sidebar-resizer htdr-outline-resizer ${isResizing ? "active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize outline sidebar"
          aria-valuenow={width}
          aria-valuemin={MIN_OUTLINE_SIDEBAR_WIDTH}
          aria-valuemax={MAX_OUTLINE_SIDEBAR_WIDTH}
          tabIndex={open ? 0 : -1}
          title="Drag or use Left/Right arrows to resize outline sidebar"
          onPointerDown={handleResizeStart}
          onKeyDown={handleResizerKeyDown}
        />
        <div class="htdr-sidebar-header">
          <div class="htdr-sidebar-title-row">
            <span class="htdr-sidebar-title">Outline</span>
            <div class="htdr-sidebar-header-controls">
              <button
                id="htdr-outline-collapse"
                type="button"
                class="htdr-icon-btn"
                title="Collapse outline sidebar"
                aria-label="Collapse outline sidebar"
                onClick={() => {
                  setOutlineSidebarOpen(false)
                }}
              >
                <ChevronLeftIcon />
              </button>
            </div>
          </div>
        </div>

        <nav class="htdr-sidebar-list htdr-outline-nav" aria-label="Document outline">
          {tree.length === 0 ? (
            <div class="htdr-sidebar-empty">No headings found in this paper.</div>
          ) : (
            <ul class="htdr-outline-tree">
              {tree.map((node) => (
                <OutlineTreeItem
                  key={node.id}
                  node={node}
                  depth={0}
                  expandedSet={expandedSet}
                  onJumpToHeading={onJumpToHeading}
                />
              ))}
            </ul>
          )}
        </nav>
      </aside>
    </>
  )
}
