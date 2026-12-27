import { A11Y_BASELINE_CSS, DESIGN_TOKENS_CSS } from "../ui/tokens.ts"

export const LIBRARY_CSS = `${DESIGN_TOKENS_CSS}\n${A11Y_BASELINE_CSS}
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
select {
  font: inherit;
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
  font-size: 15px;
  margin: 0 0 5px;
  line-height: 1.5;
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
.htdr-btn {
  height: 34px;
}
.tools {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: nowrap;
  margin-bottom: 16px;
}
.tools input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  height: 36px;
}
.tools label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
select {
  height: 36px;
  padding: 6px 10px;
  background: var(--htdr-bg-surface);
  color: var(--htdr-text-primary);
  border: 1px solid var(--htdr-border);
  border-radius: 4px;
  max-width: 100%;
}
.counts {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  color: var(--htdr-text-muted);
  margin-bottom: 10px;
}
.counts-summary {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
  border: 1px solid var(--htdr-border);
  border-radius: 7px;
}
.paper {
  background: var(--htdr-bg-surface);
  padding: 18px 20px;
  border-bottom: 1px solid var(--htdr-border);
}
.paper:first-child {
  border-top-left-radius: 6px;
  border-top-right-radius: 6px;
}
.paper:last-child {
  border-bottom: 0;
  border-bottom-left-radius: 6px;
  border-bottom-right-radius: 6px;
}
h2 a {
  color: var(--htdr-text-primary);
  text-decoration: none;
}
h2 a:hover {
  text-decoration: underline;
}
.meta {
  color: var(--htdr-text-muted);
  overflow-wrap: anywhere;
  margin-bottom: 6px;
}
.meta-details {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.meta-sep {
  user-select: none;
  opacity: 0.6;
}
.meta a {
  display: inline-flex;
  align-items: center;
  padding: 0 7px;
  border-radius: var(--htdr-radius-pill);
  background: var(--htdr-bg-subtle);
  border: 1px solid var(--htdr-border);
  color: var(--htdr-text-primary);
  line-height: 1.4;
  text-decoration: none;
  transition:
    background 0.12s ease,
    border-color 0.12s ease;
}
.meta a:hover {
  background: var(--htdr-bg-surface-hover);
  border-color: var(--htdr-text-dim);
}
.authors {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
  margin-bottom: 4px;
}
.paper-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.activity {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  color: var(--htdr-text-dim);
}
.actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.action-icon-btn {
  width: 32px;
  height: 32px;
  padding: 0;
}
.action-menu-wrap {
  position: relative;
}
.action-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  min-width: 148px;
  padding: 4px;
  background: var(--htdr-bg-surface);
  border: 1px solid var(--htdr-border);
  border-radius: var(--htdr-radius);
  box-shadow: var(--htdr-shadow-md);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.action-menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--htdr-radius-sm);
  background: transparent;
  color: var(--htdr-text-primary);
  font-size: var(--htdr-font-size-sm);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}
.action-menu-item:hover:not(:disabled) {
  background: var(--htdr-bg-surface-hover);
}
.action-menu-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.action-menu-item-danger {
  color: var(--htdr-status-danger);
}
.action-menu-item-danger:hover:not(:disabled) {
  background: var(--htdr-danger-subtle);
}
.dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.dialog {
  width: 100%;
  max-width: 420px;
  background: var(--htdr-bg-surface);
  border: 1px solid var(--htdr-border);
  border-radius: 8px;
  box-shadow: var(--htdr-shadow-md);
  padding: 18px 20px;
}
.dialog h2 {
  font-size: 16px;
  margin: 0 0 8px;
}
.dialog p {
  margin: 0 0 18px;
  overflow-wrap: anywhere;
}
.dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.empty {
  text-align: center;
  padding: 60px 20px;
  background: var(--htdr-bg-surface);
  border: 1px dashed var(--htdr-border);
  border-radius: 7px;
}
.empty h2 {
  font-size: 18px;
}
.notice {
  margin: 12px 0;
  padding: 12px;
  background: var(--htdr-bg-subtle);
  border: 1px solid var(--htdr-border);
  border-radius: 5px;
  overflow-wrap: anywhere;
}
[role="alert"] {
  color: var(--htdr-status-danger);
}
.status {
  min-height: 24px;
  color: var(--htdr-text-muted);
}
@media (max-width: 760px) {
  main {
    padding: 20px 14px 80px;
  }
  .tools {
    flex-wrap: wrap;
  }
  .tools input {
    flex-basis: 100%;
  }
  .paper {
    padding: 14px;
  }
}
`
