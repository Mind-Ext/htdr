import { DESIGN_TOKENS_CSS, A11Y_BASELINE_CSS } from "../ui/tokens.ts"

export const SETTINGS_CSS = `${DESIGN_TOKENS_CSS}\n${A11Y_BASELINE_CSS}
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 22px;
}
.heading-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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
.storage-section {
  margin-top: 16px;
}
.row p {
  margin: 2px 0 0;
  font-size: 12px;
}
.style-override-mode {
  flex-wrap: wrap;
}
.style-override-mode select {
  width: auto;
  max-width: min(100%, 15.5rem);
  field-sizing: content;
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
input:not([type="checkbox"]),
select,
.htdr-btn,
.style-handle {
  height: 34px;
}
input[type="color"] {
  width: 36px;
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
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  align-items: end;
}
.style-fields-left {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  gap: 8px;
  align-items: end;
}
.style-fields-right {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 70px 36px;
  gap: 8px;
  align-items: end;
}
.style-handle {
  width: 36px;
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
  line-height: 16px;
  font-size: 11px;
  color: var(--htdr-text-muted);
}
.preview {
  margin-top: 10px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-auto-rows: 1fr;
  align-items: stretch;
  gap: 8px;
}
.preview-sample {
  min-height: 40px;
  height: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.5;
  isolation: isolate;
}
.preview-light {
  background: #faf9f8;
  color: #24201e;
  border: 1px solid var(--htdr-border);
}
.preview-light .preview-text {
  color: #24201e;
}
.preview-light .preview-highlight-layer {
  mix-blend-mode: multiply;
}
.preview-dark {
  background: #161413;
  color: #f3f0ee;
  border: 1px solid rgba(232, 227, 223, 0.14);
}
.preview-dark .preview-text {
  color: #f3f0ee;
}
.preview-dark .preview-highlight-layer {
  mix-blend-mode: screen;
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
  position: relative;
  display: inline-block;
  padding: 1px 3px;
}
.preview-highlight-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: 2px;
  padding-bottom: 1px;
  box-sizing: content-box;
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
.prune-add-rule {
  border-top: 1px solid var(--htdr-border);
  padding-top: 14px;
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
.prune-summary::-webkit-details-marker {
  display: none;
}
.prune-chevron {
  flex-shrink: 0;
  transition: transform 0.12s ease;
}
.prune-rule[open] > .prune-summary .prune-chevron {
  transform: rotate(90deg);
}
.prune-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
  color: var(--htdr-text-primary);
}
.settings-switch {
  appearance: none;
  flex: 0 0 auto;
  width: 34px;
  height: 20px;
  margin: 0;
  padding: 2px;
  border: 1px solid var(--htdr-border);
  border-radius: 999px;
  background: var(--htdr-bg-subtle);
  cursor: pointer;
}
.settings-switch::before {
  content: "";
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--htdr-text-muted);
  transition: transform 0.12s ease;
}
.settings-switch:checked {
  background: var(--htdr-switch-on);
  border-color: var(--htdr-switch-on-border);
}
.settings-switch:checked::before {
  transform: translateX(14px);
  background: #fff;
}
.shortcuts-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px 128px;
  margin-top: 16px;
}
.shortcut-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 48px;
  align-items: center;
  gap: 12px;
  grid-column: 1;
}
.shortcut-field:nth-child(n + 6) {
  grid-column: 2;
}
.shortcut-field:nth-child(6) {
  grid-row: 1;
}
.shortcut-field:nth-child(7) {
  grid-row: 2;
}
.shortcut-field:nth-child(8) {
  grid-row: 3;
}
.shortcut-field input {
  max-width: 48px;
  text-align: center;
}
.prune-body {
  display: grid;
  gap: 10px;
  padding: 10px 0 4px;
}
.site-rule-actions {
  margin-top: 4px;
}
.rule-save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
}
.script-rule-hint {
  margin-inline-start: auto;
}
.prune-body + .prune-body {
  margin-top: 12px;
  border-top: 1px solid var(--htdr-border);
}
.prune-body h4 {
  margin: 4px 0 0;
  font-size: 13px;
}
.prune-head {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
input:disabled,
textarea:disabled,
.prune-body :is(input, textarea)[readonly] {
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
  .style-fields,
  .preview,
  .defaults,
  .shortcuts-grid {
    grid-template-columns: 1fr;
  }
  .shortcut-field:nth-child(n) {
    grid-column: 1;
    grid-row: auto;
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
