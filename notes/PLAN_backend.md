# htdr Backend & Storage Architecture Plan

### 🎓 Local-First Deduplicated Web Paper Archiver & Ingestion Pipeline

---

## 1. Scope & Philosophy: Focused Utility, Not a KMS

`htdr` is **strictly a reading, archiving, and annotation tool** — not a heavy Knowledge Management
System (KMS).

### Explicit Non-Goals:

- **No Complex Library Management:** We do not build tagging hierarchies, collections, PDF
  management, or bibliography engines. Users manage collections and citations in **Zotero** (using
  standard URL links to `http://127.0.0.1:23742/read/:docId/`).
- **No Custom Search/Delete Database:** File operations (searching, deleting, moving) are performed
  directly in your local file manager (`fzf`, Finder, Nautilus, `ripgrep`).
- **Zero Lock-In:** Documents are standard, offline HTML folders with open W3C annotations inside
  `htdr-data.js` on disk.

### Core Focus:

1. **High-Fidelity Capture:** Ingesting rendered web papers (arXiv HTML, blogs, documentation) with
   automated SHA-256 asset deduplication.
2. **Interactive Reading & Annotation:** Serving `/read/:docId/` with dynamic in-memory script
   injection, W3C Web Annotations, and real-time disk persistence.

---

## 2. System Architecture & Directory Layout

```
~/htdr-library/                                  <-- Default Library Root (in $HOME)
├── documents/                                   <-- Flat document folders (invariant domain_path)
│   ├── arxiv.org_html_2607.13639v1/
│   │   ├── index.html                           (Immutable paper DOM: relative paths & injected metadata)
│   │   ├── htdr-data.js                         (Single Source of Truth: metadata & W3C Web Annotations)
│   │   ├── assets/                              (Document-unique figures)
│   │   │   └── performance.png
│   │   └── shared_assets/                       (Hardlinked to .shared_assets/ - auto-materialized on copy)
│   │       ├── e2fc714c4e01a067.css             (Shared stylesheet)
│   │       ├── d41d8cd98f00b204.woff2           (Shared font)
│   │       └── htdr-reader.js                   (Shared reader engine bundle)
│   └── lilianweng.github.io_posts_2023-01-27-the-transformer-family-v2/
│       └── ...
│
├── .shared_assets/                              <-- Central Content-Addressed Store (CAS) & Named Static Assets
│   ├── e2fc714c4e01a067.css                     (Immutable original CSS, 16-hex CAS key)
│   ├── d41d8cd98f00b204.woff2                   (MathJax / Typekit fonts, 16-hex CAS key)
│   └── htdr-reader.js                           (Named static reader engine bundle)
│
├── assets.json                                  <-- Remote URL → CAS 16-hex hash mapping
└── settings.json                                <-- User highlight styles, preferences & script whitelist
```

### Codebase Repository Layout (`src/`)

```
src/
├── daemon/          # CLI & local HTTP daemon (server, CAS storage, ingestion routes)
├── reader/          # In-paper Preact reading & annotation workspace
├── connector/       # Browser capture userscript (Tampermonkey / Violentmonkey)
└── shared/          # Shared TypeScript types & contracts
```
Build artifacts are compiled into top-level `dist/` (`dist/daemon.mjs`, `dist/htdr-reader.js`, `dist/htdr-connector.user.js`).

---

## 3. Document ID & Flat Folder Layout

Document folders inside `documents/<docId>/` and reading URLs `/read/<docId>/` use a flat,
deterministic, and invariant naming scheme based on the source URL:

- **Flat & Invariant:** Mirrors the publisher's domain and path (e.g. `arxiv.org_html_2607.13639v1`,
  `lilianweng.github.io_posts_2023-01-27-the-transformer-family-v2`), guaranteeing zero duplicate
  folders across varied referral links.
- **Stylus / UserCSS Matching:** Because every document starts with the publisher's domain, user
  styles matching `@-moz-document url-prefix("http://127.0.0.1:23742/read/<domain>")` apply
  seamlessly across all archived documents from that domain.
- **Functional Query Whitelist:** Retains key content identifiers (`_id=...`, `_v=...`) while safely
  stripping tracking junk (`utm_*`, `ref`).

