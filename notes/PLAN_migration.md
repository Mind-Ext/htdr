# `htdr` Runtime Migration Plan (Deno → Node.js)

Deno is entering maintenance mode (Cloudflare acquisition, announced 2026-10-09): monthly bug/security
releases for **one year**, then official development ends. `htdr` is a long-lived local daemon that
fetches and parses untrusted web content, so it should move to a foundation-governed, actively
maintained runtime while the codebase is still small (~7.2k lines incl. tests, 71 tests) and the
Deno-specific desktop layer (Step 8) is unbuilt.

**Decision: target Node.js (≥ 24 LTS; 26 also supported).** Bun and Deno are no longer targets.

---

## 1. Goals & Non-Goals

**Goals**
* Behavior-neutral port: the same 71 tests pass, same HTTP API, same on-disk archive format.
* Plain Node + npm ecosystem. No runtime adapters, no `Bun.*`, no `Deno.*`.
* Replace everything Deno bundled besides the runtime: typecheck, fmt, lint, test runner, task runner,
  lockfile.
* **v1 Scope:** Run the daemon and utilities directly from the CLI (`htdr serve`, `htdr prune`, `htdr init`).
* Clean decoupling so a native system tray shell (Tauri v2) can be layered on in **v2** without daemon rewrites.

**Non-goals**
* No Node SEA (Single Executable Application): redundant build complexity; v1 ships an esbuild bundle `dist/daemon.mjs` executed by Node.
* No Desktop Tray in v1: System tray and Tauri shell supervisor are deferred to **v2** (Phase 4 / post-MVP).
* No feature work, refactors, or API changes mixed into the port.
* No Cloudflare Workers/workerd target (`htdr` is local-first: hardlinks, `file:///` viewing).
* No Electron.

---

## 2. Target Stack

| Concern | Deno (today) | Target |
| :--- | :--- | :--- |
| Runtime | Deno 2.x | **Node ≥ 24** (`engines`), native TS type stripping for dev |
| Package manager | `deno.json` imports, `deno.lock` | **pnpm** (`package.json`, `pnpm-lock.yaml`) |
| HTTP framework | `jsr:@hono/hono` | `hono` + **`@hono/node-server`** (`serve`) + custom in-repo static handler |
| Typecheck | `deno check` | `tsc --noEmit` (`typescript`, `@types/node`) |
| Format | `deno fmt` | **Prettier** (`semi: false`, `singleQuote: false`, `printWidth: 100`, `tabWidth: 2`) |
| Lint | `deno lint` (recommended) | **ESLint** flat config + `typescript-eslint` (`recommendedTypeChecked`) + `eslint-config-prettier` |
| Tests | `Deno.test` + `@std/assert` | **Vitest** (`expect`) |
| CLI parsing | `@std/cli/parse-args` | `node:util` `parseArgs` (`allowPositionals: true`) |
| Paths / FS | `@std/path`, `@std/fs`, `Deno.*` | `node:path`, `node:fs/promises`, `node:fs`, `node:url`, `node:os` |
| Bundler | `npm:esbuild` | `esbuild` (unchanged) |
| Distribution (v1) | `deno compile` | **CLI daemon**: `esbuild` bundle (`dist/daemon.mjs` ~2 MB with shebang & CJS `createRequire` banner) executed via Node and `package.json` `"bin": { "htdr": "./dist/daemon.mjs" }` (§6). System tray & Tauri shell deferred to v2. |

Runtime npm deps: `hono`, `@hono/node-server`, `css-tree`, `parse5`, `preact`, `@preact/signals`,
`@recogito/text-annotator`.

Dev deps: `typescript`, `@types/node`, `@types/css-tree`, `vitest`, `happy-dom`, `esbuild`, `eslint`,
`typescript-eslint`, `eslint-config-prettier`, `prettier`. (`happy-dom` and `esbuild` are test/build-time only).

Why type-aware ESLint: the daemon is async-filesystem-heavy, so `no-floating-promises` and
`no-misused-promises` catch real bugs (e.g. un-awaited `cleanupStagingDirectories`-style calls).

