use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const DEFAULT_PORT: u16 = 23742;
pub const PORT_SCAN_RANGE: u16 = 20;

#[derive(Debug, Deserialize)]
struct UserConfig {
    #[serde(rename = "libraryDir")]
    library_dir: Option<String>,
}

fn home_dir() -> Option<PathBuf> {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

/// Expands a leading `~` or `~/...` (or `~\...`) to the user's home directory.
pub fn expand_tilde(input: &str) -> PathBuf {
    let trimmed = input.trim();
    if trimmed == "~" {
        if let Some(home) = home_dir() {
            return home;
        }
    } else if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        if let Some(home) = home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

/// Resolves `~/.config/htdr/config.json` matching `src/daemon/config.ts`.
pub fn resolve_user_config_path() -> PathBuf {
    if let Ok(dir) = env::var("HTDR_CONFIG_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            return expand_tilde(trimmed).join("config.json");
        }
    }

    if let Ok(xdg) = env::var("XDG_CONFIG_HOME") {
        let trimmed = xdg.trim();
        if !trimmed.is_empty() {
            return expand_tilde(trimmed).join("htdr").join("config.json");
        }
    }

    if let Some(home) = home_dir() {
        return home.join(".config").join("htdr").join("config.json");
    }

    PathBuf::from(".").join(".htdr-config").join("config.json")
}

/// Returns an explicit library directory if `HTDR_LIBRARY_DIR` or `HTDR_ARCHIVE_DIR`
/// is set in the current process environment.
pub fn resolve_explicit_env_library_dir() -> Option<PathBuf> {
    if let Ok(val) = env::var("HTDR_LIBRARY_DIR").or_else(|_| env::var("HTDR_ARCHIVE_DIR")) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(expand_tilde(trimmed));
        }
    }
    None
}

/// Resolves the target `libraryDir` using the exact same precedence as `src/daemon/config.ts`:
/// 1. `HTDR_LIBRARY_DIR` or `HTDR_ARCHIVE_DIR`
/// 2. `libraryDir` in `$HTDR_CONFIG_DIR/config.json` -> `$XDG_CONFIG_HOME/htdr/config.json` -> `~/.config/htdr/config.json`
/// 3. `~/htdr-library` (or `./htdr-library` fallback)
pub fn resolve_library_dir() -> PathBuf {
    if let Some(explicit) = resolve_explicit_env_library_dir() {
        return explicit;
    }

    let config_path = resolve_user_config_path();
    if let Ok(raw) = fs::read_to_string(&config_path) {
        if let Ok(parsed) = serde_json::from_str::<UserConfig>(&raw) {
            if let Some(dir) = parsed.library_dir {
                let trimmed = dir.trim();
                if !trimmed.is_empty() {
                    return expand_tilde(trimmed);
                }
            }
        }
    }

    if let Some(home) = home_dir() {
        return home.join("htdr-library");
    }

    PathBuf::from("./htdr-library")
}

/// Resolves the base port (`HTDR_PORT_BASE` env override, otherwise `23742`).
pub fn resolve_port_base() -> u16 {
    env::var("HTDR_PORT_BASE")
        .ok()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|&p| p > 0)
        .unwrap_or(DEFAULT_PORT)
}

/// Normalizes a filesystem path for reliable cross-platform equality comparison.
pub fn normalize_path_for_compare(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = resolved.to_string_lossy().replace('\\', "/");
    let trimmed = s.trim_end_matches('/');
    if cfg!(windows) {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

fn host_target_triple() -> &'static str {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "x86_64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "aarch64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "aarch64-apple-darwin"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "x86_64-apple-darwin"
    }
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "x86_64-pc-windows-msvc"
    }
    #[cfg(not(any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "linux", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64")
    )))]
    {
        "unknown"
    }
}

