# Project Progress

### Phase 1: Core Ingestion & Storage Engine
1. [v] Annotation prototype
2. [v] Daemon Ingestion API & CAS deduplication (`POST /api/ingest`, staging directory, content-addressed fonts/CSS, hardlinks)
3. [v] Asset URL rewriting & offline normalization (DOM rewriting, CSS URL rewrite, synthetic attributes `data-htdr-*`)
4. [v] Browser Connector (`htdr-connector.user.js`: DOM cloning, cross-origin CSS extraction, 1-click capture & redirect)
5. [ ] Runtime migration (`Deno` -> `Node.js` >= 24, `pnpm`, `Vitest`, `ESLint`, `Prettier`, `esbuild` CLI daemon bundle)

### Phase 2: Modular Reader Workspace
6. [ ] In-paper reader engine (`htdr-reader.js`: selection toolbar, minimap side-strip, sidebar drawer, cross-tab sync)

### Phase 3: Setup & Library Maintenance
7. [ ] Onboarding & setup flow (`htdr init` CLI command and `/init` web page with 1-click userscript install)
8. [ ] CAS storage maintenance (`htdr prune` to purge unreferenced asset blobs)

### Phase 4: Desktop Packaging & Ecosystem (v2)
9. [ ] Desktop packaging & native tray shell (v2: Tauri supervisor + Node daemon sidecar)
10. [ ] OS installer & packaging (Tauri bundles: MSI/NSIS for Windows, DMG/.app for macOS, Deb/AppImage for Linux)
11. [ ] Zotero integration (connector link workflow & metadata sync)

---

### Extra:
1. [ ] Scan, re-link, and verify assets on daemon start (self-healing library integrity)

### Future:
2. [ ] Import (ingest) existing offline HTML dumps / from URL