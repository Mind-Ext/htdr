# Project Progress

### Phase 1: Core Ingestion & Storage Engine
1. [v] Annotation prototype
2. [v] Daemon Ingestion API & CAS deduplication (`POST /api/ingest`, staging directory, content-addressed fonts/CSS, hardlinks)
3. [v] Asset URL rewriting & offline normalization (DOM rewriting, CSS URL rewrite, synthetic attributes `data-htdr-*`)
4. [v] Browser Connector (`htdr-connector.user.js`: DOM cloning, cross-origin CSS extraction, 1-click capture & redirect)

### Phase 2: Modular Reader Workspace
5. [ ] In-paper reader engine (`htdr-reader.js`: selection toolbar, minimap side-strip, sidebar drawer, cross-tab sync)

### Phase 3: Setup & Library Maintenance
6. [ ] Onboarding & setup flow (`htdr init` CLI command and `/init` web page with 1-click userscript install)
7. [ ] CAS storage maintenance (`htdr prune` to purge unreferenced asset blobs)

### Phase 4: Desktop Packaging & Ecosystem
8. [ ] Desktop runtime & Tray Daemon (`deno desktop`, `Deno.Tray` with headless fallback, `Deno.autoUpdate`)
9. [ ] OS installer integration (unified `install.sh` for Linux/macOS, native `.msi` for Windows)
10. [ ] Zotero integration (connector link workflow & metadata sync)

---

### Extra:
1. [ ] Scan, re-link, and verify assets on daemon start (self-healing library integrity)

### Future:
2. [ ] Import (ingest) existing offline HTML dumps / from URL