*(For the complete normalization pipeline and query whitelist specification, see [`PLAN_ingestion.md`](./PLAN_ingestion.md).)*

---

## 4. Ingestion Pipeline & Component Architecture

```
[ Active Browser Tab (Paper / Article Open) ]
                     │
       1. User clicks "[ 📥 Save to htdr ]"
                     │
                     ▼
[ Userscript Client (Tampermonkey / Violentmonkey) ]
   └── Captures DOM, discovers assets, extracts metadata & serializes payload
       (See PLAN_ingestion.md for complete client-side pipeline specifications)
                     │
       2. POST /api/ingest via GM_xmlhttpRequest
                     │
                     ▼
[ Local Ingestion Daemon (http://127.0.0.1:23742) ]
   ├── 1. STAGING: Creates temporary directory: documents/.staging_<docId>_<timestamp>/
   │
   ├── 2. ASSET PROCESSING & CAS DEDUPLICATION:
   │     ├── Computes SHA-256 hash (truncated to 16 hex chars) for uploaded buffers
   │     ├── Classifies assets via Unified 8 KB rule: CSS/fonts/icons ≤ 8 KB → shared_assets/, figures/media > 8 KB → assets/
   │     ├── Persists new shared CAS assets into .shared_assets/<16-hex-hash>.<ext> and maintains named static .shared_assets/htdr-reader.js
   │     ├── Hardlinks shared assets (CAS + static htdr-reader.js) into .staging_.../shared_assets/ (CoW for rewritten CSS)
   │     └── Stores document-specific figures into .staging_.../assets/
   │
   ├── 3. DOM TRANSFORMATION, ENRICHMENT & METADATA INJECTION:
   │     ├── Rewrites subresource refs to relative assets/ or shared_assets/ paths (marked with data-htdr-modified="true" and data-htdr-original-<attr>)
   │     ├── Enriches <head> with missing Highwire Press (<meta name="citation_*">) tags with data-htdr-injected="true"
   │     ├── Injects <script src="./htdr-data.js" data-htdr-injected="true"></script> and <script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script> at end of index.html
   │     └── Writes .staging_.../htdr-data.js (initial window.__HTDR_DATA__ = { metadata, annotations: [] }) and index.html
   │
   └── 4. ATOMIC COMMIT (Transactional Hand-off):
         ├── Atomic rename: fs.renameSync(.staging_..., documents/<docId>/)
         ├── Updates assets.json atomically (.tmp + rename)
         └── On error/drop: immediately purges .staging_... (zero corrupted partial state)
```

---

## 5. Ultra-Lean API Surface

| Endpoint                      | Method | Caller     | Purpose                                                                     |
| :---------------------------- | :----- | :--------- | :-------------------------------------------------------------------------- |
| **`/read/:docId/`**           | `GET`  | Browser    | Serves document with dynamic in-memory annotator script injection.          |
| **`/read/:docId/*`**          | `GET`  | Browser    | Serves relative document assets (`./assets/`, `./shared_assets/`).          |
| **`/api/annotations/:docId`** | `GET`  | Client     | Reads W3C annotations from disk (`documents/<docId>/htdr-data.js`).          |
| **`/api/annotations/:docId`** | `PUT`  | Client     | Atomically saves updated W3C annotations to `documents/<docId>/htdr-data.js`. |
| **`/api/ingest`**             | `POST` | Userscript | Ingests captured document, performs CAS deduplication, and commits to disk. |
| **`/api/preflight`**          | `POST` | Userscript | Quick CAS check to skip uploading existing shared assets.                   |
| **`/api/health`**             | `GET`  | Userscript | Verifies daemon is running before showing capture UI on external pages.     |
| **`/init`**                   | `GET`  | Browser    | Serves onboarding & setup page (userscript install link, library settings). |

---

## 6. Storage, CAS Deduplication & Hardlinking

- **Filesystem Hardlinking:** Shared fonts and stylesheets (content-addressed CAS assets: `<16-hex-hash>.<ext>`)
  and the named static reader engine bundle (`htdr-reader.js`) are stored in `.shared_assets/` and
  hardlinked into `documents/<docId>/shared_assets/`, saving 50%–85% disk space compared to PDFs.
  - **CAS Assets (`<16-hex-hash>.<ext>`):** Keyed by the first 16 hex characters of their SHA-256
    content hash. Truly immutable.
  - **Named Static Assets (`htdr-reader.js`):** Keyed by canonical filename for offline browser execution.
    Maintained and refreshed on runtime updates.
