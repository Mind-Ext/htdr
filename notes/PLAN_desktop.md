# `htdr` CLI Daemon & Desktop Architecture (v1 Node CLI & v2 Tauri Tray Shell)

This document outlines the two-stage runtime, CLI lifecycle, OS service integration, and v2 native system tray packaging for `htdr` on Node.js (≥ 24 LTS).

---

## 1. Two-Stage Distribution Strategy

Following the migration from Deno to Node.js ([`PLAN_migration.md`](./PLAN_migration.md)), desktop and CLI execution is split into two cleanly decoupled stages:

1. **v1 (Immediate Scope — Headless CLI Daemon):** A single `esbuild` ESM bundle (`dist/daemon.mjs` ~2 MB) executed by Node.js. It runs as a local HTTP server (`htdr serve`) or synchronous CLI utility (`htdr init`, `htdr prune`, `htdr inject`).
2. **v2 (Phase 4 / Post-MVP — Native Tray Supervisor):** A minimal windowless Tauri v2 shell that spawns the v1 Node daemon as a sidecar process, watches `/api/health`, and provides a native system tray / menu bar icon, launch-on-startup toggle, and Ed25519-signed auto-updates.

Reading, annotation, and library settings remain 100% inside the user's primary web browser (`http://127.0.0.1:23742/read/:docId/`).

---

## 2. v1 Architecture: Node CLI & Headless Daemon

### 1. Unified ESM Bundle (`dist/daemon.mjs`)
* Built with `esbuild` (`--bundle --platform=node --format=esm --outfile=dist/daemon.mjs`) with a `#!/usr/bin/env node` shebang and `createRequire(import.meta.url)` shim.
* Inlines all runtime JS dependencies (`hono`, `@hono/node-server`, `parse5`, `css-tree`) so the bundle runs with **zero `node_modules` at runtime**.
* Exposed as `"bin": { "htdr": "./dist/daemon.mjs" }` in `package.json` and wrapped by thin `htdr` (POSIX sh) / `htdr.cmd` (Windows) scripts in release archives.

### 2. Dual Operational Modes (`src/daemon/main.ts`)
* **Daemon Server Mode (`htdr` or `htdr serve`):**
  * Binds strictly to `127.0.0.1:23742` (with automatic bind-and-retry port fallback).
  * Scavenges orphaned `.staging_*` and `.trash_*` directories on startup.
* **CLI Utility Mode (`htdr init`, `htdr prune`, `htdr inject <path> [docId]`):**
  * Executes synchronously and exits (`process.exit(0)`) with zero background overhead.

### 3. Background Autostart (v1 User-Level Services)
* **Linux:** Standard `systemd --user` unit (`~/.config/systemd/user/htdr.service`).
* **macOS:** Standard LaunchAgent plist (`~/Library/LaunchAgents/org.htdr.daemon.plist`).
* **Windows:** Windows Startup folder shortcut or Task Scheduler entry.

---

## 3. v2 Architecture: Native Tray Supervisor (Tauri v2)

For macOS and Windows users expecting a 1-click app bundle with a system tray / menu bar icon:

* **Windowless Supervisor:** Tauri v2 runs without a WebView window (`LSUIElement=true` on macOS so it lives in the menu bar without cluttering the Dock).
* **Sidecar Lifecycle:** Spawns `node dist/daemon.mjs serve` as a managed child process, polls `/api/health`, and cleanly terminates it on Quit.
* **Tray Menu Controls:**
  * `Open Library in Browser` (`http://127.0.0.1:23742/`)
  * `Open Archive Folder` (`~/htdr-library`)
  * `Launch on Startup` (via `tauri-plugin-autostart`)
  * `Check for Updates...` (via `tauri-plugin-updater` using free Ed25519 minisign signatures)
  * `Quit`
* **Zero Daemon Changes:** Because the v1 daemon is a clean HTTP service on `127.0.0.1`, attaching the Tauri supervisor in v2 requires zero modifications to `src/daemon/`.

---

## 4. Packaging & Distribution Matrix

| Stage | Platform | Format | Integration & Behavior |
| :--- | :--- | :--- | :--- |
| **v1 (CLI)** | All (Linux / macOS / Windows) | `pnpm` / `npm` global link or `dist/` tarball | Runs on system Node ≥ 24 (`htdr serve`, `htdr prune`, `htdr init`). |
| **v2 (Desktop)** | **macOS** | `htdr.dmg` / `htdr.app` | Menu bar app (`LSUIElement=true`) bundling Node sidecar + `dist/`. |
| **v2 (Desktop)** | **Windows** | `htdr-setup.exe` / `.msi` | NSIS / WiX installer bundling Node sidecar + `dist/`, Start Menu & tray icon. |
| **v2 (Desktop)** | **Linux** | `.deb` / `.rpm` / `AppImage` | Native package or user-space tarball in `~/.local/share/htdr/`. |

---

## 5. Cross-Platform Testing Strategy

* **CI Matrix:** GitHub Actions running `pnpm fmt:check && pnpm lint && pnpm check && pnpm test` across `ubuntu-latest`, `windows-latest`, and `macos-latest` on Node 24+.
* **Interactive macOS Debugging:** Use `mxschmitt/action-tmate` in GitHub Actions for live SSH access to real Mac environments when needed.
* **Local Verification:** Pure path, CAS hardlink/copy fallback, and URL sanitization tests run platform-agnostically on Linux; VM testing (Quickemu / VMware) for full OS fidelity.
