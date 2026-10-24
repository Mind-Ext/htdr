# htdr Settings Architecture & Synchronization Plan

### ⚙️ Single Source of Truth (`settings.json`) & Bidirectional Visual Control Panel

---

## 1. Overview & Architectural Principles

`htdr` adopts a **hybrid configuration model** inspired by VS Code:

- **Single Source of Truth on Disk:** All configuration lives in human-readable,
  version-controllable JSON at `~/htdr-library/settings.json`.
- **Visual Control Panel:** The web interface (served at `/settings` and `/init`, built with Preact
  components as detailed in [`PLAN_frontend.md`](./PLAN_frontend.md)) provides an interactive UI for
  adjusting preferences without manually editing JSON.
- **Bi-directional Synchronization:** Edits in the UI write directly to `settings.json`. External
  edits made via text editors (e.g. Vim, VS Code) are detected on disk and propagated to all active
  browser tabs in real time.
- **Editor Escape Hatch:** A 1-click action (`[ 📄 Edit in Text Editor ]`) opens `settings.json` in
  the user's default editor via native OS commands (`open`, `xdg-open`).

---

## 2. Configuration Domains

`settings.json` unifies preferences across the reading frontend and backend ingestion:

1. **Highlight & Annotation Styles:**
   - Configures color fills (Soft Yellow, Sage Green, Cyan, Coral, Purple) and border/underline
     modes (Solid, Wavy).
   - Defines keyboard shortcuts (`1`–`9`) and semantic labels.
   - Directly drives the Recogito styling layer described in
     [`PLAN_frontend.md` §2](./PLAN_frontend.md#2-configurable-highlight--annotation-styles).

2. **Third-Party Script Whitelist:**
   - Whitelist regex patterns (e.g. `^https?:\/\/.*arxiv\.org\/.*header.*\.js`) tested during
     ingestion.
   - Drives the script neutralization pipeline defined in
     [`PLAN_ingestion.md` §4.8](./PLAN_ingestion.md#8-third-party-javascript-handling-whitelist--default-block-policy).

3. **Workspace Preferences:**
   - Reader display preferences: default highlight color, minimap visibility, font size, and line
     height.

4. **HTML DOM Pruning Selectors (`pruneSelectors`):**
   - Global (`"*"`) and host-specific CSS selectors used by the userscript during the in-memory DOM
     clone phase to strip structural clutter (cookie banners, modals, footers, funder badges).
   - Prevents unneeded subresources in pruned elements from being requested or saved to disk.
   - Drives the pre-fetch cleansing pipeline defined in
     [`PLAN_ingestion.md` §4.14](./PLAN_ingestion.md#14-structural-html-dom-pruning-pre-fetch-cleansing).

---

## 3. System Architecture & Synchronization Flow

```
 ┌──────────────────────────────────────────────┐
 │    Control Panel UI (/settings, /init)       │
 │    - Color Pickers & Style Previews          │
 │    - Whitelist Regex Manager & URL Tester    │
 │    - [ 📄 Edit in Text Editor ] Action       │
 └──────────────────────┬───────────────────────┘
                        │
   GET /api/settings    │  PUT /api/settings
   (Fetch state)        │  (Atomic validated write)
                        │
 ┌──────────────────────▼───────────────────────┐
 │              Local htdr Daemon               │
 │             (Node HTTP Server)               │
 └──────────────┬───────────────────────────────┘
                │
Atomic File I/O │ fs.watch() (dir-level, debounced)
(.tmp + rename) │ (Detects external file edits)
                │
 ┌──────────────▼───────────────────────────────┐
 │         ~/htdr-library/settings.json         │
 │            (Single Source of Truth)          │
 └──────────────────────────────────────────────┘
                │
        BroadcastChannel
    ("htdr_settings_sync")
                │
 ┌──────────────▼───────────────────────────────┐
 │   Active Reading Tabs (/read/:docId/)        │
 │   (Updates CSS variables & Recogito live)    │
 └──────────────────────────────────────────────┘
```

---

## 4. API Surface

- **`GET /api/settings`**: Returns current `settings.json` contents (merges with defaults if
  missing).
- **`PUT /api/settings`**: Validates schema, color strings, and regex syntax; then writes atomically
  (`.tmp` + rename).
- **`POST /api/settings/open`**: Invokes the OS default file handler (`xdg-open` / `open` /
  `cmd /c start`) to open `settings.json` in the user's editor.
- **`POST /api/settings/test-regex`**: Helper for testing candidate URLs against whitelist regex
  patterns.

---

## 5. Live Synchronization & Error Resilience

- **Hot Reloading via `fs.watch`:** The daemon monitors the library directory for changes to `settings.json` (watching the parent directory with debounce so atomic editor saves via rename are caught reliably). When
  modified externally, the daemon invalidates cached settings and dispatches a sync event via
  `BroadcastChannel("htdr_settings_sync")`, dynamically refreshing CSS variables in all open reader
  tabs without a page reload.
- **Corrupted JSON Guard:** If a manual edit introduces a syntax error, the daemon preserves the
  corrupted file untouched, falls back to in-memory safe defaults, and signals a non-destructive
  warning in the UI banner.
- **Initial Bootstrap:** If `settings.json` does not exist on first launch, the daemon automatically
  writes the default configuration.