/// Resolves the Node 26 LTS binary:
/// 1. `HTDR_NODE_BIN` environment override
/// 2. Bundled sidecar next to the executable (`<exe_dir>/node[.exe]`)
/// 3. Dev sidecar in `desktop/binaries/node-<target-triple>[.exe]`
/// 4. System `node` on `PATH`
pub fn resolve_node_binary() -> PathBuf {
    if let Ok(override_bin) = env::var("HTDR_NODE_BIN") {
        let trimmed = override_bin.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    let node_name = if cfg!(windows) { "node.exe" } else { "node" };
    let triple_name = if cfg!(windows) {
        format!("node-{}.exe", host_target_triple())
    } else {
        format!("node-{}", host_target_triple())
    };

    let dev_fallback = env::var("HTDR_DEV_FALLBACK")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    if !dev_fallback {
        if let Some(appdir) = env::var_os("APPDIR").filter(|v| !v.is_empty()) {
            let appdir_node = PathBuf::from(appdir).join("usr/bin").join(node_name);
            if appdir_node.is_file() {
                return appdir_node;
            }
        }

        if let Ok(exe) = env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                let candidates = [
                    exe_dir.join(node_name),
                    exe_dir.join("../Resources").join(node_name),
                    exe_dir.join("../../binaries").join(&triple_name),
                    exe_dir.join("../../../desktop/binaries").join(&triple_name),
                ];
                for cand in candidates {
                    if cand.is_file() {
                        return cand;
                    }
                }
            }
        }

        let cwd_sidecar = PathBuf::from("desktop").join("binaries").join(&triple_name);
        if cwd_sidecar.is_file() {
            return cwd_sidecar;
        }
        let local_sidecar = PathBuf::from("binaries").join(&triple_name);
        if local_sidecar.is_file() {
            return local_sidecar;
        }
    }

    PathBuf::from(node_name)
}

/// Resolves `dist/daemon.mjs` from `cargo-packager` resources, `APPDIR`, or workspace dev layout.
pub fn resolve_daemon_script() -> PathBuf {
    if let Ok(override_script) = env::var("HTDR_DAEMON_SCRIPT") {
        let trimmed = override_script.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    if let Some(appdir) = env::var_os("APPDIR").filter(|v| !v.is_empty()) {
        let base = PathBuf::from(appdir);
        for rel in [
            "usr/lib/htdr/dist/daemon.mjs",
            "usr/lib/htdr-desktop/dist/daemon.mjs",
        ] {
            let cand = base.join(rel);
            if cand.is_file() {
                return cand;
            }
        }
    }

    if let Ok(pkg_format) = cargo_packager_resource_resolver::current_format() {
        if let Ok(res_dir) = cargo_packager_resource_resolver::resources_dir(pkg_format) {
            let cand = res_dir.join("dist").join("daemon.mjs");
            if cand.is_file() {
                return cand;
            }
        }
    }

    if let Ok(exe) = env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let candidates = [
                // Windows NSIS / portable
                exe_dir.join("dist").join("daemon.mjs"),
                // macOS Contents/Resources
                exe_dir.join("../Resources/dist/daemon.mjs"),
                // Linux AppImage / deb
                exe_dir.join("../lib/htdr/dist/daemon.mjs"),
                exe_dir.join("../lib/htdr-desktop/dist/daemon.mjs"),
                // Cargo target/debug or target/release inside desktop/
                exe_dir.join("../../../dist/daemon.mjs"),
                exe_dir.join("../../../../dist/daemon.mjs"),
            ];
            for cand in candidates {
                if cand.is_file() {
                    return cand;
                }
            }
        }
    }

    let workspace_candidates = [
        PathBuf::from("dist/daemon.mjs"),
        PathBuf::from("../dist/daemon.mjs"),
    ];
    for cand in workspace_candidates {
        if cand.is_file() {
            return cand;
        }
    }

    PathBuf::from("dist/daemon.mjs")
}