- **Copy-on-Write for CSS:** CSS files with rewritten relative asset paths are created as
  copy-on-write copies to prevent mutating master CAS assets.
- **Automatic Hardlink Materialization:** Standard `cp -r`, zip utilities, and GUI file managers
  (Finder, Nautilus, Explorer) automatically materialize hardlinks into independent physical files
  when copying or archiving.
- **Cross-Platform Filesystem Resilience & Master Sharding:**
  - **NTFS 1,024 Link Ceiling (Windows):** NTFS restricts any single physical file to at most 1,024 hard links (`ERROR_TOO_MANY_LINKS`). For hyper-frequent shared assets (`htdr-reader.js`, shared KaTeX fonts), the daemon uses **Master Sharding**: when a master blob nears 1,000 links, it spawns a clone in `.shared_assets/` (`<asset>.<shard>.<ext>`) to link from, preserving 99.9% deduplication across massive libraries (10,000+ papers).
  - **FAT32 / exFAT / Network Fallback:** For external USB drives or NAS shares lacking hardlink support (`ERROR_NOT_SUPPORTED`), the daemon seamlessly falls back to physical copies (`linkOrCopyAsset`), keeping libraries fully portable and functional.
- **Atomic Transactions:** Ingestion occurs in `.staging_<docId>_<timestamp>/` with an atomic directory
  rename, guaranteeing zero partial or corrupted states.

---

## 7. Built-in Portability & Ingestion Injection Specification

Every document folder in `~/htdr-library/documents/<docId>/` is **a self-contained, fully portable offline website from day one**. Copying or zipping the folder materializes CAS hardlinks into independent files without breaking links or requiring a running daemon.

### 1. Unified Single-Document Layout (`index.html` + `htdr-data.js`)

- **Immutable Paper DOM (`index.html`):** `index.html` is written **once** during ingestion and remains completely immutable afterwards. Highlighting and note-taking never touch or rewrite the paper HTML.
- **Single Source of Truth (`htdr-data.js`):** All structured metadata and W3C Web Annotations live in `htdr-data.js`.
- **Zero Search Duplication:** Exactly one HTML file per paper prevents `ripgrep` / `fzf` / `rg` from returning duplicate hits across your library.
- **100% Lossless Reversibility:** All synthetic additions carry `data-htdr-injected="true"`, and modified author attributes carry `data-htdr-modified="true"` with `data-htdr-original-<attr>` (e.g. `data-htdr-original-src`, `data-htdr-original-href`, `data-htdr-original-type`).
- **Offline Self-Sufficiency:** Double-clicking `index.html` directly in any browser (`file:///`) loads `htdr-data.js` natively without CORS blocks, rendering all highlights, notes, search, and minimap offline.

### 2. Complete Provenance & Modification Audit Across Formats

To maintain complete transparency, safety, and reversibility, `htdr` tracks every modification across HTML, CSS, JavaScript, and the library master index using a unified 2-concept model:
1. **Synthetic Nodes Added:** `data-htdr-injected="true"`
2. **Original Attributes Modified:** `data-htdr-modified="true"` + `data-htdr-original-<attr>="..."`

#### A. HTML Modified Existing Elements (`data-htdr-modified="true"`)
Original author elements whose attributes were rewritten or neutralized follow the unified pattern:
```html
<!-- Stylesheet rewritten to shared CAS asset (preserves original URL) -->
<link rel="stylesheet" 
      href="./shared_assets/e2fc714c4e01a067.css" 
      data-htdr-modified="true" 
      data-htdr-original-href="https://arxiv.org/browse/0.3.4/css/arxiv.css">

<!-- Author script neutralized by default (type set to text/plain, preserving original type & URL) -->
<script type="text/plain" 
        src="./assets/paper-specific-widget.js" 
        data-htdr-modified="true" 
        data-htdr-original-type="text/javascript" 
        data-htdr-original-src="https://arxiv.org/browse/0.3.4/js/widget.js"></script>

<!-- Inline author script neutralized (originally untyped) -->
<script type="text/plain" 
        data-htdr-modified="true" 
        data-htdr-original-type="">
  /* original inline code preserved intact */
</script>

<!-- Figures rewritten to local asset -->
<img src="./assets/performance.png" 
     data-htdr-modified="true" 
     data-htdr-original-src="https://arxiv.org/html/2607.13639v1/figures/perf.png">
```

