import { connectSettings } from "../shared/settings_client.ts"
import { DEFAULT_SETTINGS } from "../shared/settings.ts"
import { applyReaderSettings, settingsWarning } from "./state.ts"
import { render } from "preact"
import {
  createTextAnnotator,
  isRangeAnnotatable,
  isRangeWhitespaceOrEmpty,
  parseW3CTextAnnotation,
  rangeToSelector,
  type RevivedTextSelector,
  serializeW3CTextAnnotation,
  splitAnnotatableRanges,
  type TextAnnotation,
  type TextAnnotator,
  trimRangeToContainer,
  type W3CTextAnnotation,
} from "@recogito/text-annotator"
import type { W3CAnnotation } from "../shared/types.ts"
import {
  activeSelection,
  annotations,
  applyAnnotationBodies,
  checkDaemonHealth,
  collectOutlineExpandableIds,
  computeRecogitoHighlightStyle,
  createFreeNoteAnnotation,
  currentDocId,
  daemonBaseUrl,
  detectDocId,
  detectLiveDaemon,
  detectPaperSurfaceTheme,
  docMetadata,
  extractAnnotationColor,
  extractQuoteText,
  fetchInitialAnnotations,
  getOutlineHeadingElement,
  type HighlightColor,
  highlightStyleConfig,
  initBroadcastChannels,
  isDaemonOnline,
  isFreeNoteAnnotation,
  isOutlineSidebarOpen,
  isReadOnlyMode,
  loadPersistedOutlineExpandedIds,
  loadPersistedOutlineSidebarOpen,
  loadPersistedOutlineSidebarWidth,
  loadPersistedSidebarWidth,
  loadPersistedTheme,
  type MinimapTick,
  minimapRightOffset,
  minimapTicks,
  outlineExpandedIds,
  outlineSidebarWidth,
  outlineTree,
  paperSurfaceTheme,
  parseDocumentOutline,
  type PopupRect,
  resolveMinimapScrollbarOffset,
  saveAnnotationsToDaemon,
  setOutlineExpandedIds,
  setOutlineSidebarOpen,
  sidebarWidth,
  themeMode,
} from "./state.ts"
import { A11Y_BASELINE_CSS, applyThemeToElement, DESIGN_TOKENS_CSS } from "../ui/tokens.ts"
import { AnnotatorPopup } from "./annotator.tsx"
import {
  createLayoutControls,
  readReaderLayoutSettings,
  type LayoutControls,
} from "./layout_controls.ts"
import { OutlineSidebarLayer, SidebarLayer } from "./sidebar.tsx"
import { ArchivalBanner } from "./banner.tsx"
import { updateFaviconBadge } from "./favicon.ts"
import {
  attachFigureClickListener,
  IMAGE_VIEWER_CSS,
  IMAGE_VIEWER_LIGHT_DOM_CSS,
  ImageViewerLayer,
} from "./image_viewer.tsx"

export { DAEMON_VERSION as READER_VERSION } from "../shared/version.ts"

const LIGHT_DOM_RECOGITO_CSS = `
#htdr-root {
  width: 100%;
  grid-column: 1 / -1;
  /* An unmatched negative named line creates a row before the publisher's explicit grid. */
  grid-row: htdr-banner -1;
}
.r6o-annotatable .r6o-span-highlight-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  mix-blend-mode: multiply;
  pointer-events: none;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
  z-index: 1;
}
:root[data-theme="dark"] .r6o-annotatable:not([data-htdr-surface="light"]) .r6o-span-highlight-layer,
.r6o-annotatable[data-htdr-surface="dark"] .r6o-span-highlight-layer {
  mix-blend-mode: screen;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .r6o-annotatable:not([data-htdr-surface="light"]) .r6o-span-highlight-layer {
    mix-blend-mode: screen;
  }
}
.r6o-annotatable .r6o-span-highlight-layer.hidden {
  display: none;
}
.r6o-annotatable .r6o-span-highlight-layer .r6o-annotation {
  position: absolute;
  display: block;
  border-style: solid;
  border-width: 0;
  box-sizing: content-box;
  transition: box-shadow 0.25s ease, filter 0.25s ease;
}
.r6o-annotatable {
  position: relative;
  -webkit-tap-highlight-color: transparent;
}
.r6o-annotatable.no-focus-outline {
  outline: none;
}
.hovered * {
  cursor: pointer;
}
${IMAGE_VIEWER_LIGHT_DOM_CSS}
@keyframes htdrPulse {
  0% { filter: brightness(1.35); box-shadow: 0 0 0 3px rgba(252, 196, 25, 0.75); }
  100% { filter: brightness(1); box-shadow: 0 0 0 0 rgba(252, 196, 25, 0); }
}
.htdr-pulse {
  animation: htdrPulse 1.1s ease-out;
}
@media (prefers-reduced-motion: reduce) {
  .r6o-annotatable .r6o-span-highlight-layer .r6o-annotation {
    transition: none;
  }
  .htdr-pulse {
    animation: none;
  }
}
`

