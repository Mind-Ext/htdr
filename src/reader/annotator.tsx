import { useEffect, useRef, useState } from "preact/hooks"
import {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  HighlighterIcon,
  MessageSquareIcon,
  NotebookIcon,
  PencilIcon,
  TrashIcon,
} from "../ui/icons.tsx"
import { DEFAULT_SETTINGS, getOrderedStyleKeys } from "../shared/settings.ts"
import {
  activeSelection,
  annotations,
  extractAnnotationColor,
  extractNoteText,
  readerPalette,
  readerSettings,
  type HighlightColor,
  highlightStyleConfig,
  isReadOnlyMode,
} from "./state.ts"

export {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  HighlighterIcon,
  MessageSquareIcon,
  NotebookIcon,
  PencilIcon,
  TrashIcon,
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

  const defaultHighlightColor =
    readerSettings.value?.defaultHighlightStyle ?? highlightStyleConfig.value.color
  const defaultAnnotationColor =
    readerSettings.value?.defaultAnnotationStyle ?? highlightStyleConfig.value.color

  const defaultColor = sel?.mode === "editor" ? defaultAnnotationColor : defaultHighlightColor
  const initialColor = currentAnno
    ? extractAnnotationColor(currentAnno, highlightStyleConfig.value.color)
    : defaultColor

  const orderedColors = getOrderedStyleKeys(readerSettings.value)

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
      : defaultColor
    setSelectedColor(existingColor)

    if (sel.mode === "editor") {
      setTimeout(() => {
        textareaRef.current?.focus()
      }, 20)
    }
  }, [sel?.annotationId, sel?.mode])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const selection = activeSelection.value
      const target = event.composedPath?.()[0] ?? event.target
      if (
        isReadOnlyMode.value ||
        !selection ||
        (selection.mode !== "toolbar" && selection.mode !== "viewer") ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.repeat ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)))
      )
        return
      const settings = readerSettings.value
      const orderedKeys = getOrderedStyleKeys(settings)
      const shortcuts = settings?.shortcuts ?? DEFAULT_SETTINGS.shortcuts
      const styleShortcuts = [
        shortcuts.highlightStyle1,
        shortcuts.highlightStyle2,
        shortcuts.highlightStyle3,
        shortcuts.highlightStyle4,
        shortcuts.highlightStyle5,
      ]
      const pressedKey = event.key.toLowerCase()
      const matchIndex = styleShortcuts.findIndex(
        (shortcut) => shortcut !== "" && shortcut.toLowerCase() === pressedKey,
      )
      if (matchIndex === -1 || matchIndex >= orderedKeys.length) return
      const color = orderedKeys[matchIndex]
      event.preventDefault()
      setSelectedColor(color)
      if (selection.mode === "toolbar") {
        highlightStyleConfig.value = {
          ...highlightStyleConfig.value,
          color,
        }
        onConfirmHighlight(selection.annotationId, color)
        activeSelection.value = null
      } else {
        const anno = annotations.value.find((a) => a.id === selection.annotationId)
        const noteText = anno ? extractNoteText(anno) : ""
        onSaveNote(selection.annotationId, noteText, color)
      }
    }
    document.addEventListener("keydown", handleKey)
    return () => document.removeEventListener("keydown", handleKey)
  }, [onConfirmHighlight, onSaveNote])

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
    } else if (sel.mode === "editor") {
      onConfirmHighlight(sel.annotationId, c)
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
      role="dialog"
      aria-label={
        sel.mode === "toolbar"
          ? "Text selection actions"
          : sel.mode === "editor"
            ? "Annotation note editor"
            : "Annotation viewer"
      }
      style={{
        top: `${Math.max(4, Math.round(top))}px`,
        left: `${Math.max(4, Math.round(left))}px`,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {sel.mode === "toolbar" && (
        <div class="htdr-toolbar-pill" role="toolbar" aria-label="Annotation actions">
          <button
            id="htdr-btn-highlight"
            type="button"
            class="htdr-icon-btn htdr-highlight-btn"
            title="Highlight"
            aria-label="Highlight"
            onClick={() => {
              onConfirmHighlight(sel.annotationId, defaultHighlightColor)
              activeSelection.value = null
            }}
          >
            <HighlighterIcon color={readerPalette.value[defaultHighlightColor].hex} />
          </button>
          <div class="htdr-divider" aria-hidden="true" />
          <button
            id="htdr-btn-annotate"
            type="button"
            class="htdr-icon-btn htdr-edit-btn"
            title="Annotate"
            aria-label="Annotate"
            onClick={() => {
              setSelectedColor(defaultAnnotationColor)
              onConfirmHighlight(sel.annotationId, defaultAnnotationColor)
              activeSelection.value = {
                ...sel,
                mode: "editor",
                initialNote: noteText,
              }
            }}
          >
            <MessageSquareIcon color={readerPalette.value[defaultAnnotationColor].hex} />
          </button>
          <div class="htdr-divider" aria-hidden="true" />
          <div class="htdr-color-swatches" role="group" aria-label="Highlight color">
            {orderedColors.map((c) => (
              <button
                key={c}
                type="button"
                class="htdr-swatch"
                style={{ backgroundColor: readerPalette.value[c].hex }}
                title={readerPalette.value[c].label}
                aria-label={readerPalette.value[c].label}
                aria-pressed={false}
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
            aria-label="Annotation note"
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
            <div class="htdr-color-swatches" role="group" aria-label="Highlight color">
              {orderedColors.map((c) => (
                <button
                  key={c}
                  type="button"
                  class={`htdr-swatch ${selectedColor === c ? "active" : ""}`}
                  style={{ backgroundColor: readerPalette.value[c].hex }}
                  title={readerPalette.value[c].label}
                  aria-label={readerPalette.value[c].label}
                  aria-pressed={selectedColor === c}
                  onClick={() => handleColorPick(c)}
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
            <div class="htdr-color-swatches" role="group" aria-label="Highlight color">
              {orderedColors.map((c) => (
                <button
                  key={c}
                  type="button"
                  class={`htdr-swatch ${selectedColor === c ? "active" : ""}`}
                  style={{ backgroundColor: readerPalette.value[c].hex }}
                  title={readerPalette.value[c].label}
                  aria-label={readerPalette.value[c].label}
                  aria-pressed={selectedColor === c}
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