#### B. HTML Injected Synthetic Elements (`data-htdr-injected="true"`)
100% synthetic nodes created and inserted by `htdr`. Safe to remove via `document.querySelectorAll('[data-htdr-injected]').forEach(el => el.remove())` without deleting original paper figures or styles:

```html
<!-- In <head>: Synthesized Highwire Press Metadata ("Fill-if-Missing") -->
<meta name="citation_title" content="OvisOCR2 Technical Report" data-htdr-injected="true">
<meta name="citation_author" content="ATH-MaaS" data-htdr-injected="true">
<meta name="citation_author" content="Alibaba Group" data-htdr-injected="true">
<meta name="citation_date" content="2026/07/15" data-htdr-injected="true">
<meta name="citation_arxiv_id" content="2607.13639v1" data-htdr-injected="true">
<meta name="citation_abstract" content="We introduce OvisOCR2..." data-htdr-injected="true">

<!-- In <body>: Portable Data Container & Shared Reader Engine -->
<script src="./htdr-data.js" data-htdr-injected="true"></script>
<script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>
```

#### C. The Unified Data Container (`htdr-data.js`)
`htdr-data.js` stores both paper metadata and standard W3C Web Annotations. By placing the opening `{` on the second line after the assignment operator `=`, **dropping the first line (`tail -n +2`) produces 100% strict, valid JSON** with zero regex parsing required:

```javascript
window.__HTDR_DATA__ =
{
  "metadata": {
    "id": "arxiv.org_html_2607.13639v1",
    "title": "OvisOCR2 Technical Report",
    "authors": [
      "ATH-MaaS",
      "Alibaba Group"
    ],
    "date": "2026-07-15",
    "arxivId": "2607.13639v1",
    "sourceUrl": "https://arxiv.org/html/2607.13639v1",
    "capturedAt": "2026-08-22T19:40:00Z"
  },
  "annotations": [
    {
      "@context": "http://www.w3.org/ns/anno.jsonld",
      "id": "urn:uuid:4a2f8b1c-9921-4b77-8df2-098b1a329d44",
      "type": "Annotation",
      "created": "2026-08-22T20:30:00Z",
      "modified": "2026-08-22T20:30:00Z",
      "target": {
        "source": "index.html",
        "selector": [
          {
            "type": "TextQuoteSelector",
            "exact": "transformer architectures scale predictably",
            "prefix": "Recent work has shown that ",
            "suffix": " with compute."
          }
        ]
      },
      "body": [
        {
          "type": "TextualBody",
          "value": "Key architectural premise",
          "purpose": "commenting"
        }
      ]
    }
  ]
}
```

##### Instant CLI & Tooling Ergonomics:
- **In UNIX / Bash:** `tail -n +2 htdr-data.js | jq .metadata.title`
- **In Python:**
  ```python
  import json
  with open("htdr-data.js") as f:
      next(f)  # Skip line 1 (`window.__HTDR_DATA__ =`)
      data = json.load(f)  # Direct native JSON parse!
  ```
- **In Browser / `file:///`:** Executes natively as JavaScript, setting `window.__HTDR_DATA__` synchronously before the reader client boots.

#### D. CSS Rewritten `url(...)` & `@import` Rules (Header & Inline Comments)
Because `.css` files lack HTML DOM attributes, provenance is preserved via standardized comments:
```css
/* [htdr-modified] original-source: https://arxiv.org/browse/0.3.4/css/arxiv-html-papers.css */

@font-face {
  font-family: 'KaTeX_Math';
  src: url("./shared_assets/d41d8cd98f00b204.woff2") format("woff2"); /* htdr-original: https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2 */
}
```

