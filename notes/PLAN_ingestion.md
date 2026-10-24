# htdr Web Page Ingestion & Resource Fetching Architecture

### 📥 High-Fidelity Asset Capture, Userscript Feasibility & CAS Ingestion Pipeline

---

## 1. Executive Summary: Userscript Feasibility & Architecture

A **Userscript (Tampermonkey / Violentmonkey)** paired with the **Local Ingestion Daemon
(`http://127.0.0.1:23742`)** is **100% sufficient and architecturally superior** to a monolithic
browser extension (like SingleFile) for `htdr`'s requirements.

### Why Userscript + Daemon is Superior to SingleFile Extension:

- **SingleFile Weakness (Monolithic In-Browser Bundling):** SingleFile must fetch and Base64-encode
  all assets (images, fonts, stylesheets) entirely within browser memory, producing 50–100 MB HTML
  files that freeze browser tabs and bloat RAM.
- **`htdr` Advantage (Decoupled Pipeline + CAS):** `htdr` decouples DOM serialization (in browser)
  from deduplication and disk I/O (in daemon). High-speed native downloads, SHA-256
  Content-Addressed Storage (CAS), and hardlinking occur on disk, while the userscript only
  transmits the DOM snapshot and metadata.

---

## 2. Ingestion Pipeline & Division of Labor

```
[ Active Browser Tab (Paper / Article Open) ]
                     │
       1. User clicks "[ 📥 Save to htdr ]"
                     │
                     ▼
[ Userscript Client (Tampermonkey / Violentmonkey) ]
   ├── A. In-Memory Deep Clone: document.documentElement.cloneNode(true) for non-destructive mutation & cleanup
   ├── B. Rasterizes <canvas> elements to PNG data URIs & preserves dynamic form/details states
   ├── C. Serializes enriched in-memory DOM to string via outerHTML (capturing client-rendered MathJax/KaTeX)
   ├── D. Discovers subresource assets via DOM traversal; uses performance timing as auxiliary cache lookup
   ├── E. Two-Tier Asset Fetch:
   │      • Tier 1: window.fetch(url, { cache: "force-cache" }) for instant cache reads & in-tab blob: URLs
   │      • Tier 2: GM_xmlhttpRequest fallback if blocked by CORS or paywalls (preserves session cookies)
   ├── F. Computes SHA-256 hashes client-side via native crypto.subtle.digest (truncated to 16 hex chars)
   │
   ├── G. Preflight Hash Check:
   │      POST http://127.0.0.1:23742/api/preflight { manifest: [{ url, hash, contentType? }, ...] }
   │      (via GM_xmlhttpRequest)
   │      ▼
   │      Daemon checks .shared_assets/<16-hex-hash>.* on disk
   │      Daemon responds: { missingHashes: [hash3] }
   │
   └── H. POST http://127.0.0.1:23742/api/ingest:
          Sends DOM + metadata + assetManifest + ONLY binary blobs for missingHashes (existing fonts/CSS omitted!)
                     │
                     ▼
[ Local Ingestion Daemon (http://127.0.0.1:23742) ]
   ├── 1. STAGING SANDBOX:
   │      Creates ephemeral staging directory: documents/.staging_<docId>_<timestamp>/
   │
   ├── 2. ASSET WRITING & CAS DEDUPLICATION:
   │      ├── Direct Disk Streaming: Streams uploaded client-provided binary blobs (missingHashes) directly to staging
   │      ├── Fallback Fetcher: Only invokes native fetch() for secondary subresources (e.g. recursive CSS @import,
   │      │   unfetched @font-face discovered during AST parsing, or client-reported fetch failures)
   │      ├── Computes / verifies SHA-256 hashes (truncated to 16 hex chars)
   │      ├── Classifies assets via Unified 8 KB Rule:
   │      │     • Shared (CSS, WebFonts, favicons, external images/icons ≤ 8 KB) ➔ .shared_assets/<16-hex-hash>.<ext>
   │      │     • Document-specific (figures/media > 8 KB)                      ➔ .staging_.../assets/
   │      ├── Ensures named static reader bundle exists at .shared_assets/htdr-reader.js
   │      └── Hardlinks shared assets (CAS + htdr-reader.js) into .staging_.../shared_assets/
   │
   ├── 3. CSS REWRITING & RECURSIVE FONT/IMAGE RESOLUTION:
   │      ├── Parses CSS text for @import, @font-face { src: url(...) }, and background: url(...)
   │      ├── Rewrites internal CSS url() paths to relative ./shared_assets/ or ./assets/
   │      └── Stores rewritten CSS as Copy-on-Write (CoW) in document folder
   │
   ├── 4. DOM TRANSFORMATION & METADATA INJECTION:
   │      ├── Rewrites HTML subresource refs (<link>, <img>, <script>) to local relative paths
   │      │   (Annotates with data-htdr-modified="true" and data-htdr-original-<attr>)
   │      ├── Injects Highwire Press metadata tags (<meta name="citation_*">) if missing
   │      ├── Injects portable scripts:
   │      │   <script src="./htdr-data.js" data-htdr-injected="true"></script>
   │      │   <script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>
   │      └── Writes htdr-data.js (window.__HTDR_DATA__ = { metadata, annotations: [] }) and index.html
   │
   └── 5. CONCURRENCY LOCK & ATOMIC COMMIT:
          ├── In-Flight Lock: Map<string, Promise<IngestResponse>> coalesces concurrent saves of same docId
          ├── Re-Ingest Preservation: If documents/<docId>/htdr-data.js exists, preserves existing annotations
          ├── Atomic Swap: Swaps .staging_... into documents/<docId>/ via atomic directory rename
          ├── Updates assets.json (URL ➔ CAS 16-hex hash) atomically (.tmp + rename)
          └── Auto-cleanup on error/drop: immediately purges .staging_... folder
```