---

## 3. Pre-Flight

1. **Finish and commit the open Step 4 fixes** from `REVIEW.md` on Deno first. Do not mix bug fixes with
   the port. (done)
2. Tag the last Deno commit (`deno-final`) as the rollback point.
3. Record baseline: `deno task test` → 71 pass; keep a copy of `dist/` outputs
   (`htdr-connector.user.js`, `htdr-reader.js`) to diff against post-port builds.
4. Work on a branch `migrate/node`; land as a small series of commits (§4), each green.

---

## 4. Phases

### Phase 0: De-risking Spike (≈ half a day, throw-away branch)

| Question | Pass criterion |
| :--- | :--- |
| `fs.link` hardlink + `copyFile` EXDEV fallback behave as in the CAS tests on Linux / macOS / Windows | CAS tests pass on all three |
| `serveStatic` with the current absolute-path roots | Works via `path.relative(process.cwd(), root)`; check Windows cross-drive edge case, else write the small in-repo handler |
| Vitest runs `.ts` tests with `happy-dom` unmodified | `dom_test.ts` passes |
| esbuild-bundled daemon (`dist/daemon.mjs`) runs without `node_modules` | `node dist/daemon.mjs --version` and one ingest round trip work |

### Phase 1: Tooling Scaffold (no source edits yet)

* `package.json`: `"type": "module"`, `"engines": { "node": ">=24" }`, scripts: `dev`
  (`node --watch src/daemon/main.ts`), `start`, `test` (`vitest run`), `check` (`tsc --noEmit`),
  `lint`, `fmt`, `fmt:check`, `build:connector`, `build:reader`, `build`.
* `pnpm.onlyBuiltDependencies: ["esbuild"]` (pnpm blocks postinstall scripts by default).
* `tsconfig.json`: `strict`, `noEmit`, `module: esnext`, `moduleResolution: bundler`,
  `allowImportingTsExtensions`, `verbatimModuleSyntax`, **`erasableSyntaxOnly`** (guarantees Node's type
  stripping works), `jsx: react-jsx` + `jsxImportSource: preact`, `lib: [ES2023, DOM, DOM.Iterable]`,
  `types: ["node"]`.
* `vitest.config.ts`: `include: ["tests/**/*_test.ts"]` (keep existing file names).
* `eslint.config.js` (flat), `.prettierrc`, `.prettierignore` / ESLint ignores for `dist/`,
  `src/reader/htdr-annotator.js` (as today).
* Run Prettier once as its own commit (`style: format with prettier`) so later diffs stay reviewable.
* **Commit:** `build: add node/pnpm toolchain alongside deno`. Both toolchains work at this point.

### Phase 2: Source Port (mechanical, one commit)

See §5. Order within the commit:
1. Add `src/daemon/fs_util.ts` (`isNotFound`, `isAddrInUse`, `ensureDir` helpers).
2. Add `resolveDistDir()` in `src/daemon/config.ts` so `dist/` is resolved cleanly whether running from `src/daemon/` (source/dev/tests) or `dist/daemon.mjs` (bundled).
3. Replace `Deno.*` / `@std/*` file by file: `config`, `storage`, `settings`, `metadata`, `cas`,
   `ingest*`, `normalize`, `server`, `main`, `scripts/build_connector.ts`. Watch all `stat.isFile` / `stat.isDirectory` / `entry.isFile` / `entry.isDirectory` property accesses and convert them to `.isFile()` / `.isDirectory()` method calls.
4. Replace `@hono/hono/deno` `serveStatic` with an in-repo `serveStaticRoot(rootDir, prefixToStrip)` middleware (avoiding `@hono/node-server/serve-static` CWD and Windows cross-drive fragility); swap `Deno.serve` for `serve` from `@hono/node-server`.
5. `pnpm check` and `pnpm lint` clean on the source tree.

### Phase 3: Test Port (mechanical codemod, one commit)

* `Deno.test("name", fn)` → `test("name", fn)` from `vitest` (all 73 use the simple form; no
  `t.step`).