#### E. JavaScript Rewritten Subresource Paths (Header Comments)
For external scripts whose subresources or dynamic imports are rewritten:
```javascript
// [htdr-modified] original-source: https://arxiv.org/browse/0.3.4/js/arxiv-header.js
```

#### F. Library Master URL-to-CAS Mapping (`assets.json`)
The library root (`~/htdr-library/assets.json`) maintains the definitive bidirectional mapping between all remote URLs and local CAS 16-hex hashes:
```json
{
  "https://arxiv.org/browse/0.3.4/css/arxiv-html-papers.css": "e2fc714c4e01a067.css",
  "https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2": "d41d8cd98f00b204.woff2"
}
```

### 3. Dual-Mode Reader Behavior (`htdr-reader.js`)

The client script detects its execution environment automatically:

```typescript
export const isLiveDaemon = window.location.protocol.startsWith("http") &&
  (window.location.port === "23742" || window.location.host.includes("127.0.0.1:23742"));
```

| Capability | Live Daemon Mode (`http://127.0.0.1:23742/read/:docId/`) | Static / Offline Copy (`file:///` or external static host) |
| :--- | :--- | :--- |
| **Top Banner** | Hidden (Clean, focused reading). | **SingleFile-Style Archival Banner** in Shadow DOM:<br>`🎓 htdr Archived on ... · Source: ... (Read-only copy. Open in htdr ↗)` |
| **Highlight Creation** | Enabled (Floating selection pill: ✏️ Highlight / 💬 Note). | **Disabled** (Native browser text selection without popups). |
| **Existing Highlights** | Fully rendered with active color fills & underlines. | Fully rendered with active color fills & underlines. |
| **Sidebar & Search** | Full editing (Edit commentary, Delete, Search, Color switcher). | **Review Mode** (Search, jump-to-highlight, and Markdown copy active; Edit/Delete hidden). |
| **Side Strip Minimap** | Fully interactive (tick markers, quote tooltips, click to scroll). | Fully interactive (tick markers, quote tooltips, click to scroll). |
| **Data Sync** | Real-time `PUT /api/annotations/:docId` + `BroadcastChannel`. | **Disabled** (Zero network requests). |

---

## 8. Privacy & Security

- **Strict Localhost Binding:** Daemon binds strictly to `127.0.0.1` by default (port `23742` with
  automated fallback).
- **DOM Sanitization:** Userscript strips sensitive session tokens and inline telemetry prior to
  bundle transmission.
- **Isolated Shadow DOM:** Injected workspace UI elements run inside Shadow DOM boundaries,
  preventing third-party paper scripts or stylesheets from accessing or altering the reading
  workspace.

---

## 9. Runtime & Desktop Architecture (v1 Node CLI Daemon & v2 Tauri Tray Shell)

`htdr` runs on Node.js (≥ 24 LTS) as a bundled ESM CLI and persistent background daemon (`dist/daemon.mjs`), with a minimal Tauri v2 native system tray supervisor planned for v2. For comprehensive packaging, OS service integration, and distribution specifications, see **[`PLAN_desktop.md`](./PLAN_desktop.md)**.

### 1. Dual-Mode Lifecycle (`src/daemon/main.ts`)

- **CLI Utility Mode (When invoked with subcommands):**
  - Commands like `htdr prune`, `htdr init`, `htdr inject`, or `htdr --help` execute synchronously in the
    terminal and exit immediately (`process.exit(0)`) without background overhead.
- **Background HTTP Daemon (`htdr` or `htdr serve`):**
  - Starts the local HTTP daemon on `127.0.0.1:23742`.
  - In v1, managed via user-level OS services (`systemd --user`, `LaunchAgents`, Windows Startup); in v2, supervised by the Tauri system tray shell.

### 2. System Tray Controls (v2 Tauri Shell)

- **Tray Menu Actions:**
  - `Open Library in Browser` (Navigates default browser to `http://127.0.0.1:23742/`)
  - `Open Archive Folder` (Reveals `~/htdr-library` in Finder / File Manager)
  - `Launch on Startup` (Toggles OS login item)
  - `Check for Updates...` (Checks for Ed25519-signed updates via `tauri-plugin-updater`)
  - `Quit` (Destroys tray icon and shuts down daemon sidecar)

### 3. Pure Browser Reading & Instant Transition