---

## 3. Invariant Document ID & Flat Folder Normalization

To ensure **total deduplication across captures** and preserve **Stylus / UserCSS matching** (`url-prefix("http://127.0.0.1:23742/read/<domain>")`), `htdr` maps web URLs deterministically into flat, filesystem-safe `docId`s.

### 1. Normalization Pipeline

```
Captured Webpage URL
        │
        ▼
1. Source Resolution: Prefer `<link rel="canonical">` href if present; fallback to `window.location.href`.
        │
        ▼
2. Protocol & Hostname: Strip `https://` / `http://`. Lowercase hostname (`ArXiv.org` ➔ `arxiv.org`).
   Non-standard ports become `host_port` (`localhost:3000` ➔ `localhost_3000`).
        │
        ▼
3. Path Sanitization: Decode percent-encoding, strip trailing slashes, strip redundant index suffixes
   (`/index.html`, `/index.php`), strip `.html`/`.htm`, and replace `/` with `_`.
        │
        ▼
4. Query Parameter Whitelisting & Sorting:
   • Retain ONLY functional identifier keys from whitelist:
     `id`, `v`, `p`, `post`, `item`, `article`, `article_id`, `paper`, `doi`, `view`.
   • Discard all tracking/marketing params (`utm_*`, `ref`, `fbclid`, `gclid`, `source`, etc.).
   • Sort retained parameters alphabetically by key and append as `_key=val` (e.g. `_id=123`).
        │
        ▼
5. Filesystem Safety & Length Cap:
   • Sanitize unsafe filesystem characters (`:`, `*`, `?`, `"`, `<`, `>`, `|`, `\`) to `_`.
   • Strip trailing dots (`.`) and spaces (` `) to prevent invalid Win32 directory names.
   • Sanitize Windows reserved DOS device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`): prefix with `_` if matched (e.g., `_nul`).
   • Collapse consecutive underscores (`__` ➔ `_`).
   • Cap at 200 characters: if length > 200, truncate to 190 chars + `_` + 6-hex SHA-256 hash.