* `assertEquals(a, b)` → `expect(a).toStrictEqual(b)` (293 sites; `toStrictEqual` is closest to
  `@std/assert`'s equality, which also checks types/prototypes; `toEqual` ignores `undefined`
  properties).
* `assertStringIncludes(s, t)` → `expect(s).toContain(t)` (98 sites).
* Replace `Deno.makeTempDir`, `Deno.remove`, etc. in tests with `node:fs/promises` equivalents.
* **Acceptance:** 71 tests pass on Node, on Linux first.

### Phase 4: Build & CI

* Port `scripts/build_connector.ts` (`fromFileUrl` → `fileURLToPath`, `ensureDir` → `mkdir`
  recursive); add `scripts/build_reader.ts` and `scripts/build_daemon.ts` (bundling `src/daemon/main.ts` to `dist/daemon.mjs` with `#!/usr/bin/env node` shebang and `createRequire(import.meta.url)` banner so CJS sub-dependencies like `css-tree` work in ESM).
* **Byte-diff `dist/` outputs** against the Phase 0 baseline. They should be identical or differ only
  by esbuild version.
* CI: GitHub Actions matrix (ubuntu / macOS / windows): `pnpm install --frozen-lockfile && pnpm
  fmt:check && pnpm lint && pnpm check && pnpm test`. Keeps the cross-platform testing strategy from
  [PLAN_desktop.md](PLAN_desktop.md) §5.

### Phase 5: Cutover & Cleanup

* Delete `deno.json`, `deno.lock` (use `trash-put`), remove Deno from CI.
* Update docs (§7), including the `AGENTS.md` pre-commit rule (ask first).
* Update `PROGRESS.md` (§7). Merge, tag `v0.1.0-node`.

---

## 5. API Mapping Reference

### 5.1 Deno → Node (usage counts from the current tree)