- Reading, annotation, and settings are handled 100% inside your everyday web browser (Chrome,
  Firefox, Safari, etc.) at `http://127.0.0.1:23742/read/:docId/`.
- **Immediate Capture Flow:** When the user clicks `[ 📥 Save to htdr ]` in the browser userscript,
  the active tab directly navigates to the newly ingested local paper URL—delivering an instant
  transition with zero notification clutter.
- **Decade-Proof URLs:** Standard local URLs guarantee that papers remain readable forever using any
  standard static file server.

---

## 10. Minimalist CLI Surface

Following the local-first philosophy, general file operations (listing, searching, deleting) are
delegated to native OS tools (`ls`, `fzf`, `rg`, `trash-put`). The CLI exposes only core operations:

| Command | Purpose |
| :--- | :--- |
| **`htdr [serve] [-d <path>] [-p <port>]`** | Starts the local HTTP daemon on `127.0.0.1:23742`. On very first run, automatically opens `/init` in browser. |
| **`htdr init`** | Explicitly opens the onboarding page (`http://127.0.0.1:23742/init`) in your browser for introduction, userscript installation link, and library setup. |
| **`htdr prune`** | Scans `.shared_assets/` (CAS) and purges unreferenced asset blobs after document directories are deleted in the file manager. |
| **`htdr inject <path> [docId]`** | Injects annotation scripts into an existing document directory or HTML file on disk. |

_(Note: A dedicated `export` CLI command is unnecessary for basic sharing because every document folder in `documents/<docId>/` is already a self-contained, portable offline website with automatic hardlink materialization.)_

---

## 11. Fault Tolerance, Concurrency & Edge Cases

### 1. Atomic Ingestion & Drop Recovery (Aborted Captures)

- **Problem:** A user closes the browser tab, navigates away, or loses connection while streaming
  large figures/assets during `POST /api/ingest`.
- **Mechanism:**
  - **Isolated Staging Sandbox:** Ingestion writes entirely into an ephemeral folder:
    `documents/.staging_<docId>_<timestamp>/`.
  - **Atomic Commit:** The document directory only becomes visible in `documents/<docId>/` via an
    atomic directory rename (`fs.rename`) after all assets are fully hashed, deduplicated, and
    verified.
  - **Immediate Error Purge:** If the request drops or errors mid-stream, the daemon immediately
    deletes `.staging_...` leaving zero partial or corrupted documents.
  - **Startup Scavenger:** On daemon boot, any leftover `.staging_*` folders from prior system
    crashes or power losses are automatically cleaned up.

### 2. Multi-Tab & Concurrent Annotation Concurrency

- **Problem:** A user opens the same paper across multiple browser tabs (or windows) and creates
  highlights simultaneously.
- **Mechanism:**
  - **Atomic File Replacement:** Saving `htdr-data.js` always writes to a `.tmp` file before an
    atomic rename, guaranteeing no torn or half-written reads.
  - **UUID-Based Array Merging:** Every annotation carries an immutable W3C UUID
    (`id: "urn:uuid:..."`) and timestamp (`modified`). `PUT /api/annotations/:docId` merges incoming
    annotations by ID rather than blindly overwriting the file, preventing Tab A's edits from being
    clobbered by Tab B.
  - **Cross-Tab Signal Sync:** The browser client uses `BroadcastChannel("htdr_sync_" + docId)` so
    that adding a highlight in one tab immediately reflects across all other open tabs of that paper
    in real time.

### 3. Windows Mandatory File Locking & Atomic Swap Retries

- **Problem:** Unlike POSIX systems where open files can be unlinked or replaced seamlessly, Windows enforces mandatory file locking. Background indexing services (Windows Search), anti-virus scanners, or active reader file handles can trigger transient `EBUSY` or `EPERM` errors during atomic directory swaps (`fs.rename`) or tmp-file replacements.
- **Mechanism:**
  - **Exponential Backoff Retry Loop:** Directory swap and atomic file replacement operations wrap in a non-blocking retry loop (e.g., 5 retries with 50ms–200ms exponential jitter backoff) before surfacing an error.
  - **Graceful Failure State:** If locks persist beyond the retry threshold, the operation fails cleanly without corrupting the existing target document or leaving half-written files.