```

### 2. Invariant Capture Examples

| Source Webpage URL | Invariant Flat `docId` (`documents/<docId>/`) | Local Reader URL (`/read/<docId>/`) |
| :--- | :--- | :--- |
| `https://arxiv.org/html/2607.13639v1?utm_source=twitter` | `arxiv.org_html_2607.13639v1` | `http://127.0.0.1:23742/read/arxiv.org_html_2607.13639v1/` |
| `https://openreview.net/forum?utm_campaign=share&id=AbCdEf` | `openreview.net_forum_id=AbCdEf` | `http://127.0.0.1:23742/read/openreview.net_forum_id=AbCdEf/` |
| `https://lilianweng.github.io/posts/2023-01-27-the-transformer-family-v2/` | `lilianweng.github.io_posts_2023-01-27-the-transformer-family-v2` | `http://127.0.0.1:23742/read/lilianweng.github.io_posts_2023-01-27-the-transformer-family-v2/` |
| `https://nature.com/articles/s41586-023-06604-9` | `nature.com_articles_s41586-023-06604-9` | `http://127.0.0.1:23742/read/nature.com_articles_s41586-023-06604-9/` |
| `https://danwang.co/` | `danwang.co_index` | `http://127.0.0.1:23742/read/danwang.co_index/` |

---

## 4. Handling Critical Edge Cases

### 1. Cross-Origin Stylesheets (`stylesheet.cssRules` CORS Limitation)

- **Problem:** Browsers restrict direct JavaScript access to `document.styleSheets[i].cssRules` for
  `<link rel="stylesheet">` loaded from another origin (throws `SecurityError`).
- **Solution:**
  - The userscript collects the `<link rel="stylesheet" href="...">` URLs from the DOM.
  - The daemon fetches the raw stylesheet text directly over HTTP (zero CORS restrictions in Deno
    backend), parses the AST using a CSS parser, and extracts all nested `@font-face`, `@import`,
    and `url(...)` declarations.
  - Alternatively, the userscript can fetch the CSS text using `GM_xmlhttpRequest` (which runs in
    extension background context with full CORS bypass).

### 2. Live Rendered DOM & In-Memory Snapshotting (`cloneNode` + `outerHTML`)

- **Problem:** Static HTML fetch misses formulas rendered by client-side MathJax/KaTeX scripts,
  client-rendered tables, or code syntax highlighting. Moreover, taking `outerHTML` directly from the
  live DOM misses dynamic form states, captures the userscript's own injected UI, and mutates the
  active browser tab if modified in-place.
- **Solution:**
  - **In-Memory Deep Clone (`cloneNode(true)`):** The Userscript creates a detached deep clone of the
    DOM (`document.documentElement.cloneNode(true)`). All DOM mutations and sanitizations occur safely
    on this in-memory clone without flickering or disturbing the active tab:
    - Injected userscript UI buttons/overlays are cleanly removed.
    - Site-specific structural clutter (publisher footers, funder badges, modal dialogs, cookie banners) is pruned from the detached clone based on configured selectors.
    - Dynamic form states (`input.value`, `textarea.value`, `checkbox.checked`, `details[open]`) are
      synchronized as explicit DOM attributes.
    - Canvas elements are converted into image snapshots.
  - **Serialization (`outerHTML`):** After in-memory preparation, the Userscript serializes the cloned
    tree via `clone.outerHTML` (prepended with `<!DOCTYPE html>`) to produce the final string payload.
  - Synthetic and rendered DOM elements (MathML, SVG formulas, KaTeX HTML nodes) are captured
    exactly as seen by the user.

### 3. Dynamic `<canvas>` & WebGL Elements

- **Problem:** Canvas elements do not contain their drawn pixels in the HTML markup.
- **Solution:**
  - The userscript traverses `document.querySelectorAll("canvas")`.
  - For each canvas, it generates a snapshot via `canvas.toDataURL("image/png")`.
  - In the DOM snapshot, the canvas is annotated with an ID (`data-htdr-canvas="n"`), and the data
    URI is submitted as part of the ingestion payload for the daemon to save into `assets/`.

### 4. Lazy-Loaded Images (`loading="lazy"` & JS Observers)

- **Problem:** Images below the fold may have placeholder `src` attributes (e.g. `data-src`,
  `data-original`) or `loading="lazy"`.