/// Resolves the persistent executable path to register for OS login autostart.
/// On Linux AppImage, `current_exe()` points inside an ephemeral `/tmp/.mount_*` directory,
/// so `APPIMAGE` (when pointing to an existing `.AppImage` file) takes precedence.
pub fn resolve_autostart_executable() -> Option<PathBuf> {
    if cfg!(target_os = "linux") {
        if let Some(appimage) = env::var_os("APPIMAGE").filter(|v| !v.is_empty()) {
            let candidate = PathBuf::from(appimage);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    env::current_exe().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static ENV_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn resolves_library_dir_precedence() {
        let _guard = ENV_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let cfg_dir = tmp.path().join("cfg");
        fs::create_dir_all(&cfg_dir).unwrap();
        let cfg_lib = tmp.path().join("from-config");
        fs::write(
            cfg_dir.join("config.json"),
            serde_json::json!({ "libraryDir": cfg_lib.to_string_lossy() }).to_string(),
        )
        .unwrap();

        let prev_lib = env::var_os("HTDR_LIBRARY_DIR");
        let prev_arch = env::var_os("HTDR_ARCHIVE_DIR");
        let prev_cfg = env::var_os("HTDR_CONFIG_DIR");

        // 1. HTDR_LIBRARY_DIR takes highest priority
        let env_lib = tmp.path().join("from-env");
        env::set_var("HTDR_LIBRARY_DIR", &env_lib);
        env::set_var("HTDR_CONFIG_DIR", &cfg_dir);
        assert_eq!(resolve_library_dir(), env_lib);

        // 2. Falls back to HTDR_CONFIG_DIR/config.json when env vars are unset
        env::remove_var("HTDR_LIBRARY_DIR");
        env::remove_var("HTDR_ARCHIVE_DIR");
        assert_eq!(resolve_library_dir(), cfg_lib);

        // 3. Falls back to ~/htdr-library when config.json does not exist
        let missing_cfg = tmp.path().join("no-such-cfg");
        env::set_var("HTDR_CONFIG_DIR", &missing_cfg);
        let fallback = resolve_library_dir();
        assert!(fallback.ends_with("htdr-library"));

        // Restore env
        match prev_lib {
            Some(v) => env::set_var("HTDR_LIBRARY_DIR", v),
            None => env::remove_var("HTDR_LIBRARY_DIR"),
        }
        match prev_arch {
            Some(v) => env::set_var("HTDR_ARCHIVE_DIR", v),
            None => env::remove_var("HTDR_ARCHIVE_DIR"),
        }
        match prev_cfg {
            Some(v) => env::set_var("HTDR_CONFIG_DIR", v),
            None => env::remove_var("HTDR_CONFIG_DIR"),
        }
    }

    #[test]
    fn resolves_appimage_paths_when_present() {
        let _guard = ENV_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let fake_appimage = tmp.path().join("htdr_0.1.0_amd64.AppImage");
        fs::write(&fake_appimage, b"appimage").unwrap();

        let appdir = tmp.path().join("AppDir");
        let usr_bin = appdir.join("usr/bin");
        let usr_dist = appdir.join("usr/lib/htdr/dist");
        fs::create_dir_all(&usr_bin).unwrap();
        fs::create_dir_all(&usr_dist).unwrap();
        let fake_node = usr_bin.join(if cfg!(windows) { "node.exe" } else { "node" });
        let fake_daemon = usr_dist.join("daemon.mjs");
        fs::write(&fake_node, b"node").unwrap();
        fs::write(&fake_daemon, b"daemon").unwrap();

        let prev_appimage = env::var_os("APPIMAGE");
        let prev_appdir = env::var_os("APPDIR");
        let prev_node = env::var_os("HTDR_NODE_BIN");
        let prev_script = env::var_os("HTDR_DAEMON_SCRIPT");

        env::remove_var("HTDR_NODE_BIN");
        env::remove_var("HTDR_DAEMON_SCRIPT");
        env::set_var("APPIMAGE", &fake_appimage);
        env::set_var("APPDIR", &appdir);

        if cfg!(target_os = "linux") {
            assert_eq!(resolve_autostart_executable(), Some(fake_appimage));
        }
        assert_eq!(resolve_node_binary(), fake_node);
        assert_eq!(resolve_daemon_script(), fake_daemon);

        match prev_appimage {
            Some(v) => env::set_var("APPIMAGE", v),
            None => env::remove_var("APPIMAGE"),
        }
        match prev_appdir {
            Some(v) => env::set_var("APPDIR", v),
            None => env::remove_var("APPDIR"),
        }
        match prev_node {
            Some(v) => env::set_var("HTDR_NODE_BIN", v),
            None => env::remove_var("HTDR_NODE_BIN"),
        }
        match prev_script {
            Some(v) => env::set_var("HTDR_DAEMON_SCRIPT", v),
            None => env::remove_var("HTDR_DAEMON_SCRIPT"),
        }
    }
}
