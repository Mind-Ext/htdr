import { useEffect, useRef, useState } from "preact/hooks"
import {
  activeSelection,
  annotations,
  extractAnnotationColor,
  extractNoteText,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_PALETTE,
  type HighlightColor,
  highlightStyleConfig,
  isReadOnlyMode,
} from "./state.ts"

// --- Compact SVG Icons (Lucide-aligned) ---

export function HighlighterIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="m9 11-6 6v3h9l3-3" />
      <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
    </svg>
  )
}

export function MessageSquareIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" />
    </svg>
  )
}

export function PencilIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </svg>
  )
}

export function TrashIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  )
}

export function CheckIcon({ color = "#ffffff" }: { color?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

export function CloseIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

export function ChevronRightIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

export function NotebookIcon({ color = "#f4f4f5" }: { color?: string }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M2 6h4" />
      <path d="M2 10h4" />
      <path d="M2 14h4" />
      <path d="M2 18h4" />
      <rect width="16" height="20" x="4" y="2" rx="2" />
      <path d="M16 2v20" />
    </svg>
  )
}

export function CopyIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  )
}

// --- Annotation Layer Props ---

export interface AnnotatorLayerProps {
  onConfirmHighlight: (annotationId: string, color: HighlightColor) => void
  onSaveNote: (annotationId: string, noteText: string, color: HighlightColor) => void
  onDeleteAnnotation: (annotationId: string) => void
  onCancelSelection?: () => void
}