- **Solution:**
  - The userscript inspects image tags for `data-src`, `data-original`, `srcset`, and `currentSrc`.
  - Before serializing, it temporarily promotes `loading="lazy"` to `loading="eager"`, ensuring the
    true image URL is extracted.

### 5. Authenticated Papers & Paywalled Content (IEEE, ACM, Springer, Nature)

- **Problem:** Remote daemon `fetch()` cannot access papers behind institutional logins, SSO, or
  Cloudflare verification because it lacks browser session cookies.
- **Solution:**
  - `GM_xmlhttpRequest` runs with the active browser cookie jar and session credentials.
  - For session-locked assets, the Userscript downloads the binary buffer via `GM_xmlhttpRequest`
    with `responseType: "arraybuffer"` and sends it directly in the ingestion multipart stream to
    `127.0.0.1:23742/api/ingest`.

### 6. Shadow DOM & Custom Web Components

- **Problem:** Standard `innerHTML` does not serialize open or closed shadow roots.
- **Solution:**
  - The userscript traverses elements with `element.shadowRoot` recursively.
  - Open shadow roots are serialized into Declarative Shadow DOM templates
    (`<template shadowrootmode="open">...<template>`) for standard offline replay.

### 7. CSS Parsing & URL Rewriting (`@import` and `url()`)

- **Philosophy:** Regex is insufficient for CSS rewriting due to bare string `@import "style.css"`,
  comments containing URLs, and escaped parentheses in image paths.
- **Solution:**
  - The daemon uses the lightweight CSS AST parser `css-tree` (`npm:css-tree`) to accurately discover and
    rewrite all `@import`, `@font-face`, and `url(...)` declarations without string collision risks.

### 8. Third-Party JavaScript Handling (Whitelist / Default-Block Policy)

- **Philosophy:** Because the Userscript captures the live DOM **after** all client-side scripts
  (MathJax, KaTeX, syntax highlighting) have executed, original scripts are rendered obsolete.
  Allowing unmanaged third-party scripts (e.g. React/Vue hydration bundles, analytics, SPA routers)
  to re-run offline risks DOM wiping and console crashes.