| Deno API (count) | Replacement |
| :--- | :--- |
| `Deno.test` (73) | `test` from `vitest` |
| `Deno.remove` (30) | `fs.rm(p, { recursive, force })` (match each call's `recursive` flag) |
| `Deno.makeTempDir` (24) | `fs.mkdtemp(join(os.tmpdir(), "htdr-"))` |
| `Deno.readTextFile` / `writeTextFile` / `readFile` / `writeFile` (41) | `fs.readFile(p, "utf8")` / `fs.writeFile` |
| `Deno.stat` / `statSync` (18) | `fs.stat` / `fs.statSync`: **note `stat.isFile()` and `stat.isDirectory()` are methods, not boolean properties!** |
| `Deno.mkdir` (5) | `fs.mkdir` (note: `recursive` semantics differ slightly; Deno errors on existing dir without it) |
| `Deno.rename` (4), `Deno.copyFile` (1), `Deno.link` (1) | `fs.rename`, `fs.copyFile`, `fs.link` |
| `Deno.readDir` / `readDirSync` (7) | `fs.readdir(p, { withFileTypes: true })`: entry shape is `Dirent` (`isFile()` / `isDirectory()` methods) rather than `{ isFile, name }` |
| `Deno.env.get/set/delete` (7) | `process.env.X` |
| `Deno.args` | `process.argv.slice(2)` |
| `Deno.exit` (6) | `process.exit` |
| `Deno.errors.NotFound` (3) | `isNotFound(e)` → `e.code === "ENOENT"` |
| `Deno.errors.AddrInUse` (1) | `isAddrInUse(e)` → `e.code === "EADDRINUSE"` |
| `Deno.serve` (1), `Deno.listen` (1) | see §5.2 |
| `Deno.watchFs` (planned in PLAN_settings) | `fs.watch` on the **parent directory** (editors replace files atomically); debounce |
| `@std/path` (16 imports) | `node:path`; `fromFileUrl` → `fileURLToPath` (`node:url`) |
| `@std/fs` (4) | `ensureDir` → `mkdir(dir, { recursive: true })`; audit any other helper used |
| `@std/cli` `parseArgs` (1) | `node:util` `parseArgs` (`allowPositionals: true`, `strict: false`, explicit `type: "string" \| "boolean"`) |
| `import.meta.main` | Supported on Node ≥ 24.2 |

### 5.2 Server startup (`src/daemon/server.ts`)

* `findAvailablePort` currently probes with a **synchronous** `Deno.listen` then closes it (inherently
  racy). Replace with **bind-and-retry** on `node:net` or the real server: `serve({ fetch, port, hostname })` returns
  an `http.Server`; on `EADDRINUSE` from its `error` event, increment and retry up to `maxAttempts`.
  `startServer` becomes `async`; update `main.ts` and `server_test.ts` accordingly.
* Keep binding to `127.0.0.1` only (unchanged security posture).

### 5.3 Static files (`serveStaticRoot` & `resolveDistDir`)

* Instead of `@hono/node-server/serve-static` (which requires `root` relative to `process.cwd()` and breaks when `archiveDir` is in `os.tmpdir()`, outside CWD, or on another Windows drive), write a ~25-line in-repo `serveStaticRoot(getRootDir)` handler in `src/daemon/server.ts` that resolves the requested subpath against `rootDir`, verifies containment (`resolvedPath.startsWith(rootDir + path.sep)`), reads the file with `fs.readFile`, wraps in `new Uint8Array(bytes)` for `Response`, and sets `Content-Type` via `getContentType`.
* Assets stay **on disk next to the app** (in `dist/`). `resolveDistDir()` in `src/daemon/config.ts` checks if `import.meta.url` is already inside `dist/` (bundled `dist/daemon.mjs`) or in `src/daemon/` (source layout `../../dist`), so the exact same code works from a checkout, Vitest, and an installed bundle.

---

## 6. Desktop & CLI Architecture (v1 CLI Daemon & v2 Tauri Tray Shell)

The Deno-specific design in [PLAN_desktop.md](PLAN_desktop.md) (`deno desktop`, `Deno.Tray`,
`Deno.autoUpdate`) is replaced by a two-stage strategy:

### 6.1 v1 Architecture: CLI Daemon (Immediate Scope)

* **Pure Headless Daemon:** The Node daemon is a standard 127.0.0.1 HTTP server started via:
  ```bash
  node dist/daemon.mjs serve
  ```
  (or in development: `node --watch src/daemon/main.ts`).
* **CLI Utility Commands:** The same bundle handles CLI operations synchronously and exits:
  ```bash
  node dist/daemon.mjs init
  node dist/daemon.mjs prune
  node dist/daemon.mjs inject <path> [docId]
  ```
* **No Node SEA:** Node SEA is dropped. An esbuild bundle (`dist/daemon.mjs` ~2 MB) inlines all JS dependencies without needing `node_modules` at runtime. A lightweight `htdr` shell script (Linux/macOS) or `.cmd` wrapper (Windows) invokes `node dist/daemon.mjs "$@"`.
* **Autostart & Backgrounding:**
  - Linux: standard `systemd --user` unit (`htdr.service`).
  - macOS: standard `~/Library/LaunchAgents/org.htdr.daemon.plist`.
  - Windows: Windows Startup folder shortcut or Task Scheduler entry.
* **Control & Monitoring:** Reading, settings, and library management stay 100% in the web browser (`/init`, `/status`, `/read/:docId/`).

### 6.2 v2 Architecture: Native Tray Supervisor with Tauri (Phase 4 / Post-MVP)

* **Why Tauri for v2:** For Windows and macOS users expecting a menu bar / system tray icon with 1-click controls, launch-at-login settings, and silent auto-updates.
* **Tauri as Supervisor:** A minimal windowless Tauri v2 shell spawns `node dist/daemon.mjs serve` as a sidecar process, watches `/api/health`, and controls it from the tray menu (Start / Stop / Open in Browser / Launch on Startup / Check for Updates / Quit).
* **Zero Daemon Changes Required:** Because the daemon in v1 is designed as a clean, headless HTTP service, attaching the Tauri tray in v2 requires zero modifications to the Node daemon code.
* **Packaging:** Tauri bundles the Node runtime and `dist/` directory into native installers (`.msi`/NSIS for Windows, `.dmg`/`.app` for macOS, `.deb`/`.rpm`/AppImage for Linux).
* **Auto-updater:** Tauri's updater uses free Ed25519 signatures (minisign), delivering background updates without OS certificate requirements.

---

## 7. Documentation & Plan Updates (done in Phase 5)

| File | Change |
| :--- | :--- |
| `AGENTS.md` | Pre-commit rule becomes `pnpm fmt:check && pnpm lint && pnpm check && pnpm test` (user-owned file; **ask before editing**) |
| `PROGRESS.md` | Insert "Step 4.5 Runtime migration (Deno → Node)"; reword Step 8 to "Desktop packaging & native tray shell (v2: Tauri supervisor + Node daemon sidecar)"; reword Step 9 to "OS installer & packaging (Tauri bundles: MSI/NSIS for Windows, DMG/.app for macOS, Deb/AppImage for Linux)" |
| `notes/PLAN_desktop.md` | Rewrite per §6 (v1 CLI daemon, v2 Tauri shell) |
| `notes/PLAN_ingestion.md` | "Deno `fetch()`/HTTP server/`Deno.link`" table rows → Node wording; "zero CORS restrictions in Deno" stays true for any server runtime |
| `notes/PLAN_frontend.md` | `deno.json` imports → `package.json`; **drop the "on-demand startup bundler" (esbuild at daemon start)**: prebuild `dist/htdr-reader.js` and ship it, since esbuild is a dev-only dependency |
| `notes/PLAN_settings.md` | `Deno.watchFs` → `fs.watch` (dir-level, debounced) |
| `README.md` | Install/dev instructions (pnpm, Node ≥ 24) |

---

## 8. Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| Lost Deno permission sandbox (`--allow-*`) | Daemon that fetches untrusted URLs has full user FS access | Keep path-traversal tests; consider Node `--permission` flag; never bind beyond 127.0.0.1 |
| Subtle semantic diffs (`mkdir` recursive, `readdir` shape, `rm` flags, deep-equality strictness) | Silent test or behavior drift | Port per-call, not by regex alone; use `toStrictEqual`; review failures, don't loosen |
| `hono` npm vs JSR version skew | Router behavior change | Pin to the version resolved in `deno.lock`; bump separately |
| Port bleeds into feature work | Big, unreviewable diff | Behavior-neutral rule; one concern per commit (§4) |
| Dev-tool gap (typecheck/fmt/lint were free) | Slower inner loop | `pnpm check`, `pnpm lint`, `pnpm fmt:check` in the pre-commit rule and CI from day one |

---

## 9. Acceptance Criteria (Definition of Done)

1. `pnpm fmt:check && pnpm lint && pnpm check && pnpm test` pass on Linux, macOS, Windows (CI).
2. All 71 tests pass on Node.
3. `rg "Deno\\."`, `rg "@std/"` and `rg "jsr:"` over `src/ tests/ scripts/` return nothing.
4. `pnpm build` creates self-contained `dist/daemon.mjs`, `dist/htdr-reader.js`, and `dist/htdr-connector.user.js`.
5. The bundled app runs via Node from an install directory with **no repo checkout or `node_modules` present**: serves the API and reader bundle, executes CLI commands (`htdr --version`, `htdr inject`), and completes an end-to-end ingest.
6. `dist/` outputs match the pre-migration baseline (modulo esbuild version).
7. Docs and `PROGRESS.md` updated; Deno config files removed.

---

## 10. Resolved Decisions

1. **v1 Distribution format:** `dist/daemon.mjs` includes a `#!/usr/bin/env node` shebang and `package.json` defines `"bin": { "htdr": "./dist/daemon.mjs" }` for local/global pnpm/npm linking, alongside standalone `dist/` release tarballs with thin `htdr` / `htdr.cmd` wrapper scripts.
2. **Timing:** Port immediately after Step 4 fixes, before Phase 2 reader and Phase 3 CLI maintenance work.