export const SHADOW_DOM_CSS = `
${DESIGN_TOKENS_CSS}
${A11Y_BASELINE_CSS}

:host {
  --htdr-minimap-offset: 0px;
  font-family: var(--htdr-font-sans);
  font-size: 13px;
  line-height: 1.45;
  color: var(--htdr-text-primary);
}
@supports (-moz-appearance: none) {
  :host {
    --htdr-minimap-offset: 10px;
  }
}

/* Archival Top Banner (always dark mode to separate system chrome from paper content) */
.htdr-archival-banner {
  color-scheme: dark;
  --htdr-bg-overlay: rgba(36, 32, 31, 0.96);
  --htdr-border: rgba(232, 227, 223, 0.14);
  --htdr-text-primary: #f3f0ee;
  --htdr-text-muted: var(--htdr-taupe-450);
  --htdr-text-dim: var(--htdr-taupe-550);
  --htdr-link: var(--oc-blue-4);
  --htdr-focus-ring: var(--htdr-taupe-450);
  position: relative;
  width: 100%;
  box-sizing: border-box;
  z-index: 1000;
  background: var(--htdr-bg-overlay);
  border-bottom: 1px solid var(--htdr-border);
  padding: 5px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  backdrop-filter: blur(8px);
}
.htdr-banner-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.htdr-banner-brand {
  font-weight: 600;
  color: var(--htdr-text-primary);
}
.htdr-banner-sep {
  color: var(--htdr-text-muted);
  user-select: none;
  opacity: 0.6;
}
.htdr-banner-meta {
  color: var(--htdr-text-muted);
}
.htdr-banner-link {
  color: var(--htdr-link);
  text-decoration: none;
  border-radius: 2px;
}
.htdr-banner-link:hover {
  text-decoration: underline;
}
.htdr-banner-notice {
  color: var(--htdr-text-dim);
}
.htdr-banner-offline-hint {
  color: var(--htdr-text-muted);
}

/* Selection & Note Popup */
.htdr-popup {
  position: absolute;
  z-index: 1000000;
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  box-shadow: var(--htdr-shadow-md);
  backdrop-filter: blur(8px);
}
.htdr-toolbar-pill {
  display: flex;
  align-items: center;
  padding: 3px 5px;
  gap: 3px;
}
.htdr-divider {
  width: 1px;
  height: 15px;
  background: var(--htdr-border);
  margin: 0 2px;
}
.htdr-edit-btn:hover {
  color: var(--htdr-link);
  background: var(--htdr-accent-subtle);
}
.htdr-danger-btn:hover {
  color: var(--htdr-status-danger);
  background: var(--htdr-danger-subtle);
}
.htdr-copy-btn:hover {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}
.htdr-copy-btn.copied {
  color: var(--htdr-status-success);
}
.htdr-color-swatches {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 2px;
}
.htdr-swatch {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.5px solid transparent;
  padding: 0;
  cursor: pointer;
  opacity: 0.78;
  transition: transform 0.1s ease, opacity 0.1s ease;
}
.htdr-swatch:hover,
.htdr-swatch.active {
  opacity: 1;
  transform: scale(1.15);
  border-color: var(--htdr-text-primary);
}
.htdr-note-card {
  width: 268px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.htdr-note-textarea {
  width: 100%;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-sm);
  font-family: var(--htdr-font-sans);
  font-size: 13px;
  padding: 6px 8px;
  resize: vertical;
}
.htdr-note-textarea:focus,
.htdr-note-textarea:focus-visible {
  outline: 2px solid var(--htdr-focus-ring);
  outline-offset: -1px;
  border-color: var(--htdr-focus-ring);
}
.htdr-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.htdr-viewer-footer {
  border-top: 1px solid var(--htdr-border);
  padding-top: 4px;
}
.htdr-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.htdr-save-btn {
  background: var(--htdr-accent-primary);
  color: var(--htdr-accent-text);
  border: 1px solid var(--htdr-accent-border);
  border-radius: var(--htdr-radius-sm);
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.htdr-save-btn:hover {
  background: var(--htdr-accent-hover);
}
.htdr-save-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.htdr-card-actions .htdr-icon-btn,
.htdr-card-actions .htdr-save-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  box-sizing: border-box;
  flex-shrink: 0;
}
.htdr-text-btn {
  background: transparent;
  color: var(--htdr-text-muted);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-sm);
  padding: 3px 7px;
  font-size: 12px;
  cursor: pointer;
}
.htdr-text-btn:hover {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}
.htdr-sticky-toggle[aria-pressed="true"] {
  background: var(--htdr-bg-surface-hover);
  color: var(--htdr-text-primary);
  box-shadow: inset 0 0 0 1px var(--htdr-border);
}
.htdr-viewer-note {
  font-size: 13px;
  line-height: 1.45;
  color: var(--htdr-text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}
.htdr-viewer-empty {
  font-size: 12px;
  color: var(--htdr-text-muted);
  font-style: italic;
}

/* Floating Sticky Note Toggle */
.htdr-sticky-toggle {
  position: relative;
  width: 30px;
  height: 30px;
  box-sizing: border-box;
  flex-shrink: 0;
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  padding: 5px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--htdr-shadow-sm);
  transition: opacity 0.15s ease, visibility 0.15s ease, background 0.15s ease;
}
.htdr-page-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: fixed;
  top: 50%;
  right: calc(12px + var(--htdr-minimap-offset, 0px));
  transform: translateY(-50%);
  z-index: 999999;
}
.htdr-page-layout-controls {
  position: relative;
}
.htdr-layout-feedback {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  display: grid;
  gap: 4px;
  width: max-content;
}
.htdr-layout-status {
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  box-shadow: var(--htdr-shadow-sm);
}
.htdr-layout-status:not(:empty) {
  padding: 3px 7px;
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-sm);
  font-size: 12px;
}
.htdr-layout-status:empty {
  position: absolute;
}
.htdr-sticky-toggle:hover {
  background: var(--htdr-bg-surface-hover);
}
.htdr-badge-count {
  position: absolute;
  top: 1px;
  right: 1px;
  font-size: 10px;
  line-height: 12px;
  pointer-events: none;
  font-family: var(--htdr-font-mono);
  background: var(--htdr-bg-subtle);
  color: var(--htdr-text-primary);
  padding: 0 2px;
  border-radius: var(--htdr-radius-sm);
}

/* Side Strip Minimap */
.htdr-minimap-strip {
  position: fixed;
  top: 0;
  right: var(--htdr-minimap-offset, 0px);
  width: 10px;
  height: 100vh;
  z-index: 999998;
  pointer-events: none;
}
.htdr-minimap-tick {
  position: absolute;
  right: 1px;
  width: 8px;
  height: 4px;
  border: none;
  padding: 0;
  border-radius: 1px;
  pointer-events: auto;
  cursor: pointer;
  opacity: 0.85;
  transition: transform 0.1s ease, opacity 0.1s ease;
}
.htdr-minimap-tick::before {
  content: "";
  position: absolute;
  top: -3px;
  bottom: -3px;
  left: -2px;
  right: -2px;
}
.htdr-minimap-tick:hover,
.htdr-minimap-tick:focus-visible {
  opacity: 1;
  transform: scaleX(1.3) scaleY(1.4);
}
.htdr-minimap-tooltip {
  position: absolute;
  right: 14px;
  top: -6px;
  width: 220px;
  background: var(--htdr-bg-overlay);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-sm);
  padding: 5px 8px;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  box-shadow: var(--htdr-shadow-sm);
  pointer-events: none;
  white-space: normal;
}

/* Retractable Sidebar Drawer */
.htdr-sidebar-drawer {
  position: fixed;
  top: 0;
  right: 0;
  width: 300px;
  max-width: 92vw;
  height: 100vh;
  z-index: 999999;
  background: var(--htdr-bg-overlay);
  border-left: 1px solid var(--htdr-border);
  box-shadow: none;
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  visibility: hidden;
  transition: transform 0.2s ease, box-shadow 0.2s ease, visibility 0.2s;
  backdrop-filter: blur(10px);
}
.htdr-sidebar-drawer.open {
  transform: translateX(0);
  visibility: visible;
  box-shadow: var(--htdr-shadow-drawer);
}
.htdr-sidebar-drawer.resizing {
  transition: none;
  user-select: none;
}
.htdr-sidebar-resizer {
  position: absolute;
  top: 0;
  left: -3px;
  width: 6px;
  height: 100%;
  cursor: ew-resize;
  z-index: 10;
  transition: background 0.15s ease;
}
.htdr-sidebar-resizer:hover,
.htdr-sidebar-resizer:focus-visible,
.htdr-sidebar-resizer.active {
  background: var(--htdr-focus-ring);
}
.htdr-sidebar-header {
  padding: 12px;
  border-bottom: 1px solid var(--htdr-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.htdr-sidebar-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.htdr-sidebar-title-group {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.htdr-sidebar-title {
  font-weight: 600;
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.htdr-count-pill {
  font-size: 12px;
  font-family: var(--htdr-font-mono);
  background: var(--htdr-bg-subtle);
  color: var(--htdr-text-muted);
  padding: 1px 7px;
  border-radius: var(--htdr-radius-pill);
}
.htdr-sidebar-header-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}
.htdr-search-input {
  width: 100%;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius-sm);
  padding: 6px 9px;
  font-size: 13px;
}
.htdr-search-input::placeholder {
  color: var(--htdr-text-dim);
}
.htdr-search-input:focus,
.htdr-search-input:focus-visible {
  outline: 2px solid var(--htdr-focus-ring);
  outline-offset: -1px;
  border-color: var(--htdr-focus-ring);
}
.htdr-sidebar-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.htdr-sidebar-empty {
  padding: 28px 14px;
  text-align: center;
  color: var(--htdr-text-muted);
  font-size: 13px;
}
.htdr-sidebar-card {
  background: var(--htdr-bg-surface);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  cursor: pointer;
  transition: background 0.12s ease;
}
.htdr-sidebar-card:hover:not(.htdr-sidebar-card-static) {
  background: var(--htdr-bg-surface-hover);
}
.htdr-sidebar-card-static {
  cursor: default;
}
.htdr-card-quote {
  margin: 0;
  padding-left: 9px;
  border-left: 3px solid var(--htdr-color-yellow);
  color: var(--htdr-text-muted);
  font-size: 13px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.htdr-card-note {
  color: var(--htdr-text-primary);
  font-size: 13.5px;
  line-height: 1.48;
  white-space: pre-wrap;
  word-break: break-word;
}
.htdr-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--htdr-text-dim);
}
.htdr-sidebar-edit-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.htdr-sidebar-edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

/* Left Outline Sidebar Drawer & Tree */
.htdr-outline-drawer {
  right: auto;
  left: 0;
  width: 200px;
  border-left: none;
  border-right: 1px solid var(--htdr-border);
  transform: translateX(-100%);
}
.htdr-outline-drawer.open {
  transform: translateX(0);
  box-shadow: var(--htdr-shadow-drawer-left);
}
.htdr-outline-resizer {
  left: auto;
  right: -3px;
}
.htdr-outline-nav {
  padding: 8px 6px;
  gap: 0;
}
.htdr-outline-tree,
.htdr-outline-sublist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.htdr-outline-sublist {
  margin-top: 2px;
}
.htdr-outline-item {
  margin: 0;
  padding: 0;
}
.htdr-outline-row {
  display: flex;
  align-items: flex-start;
  gap: 2px;
  border-radius: var(--htdr-radius-sm);
}
.htdr-outline-chevron {
  background: transparent;
  border: none;
  padding: 0;
  width: 20px;
  height: 22px;
  flex-shrink: 0;
  border-radius: var(--htdr-radius-sm);
  color: var(--htdr-text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.15s ease, color 0.12s ease, background 0.12s ease;
}
.htdr-outline-chevron:hover {
  color: var(--htdr-text-primary);
  background: var(--htdr-bg-surface-hover);
}
.htdr-outline-chevron.expanded svg {
  transform: rotate(90deg);
}
.htdr-outline-chevron-spacer {
  width: 20px;
  height: 22px;
  flex-shrink: 0;
}
.htdr-outline-link {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  border-radius: var(--htdr-radius-sm);
  padding: 3px 6px;
  text-align: left;
  font-family: var(--htdr-font-sans);
  font-size: 13px;
  line-height: 1.38;
  color: var(--htdr-text-primary);
  cursor: pointer;
  word-break: break-word;
  transition: background 0.12s ease, color 0.12s ease;
}
.htdr-outline-link:hover {
  background: var(--htdr-bg-surface-hover);
}
.htdr-outline-level-1 {
  font-weight: 600;
}
.htdr-outline-level-2 {
  font-weight: 500;
}
.htdr-outline-level-3 {
  font-weight: 400;
  font-size: 12.5px;
  color: var(--htdr-text-muted);
}
.htdr-outline-level-4 {
  font-weight: 400;
  font-size: 12px;
  color: var(--htdr-text-muted);
}
${IMAGE_VIEWER_CSS}
`