- **Solution:**
  - **Default-Block via `type="text/plain"`:** All third-party author `<script>` tags are neutralized
    by default by rewriting their attribute to `type="text/plain"`, tagging them with
    `data-htdr-modified="true"`, and recording `data-htdr-original-type` (e.g. `"text/javascript"` or `""`
    if originally untyped). This prevents browser execution while keeping the original code
    100% losslessly reversible without needing a separate `data-htdr-neutralized` flag.
  - **Inline Scripts Neutralized:** Inline scripts (lacking a `src` attribute) are unconditionally
    neutralized by default (`type="text/plain"` with `data-htdr-modified="true"` and `data-htdr-original-type=""`),
    eliminating inline tracking, telemetry, and framework bootstrap logic that fails offline or clobbers the DOM.
  - **Configurable URL Regex Whitelist (`settings.json`):** Whitelist rules are defined as regex
    patterns inside `~/htdr-library/settings.json` (e.g. `"scriptWhitelist": ["arxiv\\.org/.*header.*\\.js"]`)
    rather than hardcoded in the binary. The ingestion pipeline tests these regexes against the
    original remote source URL (`data-htdr-original-src`) before local rewriting, allowing verified
    standalone UI widgets (like arXiv's collapsible header) to remain active.
  - **Native Reader UI:** `htdr-reader.js` independently generates a clean, keyboard-navigable Table
    of Contents from headings, minimizing reliance on original site navigation scripts.

### 9. Client-Side SHA-256 Hashing & Universal Content Preflight

- **Philosophy:** URLs alone are not proof of content identity—unversioned URLs (e.g.
  `blog.com/style.css`) may mutate, while identical fonts on different CDNs share the same bytes
  under different URLs. Over-relying on server HTTP cache headers is unreliable because
  academic/institutional servers often misconfigure cache headers.
- **Solution:**
  - **Two-Tier Client Fetch Strategy:**
    1. **Tier 1 (Native `window.fetch` with `force-cache`):** The userscript first attempts `window.fetch(url, { cache: "force-cache" })`. This runs directly in the page tab, reading assets instantaneously from the browser's warm HTTP cache partition without network round-trips, and seamlessly handles in-tab `blob:` URLs.
    2. **Tier 2 (Fallback to `GM_xmlhttpRequest`):** If native `fetch` throws a CORS error (e.g. cross-origin CDN font or image without CORS headers) or hits an authenticated paywall, the userscript catches the error and fetches via `GM_xmlhttpRequest({ method: "GET", url, responseType: "arraybuffer" })`. This privileged call bypasses browser CORS restrictions and transmits the user's session cookies.
  - **Native Browser Hashing (16-Hex Truncation):** Computes SHA-256 hashes via hardware-accelerated
    `crypto.subtle.digest("SHA-256")` (< 1ms per asset), formatted as lowercase hex and truncated to
    **16 hex characters** (64-bit prefix / 8 bytes). This keeps filenames compact and human-readable
    while offering collision resistance far exceeding personal library scale ($2^{64}$ search space).
  - **Content-Hash Preflight:** The Userscript sends a lightweight manifest `[{ url, hash, contentType? }]`
    to `POST /api/preflight`. The `contentType` hint is extracted from response headers or DOM element types
    (e.g., `<link rel="stylesheet">` ➔ `text/css`).
  - **Delta-Only Ingest:** The daemon checks `.shared_assets/<16-hex-hash>.*` on disk and returns
    `missingHashes`. The Userscript ONLY uploads binary buffers for missing hashes, cutting IPC
    payload from ~30 MB to < 1 MB for papers sharing existing fonts/styles.
  - **MIME & Extension Resolution:** For uploaded assets, the userscript includes the resolved MIME type (`contentType`) from the browser cache or response headers. For secondary assets fetched by the daemon (e.g. recursive CSS subresources), the daemon resolves the MIME type from the HTTP `Content-Type` header (with fallback to MIME sniffing), mapping it to standard extensions (`.css`, `.woff2`, `.png`) for `.shared_assets/<16-hex-hash>.<ext>` storage.

### 10. Ephemeral `blob:` URLs & In-Memory Asset Resolution

- **Philosophy:** Client-side JavaScript (e.g. WebGL plots, Mol* molecular viewers, client-rendered
  SVGs) frequently generates `blob:https://...` URLs via `URL.createObjectURL()`. These URLs are
  internal pointers inside the browser's memory table and vanish when the tab closes. Because they are
  scoped exclusively to the page JS context, extension background calls (`GM_xmlhttpRequest`) cannot
  reach them; they must be resolved via in-tab `window.fetch(blobUrl)`.
- **Solution:**
  - The userscript resolves `blob:` URLs directly in tab memory via `const res = await window.fetch(blobUrl); const blob = await res.blob();`.
  - Hashes the buffer (truncated to 16 hex chars) via `crypto.subtle.digest`.
  - Extracts the MIME type from `blob.type` (or `res.headers.get("content-type")`).
  - Transfers the binary data in the ingestion multipart payload under `asset_<hash>`.
  - **MIME & File Extension Resolution:**
    - Standard MIME mapping table: `image/png` ➔ `.png`, `image/jpeg` ➔ `.jpg`, `image/svg+xml` ➔ `.svg`, `image/webp` ➔ `.webp`, `image/gif` ➔ `.gif`, `application/pdf` ➔ `.pdf`, `video/mp4` ➔ `.mp4`, etc.
    - Magic bytes inspection fallback: If `blob.type` is missing or generic `application/octet-stream`, the daemon inspects the first several magic bytes of the buffer (`\x89PNG`, `\xFF\xD8\xFF`, `GIF8`, `<svg`). Defaults to `.bin` if unrecognized.
  - The daemon saves the binary to `./assets/blob_<16-hex-hash>.<ext>` and rewrites the ephemeral
    `src="blob:..."` to the permanent local relative path.

### 11. Size-Thresholded Base64 `data:` URI Handling

- **Philosophy:** Small Base64 icons (< 8 KB, e.g. KaTeX math glyphs) are harmless inline, but
  massive inlined figures (e.g. 5–20 MB Base64 figures in Jupyter/Colab/LaTeX exports) bloat
  `index.html`, slow down `ripgrep`/`fzf` library searches, and prevent CAS deduplication.
- **Solution:**
  - **Small data URIs (≤ 8 KB):** Kept inline in HTML/CSS as-is for fast DOM rendering and zero disk
    clutter.
  - **Large data URIs (> 8 KB):** Decoded to binary, SHA-256 hashed (truncated to 16 hex chars), saved to
    `./assets/img_<16-hex-hash>.<ext>`, and replaced with clean relative paths in `index.html`.

### 12. Canonical Asset Discovery: DOM Traversal & CSS AST Parsing

- **Philosophy:** Accurate asset rewriting requires knowing the exact syntactic context of each asset
  reference (e.g. `<link href="...">`, `<img src="...">`, `background: url(...)`). Browser network logs
  lack this structural context.
- **Solution:**
  - **Canonical Discovery Strategy:** Subresource discovery is strictly governed by **DOM traversal**
    (scanning elements such as `<img>`, `<link rel="stylesheet">`, `<video>`, `<source>`, `<audio>`,
    `<object>`, inline `style` attributes) combined with daemon **CSS AST parsing** (extracting `@import`,
    `@font-face { src: url(...) }`, and `url(...)`). This guarantees deterministic mapping and rewriting
    to local `./assets/` or `./shared_assets/` relative paths.
  - **Auxiliary Role for Resource Timing (`performance.getEntriesByType`):** The userscript may query
    `performance.getEntriesByType("resource")` exclusively as a supplementary lookup table to resolve
    canonical URLs of assets already present in the browser cache (`fetch(url, { cache: "force-cache" })`).
    It is never used as the primary discovery mechanism, as performance logs contain noise (telemetry
    beacons, tracking scripts, analytics, API calls) and lack DOM node association.

### 13. Asset Classification Heuristic (Unified 8 KB Rule)

- **Philosophy:** Content-Addressed Storage (CAS) is most effective when deduplicating truly reusable
  assets across documents (fonts, stylesheets, publisher logos, site icons) while keeping document-specific
  figures and plots isolated. Placing one-off paper diagrams into a global store creates orphan debris
  when documents are removed, requiring complex garbage collection.
- **The Unified Rule:**
  - **Shared Assets (`.shared_assets/<16-hex-hash>.<ext>`):**
    - **Stylesheets:** `text/css` (`.css`) — always shared.
    - **WebFonts:** `font/*`, `application/font-*`, `application/x-font-*`, `application/vnd.ms-fontobject` (`.woff2`, `.woff`, `.ttf`, `.otf`, `.eot`) — always shared.
    - **Favicons & Emblems:** `<link rel="*icon*">` — always shared.
    - **Small External Images & Logos ($\le 8\text{ KB}$):** Publisher logos (such as arXiv's 2.1 KB SVG logo), social share buttons, and UI badges — stored in `.shared_assets/` and hardlinked into `documents/<docId>/shared_assets/`.
    - **Runtime Client Bundle:** Named bundle `.shared_assets/htdr-reader.js`.
  - **Document-Specific Assets (`documents/<docId>/assets/`):**
    - **External Images & Media ($> 8\text{ KB}$):** Research figures, plots, data diagrams, photos, audio, and video.
    - **Extracted Artifacts:** Rasterized dynamic `<canvas>` snapshots and resolved ephemeral `blob:` URLs.
  - **Inline `data:` URIs:**
    - **Small ($\le 8\text{ KB}$):** Remain inline directly in `index.html` (e.g. KaTeX math glyphs, inline micro-icons).
    - **Large ($> 8\text{ KB}$):** Decoded from Base64 to binary, SHA-256 hashed, and saved to `documents/<docId>/assets/img_<16-hex-hash>.<ext>` to keep `index.html` lightweight and searchable.

### 14. Structural HTML DOM Pruning (Pre-Fetch Cleansing)

- **Philosophy:** Scientific pages frequently embed non-content clutter: cookie consent banners,
  feedback modals, newsletter dialogs, and large publisher footers containing funder logos (e.g. arXiv
  embeds ~66 KB of funder PNGs and a modal report dialog in the footer). Performing pruning **at ingestion
  time** (during the in-memory clone phase) is strictly superior to serve-time hiding:
  1. Subresources inside pruned elements are **never downloaded or written to disk**, saving substantial network bandwidth and disk space.
  2. The stored `index.html` is lean, clean, and immediately readable offline in any viewer without layout shifts or intrusive overlays.
- **Implementation & Rule Execution:**
  - **Location:** Executed by the Userscript immediately after `document.documentElement.cloneNode(true)` and before subresource discovery.
  - **Selector Rules:** Defined in `~/htdr-library/settings.json` under `pruneSelectors`, supporting both global wildcard (`"*"`) and host-specific rules:
    ```json
    {
      "pruneSelectors": {
        "*": [
          ".cookie-banner",
          "#onetrust-banner-sdk",
          ".modal-backdrop",
          ".feedback-modal"
        ],
        "arxiv.org": [
          ".ds-funder-logo",
          "footer.arxiv-footer",
          ".modal-header",
          ".modal-footer"
        ]
      }
    }
    ```
  - **Execution:** The userscript matches the current hostname, queries `clone.querySelectorAll(selectors)`, and safely invokes `el.remove()`.
  - **Asset Discovery Exclusion:** Because pruning occurs on the cloned DOM before asset discovery runs, subresources (images, icons, links) that existed solely within pruned elements are omitted from the asset manifest and are neither requested nor cached.

---

## 5. API Specification for Resource Ingestion

### A. Preflight Check: `POST /api/preflight`

Compares client-computed SHA-256 hashes against the daemon's local CAS store to skip uploading
existing shared assets.

```typescript
// Request Body
interface PreflightRequest {
  manifest: Array<{
    url: string
    hash: string // 16-hex-character SHA-256 prefix computed in browser
    contentType?: string // Optional MIME type hint (e.g. "text/css", "font/woff2")
  }>
}

// Response Body
interface PreflightResponse {
  missingHashes: string[] // 16-hex hashes not yet present in .shared_assets/
}
```

### B. Ingest Payload: `POST /api/ingest`

Submits the rendered DOM, extracted metadata, and binary blobs for missing or session-locked assets.

#### Transport Format & Size Limits

- **Primary Format:** `multipart/form-data` (streaming). Raw binary assets are attached as discrete parts rather than Base64 strings to eliminate memory bloat and the 33% encoding overhead.
- **Fallback Format:** `application/json` (with `dataBase64`) is supported for programmatic uploads / unit tests where the total payload is `< 10 MB`.
- **Payload Limits (configurable via `settings.json`):**
  - `maxIngestPayloadMB` (default `128`): Total request body limit is **128 MB**. Exceeding returns HTTP `413 Payload Too Large`.
  - `maxAssetSizeMB` (default `32`): Individual asset limit is **32 MB**. Assets exceeding this are skipped with a logged warning.
  - `maxDomSnapshotMB` (default `20`): Maximum DOM outerHTML string size is **20 MB**.
- **Timeouts:**
  - Client / Daemon Ingestion Request Timeout: **60 seconds**.
  - Daemon Background Remote Asset Fetch: **15 seconds** per request (with up to 2 retries).

#### Request Structure (`multipart/form-data`)

1. **Part `metadata` (`application/json`):**
   ```typescript
   interface IngestMetadataPart {
     url: string // Original source URL (e.g. https://arxiv.org/html/2607.13639v1)
     html: string // Live DOM snapshot (document.documentElement.outerHTML, max 20 MB)
     metadata: {
       title?: string
       authors?: string[]
       date?: string
       doi?: string
       arxivId?: string
       abstract?: string
     }
     assetManifest: Array<{
       url: string
       hash: string // 16-hex-character SHA-256 prefix
       contentType?: string // MIME type hint from client (response headers or DOM)
       name?: string // Optional friendly asset name
     }>
   }
   ```
2. **Parts `asset_<16-hex-hash>` (`binary`):**
   - Each missing binary blob (session-locked assets, dynamic `<canvas>` snapshots, ephemeral `blob:` URLs) is attached as a raw binary file part named `asset_<hash>` with its resolved `Content-Type`.
   - The daemon streams these directly into the staging sandbox (`.staging_<docId>_<timestamp>/assets/`) without loading the entire multipart payload into V8 memory.

#### Fallback Request Structure (`application/json`)

```typescript
interface IngestPayloadJSON {
  url: string
  html: string
  metadata: {
    title?: string
    authors?: string[]
    date?: string
    doi?: string
    arxivId?: string
    abstract?: string
  }
  assetManifest: Array<{
    url: string
    hash: string
    contentType?: string
    name?: string
  }>
  newAssetBlobs?: Array<{
    hash: string
    contentType: string
    dataBase64: string
  }>
}
```

#### Response Body

```typescript
interface IngestResponse {
  success: boolean
  docId: string // Invariant document ID (e.g. "arxiv.org_html_2607.13639v1")
  readerUrl: string // Direct local URL: "http://127.0.0.1:23742/read/arxiv.org_html_2607.13639v1/"
}
```

#### Concurrency & Idempotency Controls

- **In-Flight Lock Map (`inFlightIngestions`):**
  - An in-memory `Map<string, Promise<IngestResponse>>` deduplicates concurrent requests for the same `docId` (e.g., rapid double-clicks on "Save to htdr").
  - Subsequent requests for an active `docId` await the existing in-flight promise and return the exact same response without spawning a second staging directory or duplicate disk writes.
- **Re-Ingestion & Annotation Safety:**
  - If `documents/<docId>` already exists on disk from a prior save:
    1. The daemon reads `documents/<docId>/htdr-data.js` and preserves any existing user `annotations: [...]` into the new document's `htdr-data.js`.
    2. The daemon performs an atomic directory swap (renames existing directory to `.trash_<docId>_<timestamp>`, renames staging directory to `documents/<docId>`, then cleans up the temporary trash directory).

---

## 6. Summary & Implementation Checklist

| Component                               | Source Location / Output                                                   | Responsibility                                                                                             | Tech / API                                                  |
| :-------------------------------------- | :------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| **Userscript Connector**               | `src/connector/` $\rightarrow$ `dist/htdr-connector.user.js`               | DOM snapshotting, canvas rasterization, metadata extraction, preflight check, session blob capture         | Tampermonkey / Violentmonkey (`GM_xmlhttpRequest`)          |
| **Daemon Ingestion & Preflight APIs**   | `src/daemon/routes/ingest.ts`, `preflight.ts`                              | Fast 16-hex hash lookup, receives DOM + blobs, runs atomic staging swap                                    | Deno HTTP Server (`assets.json` CAS Map)                    |
| **Daemon Fallback Fetcher**            | `src/daemon/ingest/`                                                       | Async fetcher for secondary CSS subresources (`@import`, deep fonts) or client-failed fetches             | Deno `fetch()` with connection pooling & timeouts           |
| **CSS Parser & Rewriter**               | `src/daemon/ingest/css.ts`                                                 | AST traversal of CSS files to rewrite `@import`, `@font-face`, and `url(...)`                              | `css-tree` (`npm:css-tree`) in Deno                         |
| **CAS Store & Hardlinker**              | `src/daemon/storage/`                                                      | 16-hex SHA-256 CAS deduplication + named static `htdr-reader.js` in `.shared_assets/` & doc hardlinks        | Deno `crypto.subtle.digest` & `Deno.link` / `Deno.copyFile` |
| **Shared Data Contracts**               | `src/shared/types.ts`                                                      | Shared DTO interfaces (`PreflightRequest`, `IngestMetadataPart`, `IngestResponse`, `W3CAnnotation`)        | TypeScript Contracts                                        |
