# `htdr` Desktop Architecture & Distribution (`deno desktop`)

This document outlines the desktop runtime, system tray lifecycle, native launcher integration, distribution formats, and auto-update mechanism using `deno desktop` (Deno 2.9+).

---

## 1. Dual-Mode Desktop Lifecycle

A single compiled binary serves two operational roles:
* **CLI Utility Mode:** When invoked with arguments (`htdr prune`, `htdr init`), executes the command synchronously and exits immediately (`Deno.exit(0)`) with zero GUI overhead.
* **Background Tray Daemon:** Default when launched without arguments. Binds `127.0.0.1:23742` and places an icon in the OS system tray (`Deno.Tray`). Falls back to headless server mode if no display server is detected.

Reading and UI remain 100% inside the user's primary web browser (`http://127.0.0.1:23742/read/:docId/`).

---

## 2. Packaging & Distribution Matrix

`deno desktop` cross-compiles from any host into native distribution packages:

| Platform | Format | Integration & Behavior |
| :--- | :--- | :--- |
| **macOS** | `htdr.app` | Standard bundle. Set `LSUIElement=true` in `Info.plist` so it lives in the menu bar without cluttering the Dock. (`.dmg` built via macOS CI). |
| **Windows** | `htdr.msi` | Built in pure Rust on any host. Installs to `%ProgramFiles%`, registers Start Menu shortcut and uninstaller. |
| **Linux** | App Directory | Standalone folder (`htdr` + `libdenort.so`). Ideal for lightweight user-space installation. |

---

## 3. Installation & OS Launcher Integration (User-Level, No Sudo)

### 1. Unified POSIX Installation Script (`install.sh`)
A single `curl -fsSL https://releases.htdr.org/install.sh | bash` script handles Linux and macOS without root:
* **macOS:** Extracts `htdr.app` directly into `~/Applications/`, runs `xattr -d com.apple.quarantine` to prevent Gatekeeper warnings, and symlinks `htdr` into `~/.local/bin/` for terminal access.
* **Linux (Immutable-Friendly):** Extracts into `~/.local/share/htdr/`, symlinks `~/.local/bin/htdr`, and writes `~/.local/share/applications/htdr.desktop`. Avoids persistent FUSE mounts, multi-mount CLI collisions (`htdr prune`), root privileges, and ostree layering reboots.

### 2. Windows: Native `.msi` is Sufficient
A separate PowerShell script is unnecessary on Windows because `.msi` covers both worlds:
* **GUI Users:** Standard double-click install wizard; automatically creates Start Menu shortcuts and uninstaller.
* **CLI / Automation:** Supports silent command-line installation (`msiexec /i htdr.msi /quiet`) directly from the downloaded release, avoiding PowerShell execution policy hurdles.

---

## 4. Binary-Diff Auto-Update (`Deno.autoUpdate`)

Background updates use Deno's native differential updater:
* **Differential Patches (`bsdiff`):** Downloads compact patch files (hundreds of KB) instead of full binaries. Verified against SHA-256 hashes and optional Ed25519 manifest signatures.
* **In-Place Staging:** Staged alongside the running dylib/so without interrupting active reader sessions. Swapped atomically on app restart.
* **Self-Healing Rollback:** If a newly staged version crashes on boot (missing `.update-ok` sentinel), the launcher automatically reverts to `.backup`.
* **Platform Support:** Fully operational on macOS `.app` and Linux directories. Windows in-place DLL replacement is planned for a future release.

---

## 5. Cross-Platform Testing Strategy

* **CI Matrix:** GitHub Actions running `deno test` across `ubuntu-latest`, `windows-latest`, and `macos-latest`.
* **Interactive macOS Debugging:** Use `mxschmitt/action-tmate` in GitHub Actions for live SSH access to real Mac environments.
* **Local Verification:** Pure path and URL sanitization tests run platform-agnostically on Linux; VM testing (Quickemu / VMware) for full kernel fidelity.