interface ReaderWorkspaceProps {
  onConfirmHighlight: (annotationId: string, color: HighlightColor) => void
  onSaveNote: (annotationId: string, noteText: string, color: HighlightColor) => void
  onDeleteAnnotation: (annotationId: string) => void
  onCreateFreeNote: (noteText: string) => void
  onCancelSelection: () => void
  onJumpToAnnotation: (annotationId: string) => void
  onJumpToHeading: (headingId: string) => void
  layoutControls: LayoutControls
}

function ReaderWorkspace({
  onConfirmHighlight,
  onSaveNote,
  onDeleteAnnotation,
  onCreateFreeNote,
  onCancelSelection,
  onJumpToAnnotation,
  onJumpToHeading,
  layoutControls,
}: ReaderWorkspaceProps) {
  return (
    <div id="htdr-workspace">
      <ArchivalBanner />
      {settingsWarning.value && (
        <div
          role="alert"
          style={{
            background: "var(--htdr-bg-surface)",
            color: "var(--htdr-text-primary)",
            padding: "8px 12px",
            borderBottom: "1px solid var(--htdr-border)",
          }}
        >
          {settingsWarning.value}{" "}
          <a href="/settings" style={{ color: "var(--htdr-link)" }}>
            Open settings
          </a>
        </div>
      )}
      <AnnotatorPopup
        onConfirmHighlight={onConfirmHighlight}
        onSaveNote={onSaveNote}
        onDeleteAnnotation={onDeleteAnnotation}
        onCancelSelection={onCancelSelection}
      />
      <OutlineSidebarLayer onJumpToHeading={onJumpToHeading} />
      <SidebarLayer
        onJumpToAnnotation={onJumpToAnnotation}
        onSaveNote={onSaveNote}
        onDeleteAnnotation={onDeleteAnnotation}
        onCreateFreeNote={onCreateFreeNote}
        layoutControls={layoutControls}
      />
      <ImageViewerLayer />
    </div>
  )
}