export function AnnotatorPopup({
  onConfirmHighlight,
  onSaveNote,
  onDeleteAnnotation,
  onCancelSelection,
}: AnnotatorLayerProps) {
  const sel = activeSelection.value
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const popupRef = useRef<HTMLDivElement | null>(null)

  const currentAnno = sel ? annotations.value.find((a) => a.id === sel.annotationId) : undefined

  const initialColor = currentAnno
    ? extractAnnotationColor(currentAnno, highlightStyleConfig.value.color)
    : highlightStyleConfig.value.color

  const [draftNote, setDraftNote] = useState<string>(sel?.initialNote ?? "")
  const [selectedColor, setSelectedColor] = useState<HighlightColor>(initialColor)

  useEffect(() => {
    if (!sel) return
    const existingNote =
      sel.initialNote !== undefined
        ? sel.initialNote
        : currentAnno
          ? extractNoteText(currentAnno)
          : ""
    setDraftNote(existingNote)
    const existingColor = currentAnno
      ? extractAnnotationColor(currentAnno, highlightStyleConfig.value.color)
      : highlightStyleConfig.value.color
    setSelectedColor(existingColor)

    if (sel.mode === "editor") {
      setTimeout(() => {
        textareaRef.current?.focus()
      }, 20)
    }
  }, [sel?.annotationId, sel?.mode, currentAnno])

  if (!sel || isReadOnlyMode.value) {
    return null
  }

  // Compute viewport-safe position anchored to selection rect
  const scrollX = typeof window !== "undefined" ? window.scrollX : 0
  const scrollY = typeof window !== "undefined" ? window.scrollY : 0
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024
  const estWidth = sel.mode === "toolbar" ? 180 : 268
  const estHeight = sel.mode === "toolbar" ? 36 : 120

  let top = sel.rect.top + scrollY - estHeight - 8
  if (sel.rect.top < estHeight + 16) {
    top = sel.rect.bottom + scrollY + 8
  }

  let left = sel.rect.left + scrollX + sel.rect.width / 2 - estWidth / 2
  if (left < 10) left = 10
  if (left + estWidth > viewportWidth - 16) {
    left = viewportWidth - estWidth - 16
  }

  const handleSaveEditor = () => {
    if (!currentAnno) {
      highlightStyleConfig.value = {
        ...highlightStyleConfig.value,
        color: selectedColor,
      }
    }
    onSaveNote(sel.annotationId, draftNote, selectedColor)
    activeSelection.value = null
  }

  const handleCancelEditor = () => {
    onCancelSelection?.()
    activeSelection.value = null
  }

  const handleColorPick = (c: HighlightColor) => {
    setSelectedColor(c)
    if (sel.mode === "toolbar") {
      highlightStyleConfig.value = {
        ...highlightStyleConfig.value,
        color: c,
      }
      onConfirmHighlight(sel.annotationId, c)
      activeSelection.value = null
    } else if (sel.mode === "viewer") {
      const noteText = currentAnno ? extractNoteText(currentAnno) : ""
      onSaveNote(sel.annotationId, noteText, c)
    }
  }

  const noteText = currentAnno ? extractNoteText(currentAnno) : (sel.initialNote ?? "")

  return (
    <div
      ref={popupRef}
      id="htdr-annotation-popup"
      class="htdr-popup"
      style={{
        top: `${Math.max(4, Math.round(top))}px`,
        left: `${Math.max(4, Math.round(left))}px`,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {sel.mode === "toolbar" && (
        <div class="htdr-toolbar-pill">
          <button
            id="htdr-btn-highlight"
            type="button"
            class="htdr-icon-btn htdr-highlight-btn"
            title="Highlight"
            aria-label="Highlight"
            onClick={() => {
              onConfirmHighlight(sel.annotationId, selectedColor)
              activeSelection.value = null
            }}
          >
            <HighlighterIcon color={HIGHLIGHT_PALETTE[selectedColor].hex} />
          </button>
          <div class="htdr-divider" />
          <button
            id="htdr-btn-annotate"
            type="button"
            class="htdr-icon-btn htdr-edit-btn"
            title="Annotate"
            aria-label="Annotate"
            onClick={() => {
              activeSelection.value = {
                ...sel,
                mode: "editor",
                initialNote: noteText,
              }
            }}
          >
            <MessageSquareIcon />
          </button>
          <div class="htdr-divider" />
          <div class="htdr-color-swatches">
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                class={`htdr-swatch ${selectedColor === c ? "active" : ""}`}
                style={{ backgroundColor: HIGHLIGHT_PALETTE[c].hex }}
                title={HIGHLIGHT_PALETTE[c].label}
                aria-label={HIGHLIGHT_PALETTE[c].label}
                onClick={() => handleColorPick(c)}
              />
            ))}
          </div>
        </div>
      )}

      {sel.mode === "editor" && (
        <div class="htdr-note-card">
          <textarea
            ref={textareaRef}
            id="htdr-note-input"
            class="htdr-note-textarea"
            rows={3}
            placeholder="Add a note... (Ctrl+Enter to save)"
            value={draftNote}
            onInput={(e) => setDraftNote((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault()
                handleSaveEditor()
              } else if (e.key === "Escape") {
                e.preventDefault()
                handleCancelEditor()
              }
            }}
          />
          <div class="htdr-card-footer">
            <div class="htdr-color-swatches">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  class={`htdr-swatch ${selectedColor === c ? "active" : ""}`}
                  style={{ backgroundColor: HIGHLIGHT_PALETTE[c].hex }}
                  title={HIGHLIGHT_PALETTE[c].label}
                  aria-label={HIGHLIGHT_PALETTE[c].label}
                  onClick={() => setSelectedColor(c)}
                />
              ))}
            </div>
            <div class="htdr-card-actions">
              <button
                id="htdr-btn-cancel"
                type="button"
                class="htdr-icon-btn"
                title="Cancel (Esc)"
                aria-label="Cancel"
                onClick={handleCancelEditor}
              >
                <CloseIcon />
              </button>
              <button
                id="htdr-btn-save"
                type="button"
                class="htdr-save-btn"
                title="Save (Ctrl+Enter)"
                aria-label="Save"
                onClick={handleSaveEditor}
              >
                <CheckIcon />
              </button>
            </div>
          </div>
        </div>
      )}

      {sel.mode === "viewer" && (
        <div class="htdr-note-card">
          {noteText ? (
            <div class="htdr-viewer-note">{noteText}</div>
          ) : (
            <div class="htdr-viewer-empty">Highlight</div>
          )}
          <div class="htdr-card-footer htdr-viewer-footer">
            <div class="htdr-color-swatches">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  class={`htdr-swatch ${selectedColor === c ? "active" : ""}`}
                  style={{ backgroundColor: HIGHLIGHT_PALETTE[c].hex }}
                  title={HIGHLIGHT_PALETTE[c].label}
                  aria-label={HIGHLIGHT_PALETTE[c].label}
                  onClick={() => handleColorPick(c)}
                />
              ))}
            </div>
            <div class="htdr-card-actions">
              <button
                id="htdr-btn-edit"
                type="button"
                class="htdr-icon-btn htdr-edit-btn"
                title={noteText ? "Edit Note" : "Add Note"}
                aria-label="Edit Note"
                onClick={() => {
                  activeSelection.value = {
                    ...sel,
                    mode: "editor",
                    initialNote: noteText,
                  }
                }}
              >
                <PencilIcon />
              </button>
              <button
                id="htdr-btn-delete"
                type="button"
                class="htdr-icon-btn htdr-danger-btn"
                title="Delete"
                aria-label="Delete"
                onClick={() => {
                  onDeleteAnnotation(sel.annotationId)
                  activeSelection.value = null
                }}
              >
                <TrashIcon />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