function ensureLightDomStyles(doc: Document): void {
  if (doc.getElementById("htdr-recogito-styles")) return
  const style = doc.createElement("style")
  style.id = "htdr-recogito-styles"
  style.setAttribute("data-htdr-injected", "true")
  style.textContent = LIGHT_DOM_RECOGITO_CSS
  ;(doc.head || doc.documentElement).appendChild(style)
}

function toPopupRect(domRect: DOMRect): PopupRect {
  return {
    top: domRect.top,
    left: domRect.left,
    width: domRect.width,
    height: domRect.height,
    bottom: domRect.bottom,
  }
}

function resolveAnnotationRect(
  annotation: Record<string, unknown>,
  container: HTMLElement,
  originalEvent?: unknown,
): PopupRect | null {
  const clickPt =
    originalEvent &&
    typeof originalEvent === "object" &&
    "clientX" in originalEvent &&
    "clientY" in originalEvent &&
    typeof (originalEvent as { clientX: unknown }).clientX === "number" &&
    typeof (originalEvent as { clientY: unknown }).clientY === "number"
      ? (originalEvent as { clientX: number; clientY: number })
      : null

  // 1. Prefer the annotation's revived DOM Range (picking the line rect nearest click if multiline)
  const target = annotation.target as { selector?: Array<{ range?: Range }> } | undefined
  const firstRange = target?.selector?.[0]?.range
  if (firstRange && typeof firstRange.getBoundingClientRect === "function") {
    if (clickPt && typeof firstRange.getClientRects === "function") {
      const clientRects = Array.from(firstRange.getClientRects()).filter(
        (cr) => cr.width > 0 || cr.height > 0,
      )
      for (const cr of clientRects) {
        if (
          clickPt.clientX >= cr.left - 4 &&
          clickPt.clientX <= cr.right + 4 &&
          clickPt.clientY >= cr.top - 4 &&
          clickPt.clientY <= cr.bottom + 4
        ) {
          return toPopupRect(cr)
        }
      }
      if (clientRects.length > 0) {
        return toPopupRect(clientRects[0])
      }
    }
    const r = firstRange.getBoundingClientRect()
    if (r.width > 0 || r.height > 0) return toPopupRect(r)
  }

  // 2. Fall back to rendered Recogito span with data-annotation="<id>"
  const id = typeof annotation.id === "string" ? annotation.id : ""
  if (id) {
    const spanEl = container.querySelector(`.r6o-annotation[data-annotation="${CSS.escape(id)}"]`)
    if (spanEl) {
      const r = spanEl.getBoundingClientRect()
      if (r.width > 0 || r.height > 0) return toPopupRect(r)
    }
  }

  // 3. Fall back to active browser selection
  if (typeof window !== "undefined" && typeof window.getSelection === "function") {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0).getBoundingClientRect()
      if (r.width > 0 || r.height > 0) return toPopupRect(r)
    }
  }

  // 4. Last resort: originalEvent.target
  const fallbackEl =
    originalEvent && typeof originalEvent === "object" && "target" in originalEvent
      ? ((originalEvent as { target?: unknown }).target as Element | null)
      : null
  if (fallbackEl && typeof fallbackEl.getBoundingClientRect === "function") {
    const r = fallbackEl.getBoundingClientRect()
    if (r.width > 0 || r.height > 0) return toPopupRect(r)
  }

  return null
}

interface PendingSelectionCandidate {
  id: string
  selectors: RevivedTextSelector[]
  created: Date
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `anno_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

let detachFigureClickListener: (() => void) | null = null

/**
 * Initializes the htdr reader workspace inside an isolated Shadow DOM root
 * and binds Recogito text annotation events to the reactive Signals store.
 */
export async function initReader(): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return
  }
  if (window.__HTDR_READER_ACTIVE__) {
    return
  }
  window.__HTDR_READER_ACTIVE__ = true

  detachFigureClickListener?.()
  detachFigureClickListener = attachFigureClickListener(document)

  // 1. Detect environment & document identity
  const docId = detectDocId(document, window.location, window.__HTDR_DATA__)
  currentDocId.value = docId
  const live = detectLiveDaemon(window.location)
  isReadOnlyMode.value = !live
  if (live) {
    isDaemonOnline.value = true
    if (
      typeof window !== "undefined" &&
      window.location?.origin &&
      window.location.origin !== "null"
    ) {
      daemonBaseUrl.value = window.location.origin
    }
  } else {
    checkDaemonHealth().catch(() => {})
  }
  sidebarWidth.value = loadPersistedSidebarWidth()
  outlineSidebarWidth.value = loadPersistedOutlineSidebarWidth()
  isOutlineSidebarOpen.value = loadPersistedOutlineSidebarOpen()
  const persistedExpanded = loadPersistedOutlineExpandedIds(docId)
  themeMode.value = loadPersistedTheme()

  if (window.__HTDR_DATA__?.metadata) {
    docMetadata.value = window.__HTDR_DATA__.metadata
  }

  // 2. Inject light-DOM Recogito highlight styles
  ensureLightDomStyles(document)

  // 3. Locate paper content container
  const container =
    document.querySelector<HTMLElement>("article") ||
    document.querySelector<HTMLElement>(".ltx_document") ||
    document.querySelector<HTMLElement>(".arxiv-article") ||
    document.querySelector<HTMLElement>("main") ||
    document.body

  const initialLayoutSettings =
    readReaderLayoutSettings(document) ?? (live ? null : DEFAULT_SETTINGS)
  let onLayoutChange = () => {}
  const layoutControls = createLayoutControls(
    document,
    container,
    docMetadata.value.sourceUrl,
    docId,
    () => onLayoutChange(),
  )
  if (initialLayoutSettings) layoutControls.updateSettings(initialLayoutSettings)

  const parsedOutline = parseDocumentOutline(container, { pageTitle: docMetadata.value.title })
  outlineTree.value = parsedOutline
  const validExpandableIds = collectOutlineExpandableIds(parsedOutline)
  const prunedExpanded = persistedExpanded.filter((id) => validExpandableIds.has(id))
  if (prunedExpanded.length !== persistedExpanded.length) {
    setOutlineExpandedIds(prunedExpanded, docId)
  } else {
    outlineExpandedIds.value = prunedExpanded
  }

  // 4. Create isolated Shadow DOM host
  let hostEl = document.getElementById("htdr-root")
  if (!hostEl) {
    hostEl = document.createElement("div")
    hostEl.id = "htdr-root"
    hostEl.className = "not-annotatable"
    hostEl.setAttribute("data-htdr-injected", "true")
    hostEl.style.width = "100%"
    hostEl.style.gridColumn = "1 / -1"
    if (document.body.firstChild) {
      document.body.insertBefore(hostEl, document.body.firstChild)
    } else {
      document.body.appendChild(hostEl)
    }
  }
  applyThemeToElement(hostEl, themeMode.value)

  const shadowRoot = hostEl.shadowRoot ?? hostEl.attachShadow({ mode: "open" })
  shadowRoot.innerHTML = ""

  const shadowStyle = document.createElement("style")
  shadowStyle.id = "htdr-shadow-styles"
  shadowStyle.textContent = SHADOW_DOM_CSS
  shadowRoot.appendChild(shadowStyle)

  const mountNode = document.createElement("div")
  mountNode.id = "htdr-mount"
  shadowRoot.appendChild(mountNode)

  const syncPaperSurfaceTheme = () => {
    const detected = detectPaperSurfaceTheme(container, document)
    paperSurfaceTheme.value = detected
    if (detected) {
      container.setAttribute("data-htdr-surface", detected)
    } else {
      container.removeAttribute("data-htdr-surface")
    }
  }
  syncPaperSurfaceTheme()

  // 5. Initialize Recogito TextAnnotator with annotatingEnabled: false
  // so selecting text does NOT auto-create a highlight until the user clicks Highlight or Save Note.
  let anno: TextAnnotator<TextAnnotation, TextAnnotation> | null = null
  try {
    anno = createTextAnnotator(container, {
      annotatingEnabled: false,
      style: (a) =>
        computeRecogitoHighlightStyle(
          a as unknown as Record<string, unknown>,
          highlightStyleConfig.value,
        ),
    })
  } catch (err) {
    console.warn("[htdr] Could not initialize Recogito TextAnnotator:", err)
  }

  let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null
  let pendingCandidate: PendingSelectionCandidate | null = null
  let freeNotes: W3CAnnotation[] = []

  const serializeCurrentAnnotations = (): W3CAnnotation[] => {
    const source = docMetadata.value.sourceUrl || window.location.href
    const anchoredList: W3CAnnotation[] = anno
      ? anno.getAnnotations().map((a) => {
          try {
            return serializeW3CTextAnnotation(a, source, container)
          } catch {
            return a as unknown as W3CAnnotation
          }
        })
      : annotations.value.filter((a) => !isFreeNoteAnnotation(a))

    const byId = new Map<string, W3CAnnotation>()
    const withoutId: W3CAnnotation[] = []
    for (const item of [...anchoredList, ...freeNotes]) {
      const id = typeof item.id === "string" && item.id.length > 0 ? item.id : ""
      if (id) {
        byId.set(id, item)
      } else {
        withoutId.push(item)
      }
    }

    const ordered: W3CAnnotation[] = []
    for (const prev of annotations.value) {
      const prevId = typeof prev.id === "string" ? prev.id : ""
      if (prevId && byId.has(prevId)) {
        ordered.push(byId.get(prevId)!)
        byId.delete(prevId)
      }
    }
    for (const remaining of byId.values()) {
      ordered.push(remaining)
    }
    return [...ordered, ...withoutId]
  }

  const recomputeMinimap = () => {
    if (typeof document === "undefined") return
    const rightOffset = resolveMinimapScrollbarOffset(window, document)
    minimapRightOffset.value = rightOffset
    if (hostEl) {
      hostEl.style.setProperty("--htdr-minimap-offset", `${rightOffset}px`)
    }
    const docHeight = Math.max(
      1,
      document.documentElement.scrollHeight || document.body.scrollHeight || 1,
    )
    const scrollY = window.scrollY || window.pageYOffset || 0
    const rawList = anno ? anno.getAnnotations() : []
    const rawById = new Map<string, TextAnnotation>()
    for (const r of rawList) {
      if (r.id) rawById.set(r.id, r)
    }

    const ticks: MinimapTick[] = []
    for (const w3c of annotations.value) {
      const id = String(w3c.id ?? "")
      if (!id) continue
      const revived = rawById.get(id)
      const range = revived?.target?.selector?.[0]
      let topPercent: number | null = null
      if (range && "range" in range && range.range instanceof Range && !range.range.collapsed) {
        const rect = range.range.getBoundingClientRect()
        if (rect.width > 0 || rect.height > 0 || rect.top !== 0) {
          topPercent = ((rect.top + scrollY) / docHeight) * 100
        }
      }
      if (topPercent === null) {
        const spanEl = container.querySelector(
          `.r6o-annotation[data-annotation="${CSS.escape(id)}"]`,
        )
        if (spanEl) {
          const rect = spanEl.getBoundingClientRect()
          topPercent = ((rect.top + scrollY) / docHeight) * 100
        }
      }

      if (topPercent === null) continue

      ticks.push({
        id,
        topPercent: Math.max(0.5, Math.min(99, topPercent)),
        color: extractAnnotationColor(w3c),
        quote: extractQuoteText(w3c),
      })
    }
    minimapTicks.value = ticks
  }

  const flushPendingSync = () => {
    if (!syncDebounceTimer) return
    clearTimeout(syncDebounceTimer)
    syncDebounceTimer = null
    if (!isReadOnlyMode.value && currentDocId.value) {
      void saveAnnotationsToDaemon(currentDocId.value, annotations.value)
    }
  }

  const refreshStateAndQueueSync = () => {
    const serialized = serializeCurrentAnnotations()
    annotations.value = serialized
    recomputeMinimap()
    void updateFaviconBadge(serialized.length > 0, document)

    if (isReadOnlyMode.value || !currentDocId.value) return
    if (syncDebounceTimer) clearTimeout(syncDebounceTimer)
    syncDebounceTimer = setTimeout(() => {
      syncDebounceTimer = null
      if (currentDocId.value) {
        void saveAnnotationsToDaemon(currentDocId.value, annotations.value)
      }
    }, 250)
  }

  const loadW3CListIntoRecogito = (list: W3CAnnotation[]) => {
    freeNotes = []
    if (anno) {
      try {
        anno.clearAnnotations()
      } catch {
        // ignore
      }
    }
    const normalizedList: W3CAnnotation[] = []
    let hadNormalizedFreeNote = false
    for (const item of list) {
      if (isFreeNoteAnnotation(item)) {
        const hasId = typeof item.id === "string" && item.id.length > 0
        const normalized = hasId ? item : { ...item, id: createId() }
        if (!hasId) hadNormalizedFreeNote = true
        freeNotes.push(normalized)
        normalizedList.push(normalized)
        continue
      }
      normalizedList.push(item)
      if (!anno) continue
      try {
        if (item["@context"]) {
          const parsed = parseW3CTextAnnotation(item as unknown as W3CTextAnnotation)
          if (parsed.parsed) {
            anno.addAnnotation(parsed.parsed as TextAnnotation)
            continue
          }
        }
        anno.addAnnotation(item as unknown as TextAnnotation)
      } catch (err) {
        console.warn("[htdr] Could not parse annotation:", err)
      }
    }
    if (hadNormalizedFreeNote) {
      annotations.value = normalizedList
    }
    recomputeMinimap()
  }

  const applyUpdatedHighlightStyles = () => {
    if (!anno) return
    anno.setStyle((a) =>
      computeRecogitoHighlightStyle(
        a as unknown as Record<string, unknown>,
        highlightStyleConfig.value,
      ),
    )
    recomputeMinimap()
  }

  // 6. Wire Recogito click/update/delete events
  if (anno) {
    anno.on("clickAnnotation", (annotation, originalEvent) => {
      if (isReadOnlyMode.value) return
      pendingCandidate = null
      const rec = annotation as unknown as Record<string, unknown>
      const rect = resolveAnnotationRect(rec, container, originalEvent)
      if (rect && annotation.id) {
        activeSelection.value = {
          annotationId: annotation.id,
          mode: "viewer",
          rect,
        }
      }
    })

    anno.on("updateAnnotation", () => refreshStateAndQueueSync())
    anno.on("deleteAnnotation", () => refreshStateAndQueueSync())
  }

  // Handle text selection -> show toolbar pill WITHOUT creating a highlight until user clicks Highlight/Save
  const handleCheckSelection = (targetNode?: EventTarget | null) => {
    if (isReadOnlyMode.value) return
    if (hostEl && targetNode instanceof Node && hostEl.contains(targetNode)) {
      return
    }
    if (activeSelection.value?.mode === "editor") {
      return
    }

    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return
    }

    const validSelectors: RevivedTextSelector[] = []
    let firstValidRange: Range | null = null

    for (let i = 0; i < sel.rangeCount; i++) {
      const rawRange = sel.getRangeAt(i)
      if (!rawRange.intersectsNode(container)) continue
      try {
        const trimmed = trimRangeToContainer(rawRange, container)
        if (isRangeWhitespaceOrEmpty(trimmed) || !isRangeAnnotatable(container, trimmed)) {
          continue
        }
        const splitRanges = splitAnnotatableRanges(container, trimmed)
        for (const subRange of splitRanges) {
          if (!isRangeWhitespaceOrEmpty(subRange)) {
            validSelectors.push(rangeToSelector(subRange, container))
            if (!firstValidRange) {
              firstValidRange = subRange
            }
          }
        }
      } catch {
        // ignore un-annotatable range
      }
    }

    if (validSelectors.length === 0 || !firstValidRange) {
      return
    }

    let domRect = firstValidRange.getBoundingClientRect()
    if (domRect.width === 0 && domRect.height === 0) {
      domRect = sel.getRangeAt(0).getBoundingClientRect()
    }
    if (domRect.width === 0 && domRect.height === 0) {
      return
    }

    const candidateId = createId()
    pendingCandidate = {
      id: candidateId,
      selectors: validSelectors,
      created: new Date(),
    }

    activeSelection.value = {
      annotationId: candidateId,
      mode: "toolbar",
      rect: toPopupRect(domRect),
    }
  }

  document.addEventListener("mouseup", (e) => {
    setTimeout(() => handleCheckSelection(e.target), 10)
  })

  document.addEventListener("keyup", (e) => {
    if (e.key === "Escape" && activeSelection.value && activeSelection.value.mode !== "editor") {
      pendingCandidate = null
      activeSelection.value = null
      return
    }
    if (e.key === "Shift" || e.key.startsWith("Arrow")) {
      setTimeout(() => handleCheckSelection(e.target), 10)
    }
  })

  // Dismiss toolbar/viewer when clicking outside in the document
  document.addEventListener("mousedown", (e) => {
    if (hostEl && e.target instanceof Node && hostEl.contains(e.target)) {
      return
    }
    if (activeSelection.value && activeSelection.value.mode !== "editor") {
      pendingCandidate = null
      activeSelection.value = null
    }
  })

  window.addEventListener("resize", () => recomputeMinimap())
  window.addEventListener("pagehide", () => flushPendingSync())
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingSync()
    }
  })

  if (typeof ResizeObserver !== "undefined") {
    try {
      const ro = new ResizeObserver(() => recomputeMinimap())
      ro.observe(container)
    } catch {
      // ignore ResizeObserver errors
    }
  }
  if (document.fonts && "ready" in document.fonts) {
    document.fonts.ready.then(() => recomputeMinimap()).catch(() => {})
  }

  // Materializes a pending selection into a persisted Recogito TextAnnotation
  const commitPendingCandidate = (
    annotationId: string,
    options: { note?: string; color: HighlightColor },
  ): boolean => {
    if (!anno || !pendingCandidate || pendingCandidate.id !== annotationId) {
      return false
    }

    const newAnnotation: TextAnnotation = {
      id: pendingCandidate.id,
      bodies: [],
      target: {
        annotation: pendingCandidate.id,
        selector: pendingCandidate.selectors,
        created: pendingCandidate.created,
        updated: new Date(),
      },
    }

    applyAnnotationBodies(newAnnotation as unknown as Record<string, unknown>, options)
    anno.addAnnotation(newAnnotation)
    pendingCandidate = null
    try {
      window.getSelection()?.removeAllRanges()
    } catch {
      // ignore
    }
    applyUpdatedHighlightStyles()
    refreshStateAndQueueSync()
    return true
  }

  // 7. Action handlers passed to Preact components
  const updateExistingAnnotation = (
    annotationId: string,
    options: { note?: string; color: HighlightColor },
  ) => {
    const freeIdx = freeNotes.findIndex((a) => a.id === annotationId)
    if (freeIdx !== -1) {
      const existingFree = freeNotes[freeIdx] as W3CAnnotation & { bodies?: unknown }
      const trimmedNote = options.note?.trim()
      if (options.note !== undefined && !trimmedNote) {
        return
      }
      const { bodies: _staleBodies, ...restFree } = existingFree
      const nextBodies = applyAnnotationBodies(
        { ...existingFree, body: existingFree.body },
        { note: trimmedNote, includeHighlight: false },
      )
      freeNotes[freeIdx] = {
        ...restFree,
        body: nextBodies,
        modified: new Date().toISOString(),
      }
      refreshStateAndQueueSync()
      return
    }

    if (!anno) return
    const existing = anno.getAnnotations().find((a) => a.id === annotationId)
    if (!existing) return

    const nextBodies = applyAnnotationBodies(
      { ...existing, bodies: Array.isArray(existing.bodies) ? [...existing.bodies] : [] },
      options,
    )
    const cloned: TextAnnotation = {
      ...existing,
      bodies: nextBodies as unknown as TextAnnotation["bodies"],
      target: {
        ...existing.target,
        updated: new Date(),
      },
    }

    try {
      anno.updateAnnotation(cloned)
    } catch {
      try {
        anno.state.store.updateAnnotation(cloned)
      } catch {
        // ignore
      }
    }
    applyUpdatedHighlightStyles()
    refreshStateAndQueueSync()
  }

  const handleConfirmHighlight = (annotationId: string, color: HighlightColor) => {
    if (commitPendingCandidate(annotationId, { color })) {
      return
    }
    updateExistingAnnotation(annotationId, { color })
  }

  const handleSaveNote = (annotationId: string, noteText: string, color: HighlightColor) => {
    if (commitPendingCandidate(annotationId, { note: noteText, color })) {
      return
    }
    updateExistingAnnotation(annotationId, { note: noteText, color })
  }

  const handleCreateFreeNote = (noteText: string) => {
    if (isReadOnlyMode.value) return
    const trimmed = noteText.trim()
    if (!trimmed) return
    const source = docMetadata.value.sourceUrl || window.location.href
    const freeNote = createFreeNoteAnnotation({
      id: createId(),
      note: trimmed,
      target: source,
    })
    freeNotes.unshift(freeNote)
    annotations.value = [freeNote, ...annotations.value]
    refreshStateAndQueueSync()
  }

  const handleCancelSelection = () => {
    pendingCandidate = null
  }

  const handleDeleteAnnotation = (annotationId: string) => {
    if (pendingCandidate?.id === annotationId) {
      pendingCandidate = null
    }
    const freeIdx = freeNotes.findIndex((a) => a.id === annotationId)
    if (freeIdx !== -1) {
      freeNotes.splice(freeIdx, 1)
      refreshStateAndQueueSync()
      return
    }
    if (!anno) return
    try {
      if (anno.state?.store?.deleteAnnotation) {
        anno.state.store.deleteAnnotation(annotationId)
      } else {
        anno.removeAnnotation(annotationId)
      }
    } catch (err) {
      console.warn("[htdr] Delete annotation failed:", err)
    }
    refreshStateAndQueueSync()
  }

  const triggerAnnotationPulse = (annotationId: string) => {
    const spans = container.querySelectorAll(
      `.r6o-annotation[data-annotation="${CSS.escape(annotationId)}"]`,
    )
    spans.forEach((el) => {
      el.classList.remove("htdr-pulse")
      void (el as HTMLElement).offsetWidth
      el.classList.add("htdr-pulse")
    })
  }

  const getScrollBehavior = (): ScrollBehavior => {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return "auto"
    }
    return "smooth"
  }

  const handleJumpToAnnotation = (annotationId: string) => {
    let scrolled = false
    if (anno && typeof anno.scrollIntoView === "function") {
      try {
        scrolled = anno.scrollIntoView(annotationId)
      } catch {
        scrolled = false
      }
    }
    if (!scrolled) {
      const existing = anno?.getAnnotations().find((a) => a.id === annotationId)
      const range = existing?.target?.selector?.[0]
      if (range && "range" in range && range.range instanceof Range) {
        const rect = range.range.getBoundingClientRect()
        const targetY = rect.top + window.scrollY - window.innerHeight * 0.3
        window.scrollTo({ top: Math.max(0, targetY), behavior: getScrollBehavior() })
      }
    }

    triggerAnnotationPulse(annotationId)
    setTimeout(() => triggerAnnotationPulse(annotationId), 150)
  }

  const handleJumpToHeading = (headingId: string) => {
    if (!headingId || typeof document === "undefined") return
    const targetEl =
      getOutlineHeadingElement(headingId) ??
      container.querySelector<HTMLElement>(`#${CSS.escape(headingId)}`) ??
      document.getElementById(headingId)
    if (!targetEl) return
    const behavior = getScrollBehavior()
    let didScroll = false
    if (typeof targetEl.scrollIntoView === "function") {
      try {
        targetEl.scrollIntoView({ behavior, block: "start" })
        didScroll = true
      } catch {
        didScroll = false
      }
    }
    if (!didScroll && typeof targetEl.getBoundingClientRect === "function") {
      const rect = targetEl.getBoundingClientRect()
      const targetY = rect.top + (window.scrollY || 0) - 24
      window.scrollTo({ top: Math.max(0, targetY), behavior })
    }
    if (
      isOutlineSidebarOpen.value &&
      typeof window !== "undefined" &&
      window.innerWidth > 0 &&
      outlineSidebarWidth.value > window.innerWidth * 0.5
    ) {
      setOutlineSidebarOpen(false)
    }
  }

  onLayoutChange = () => {
    syncPaperSurfaceTheme()
    applyUpdatedHighlightStyles()
    outlineTree.value = parseDocumentOutline(container, { pageTitle: docMetadata.value.title })
    window.requestAnimationFrame(() => {
      anno?.state?.store?.recalculatePositions()
      recomputeMinimap()
    })
  }

  if (typeof window.matchMedia === "function") {
    const colorSchemeMedia = window.matchMedia("(prefers-color-scheme: dark)")
    const handleColorSchemeChange = () => {
      syncPaperSurfaceTheme()
      applyUpdatedHighlightStyles()
    }
    if (typeof colorSchemeMedia.addEventListener === "function") {
      colorSchemeMedia.addEventListener("change", handleColorSchemeChange)
    }
  }

  // 8. Mount Preact UI inside Shadow DOM
  render(
    <ReaderWorkspace
      onConfirmHighlight={handleConfirmHighlight}
      onSaveNote={handleSaveNote}
      onDeleteAnnotation={handleDeleteAnnotation}
      onCreateFreeNote={handleCreateFreeNote}
      onCancelSelection={handleCancelSelection}
      onJumpToAnnotation={handleJumpToAnnotation}
      onJumpToHeading={handleJumpToHeading}
      layoutControls={layoutControls}
    />,
    mountNode,
  )

  window.addEventListener(
    "pagehide",
    (event) => {
      if (!event.persisted) {
        anno?.destroy()
        anno = null
      }
    },
    { once: true },
  )

  if (!isReadOnlyMode.value) {
    let loadedSettings = initialLayoutSettings !== null
    const stopSettings = connectSettings(
      (snapshot) => {
        loadedSettings = true
        layoutControls.updateSettings(snapshot.settings)
        applyReaderSettings(snapshot.settings)
        settingsWarning.value = snapshot.warning
        applyThemeToElement(hostEl, snapshot.settings.theme)
        applyUpdatedHighlightStyles()
      },
      daemonBaseUrl.value,
      () => {
        if (!loadedSettings) layoutControls.updateSettings(DEFAULT_SETTINGS)
      },
    )
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) stopSettings()
    })
  }

  // 9. Load initial annotations and start cross-tab BroadcastChannel sync
  const initialList = await fetchInitialAnnotations(docId)
  loadW3CListIntoRecogito(initialList)
  void updateFaviconBadge(initialList.length > 0, document)

  initBroadcastChannels(
    docId,
    (remoteList) => {
      loadW3CListIntoRecogito(remoteList)
      void updateFaviconBadge(remoteList.length > 0, document)
    },
    () => {
      applyUpdatedHighlightStyles()
    },
    (nextTheme) => {
      applyThemeToElement(hostEl, nextTheme)
    },
  )
}

// Auto-initialize in browser when loaded as a script tag
if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  !(window as unknown as Record<string, unknown>).__HTDR_DISABLE_AUTO_INIT__
) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initReader()
    })
  } else {
    void initReader()
  }
}
