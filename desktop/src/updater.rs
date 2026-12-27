//! GitHub Releases updater. HTTPS and GitHub's asset digest are the trust boundary
//! for this WIP; independent publisher signatures are not implemented yet.
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::config::{resolve_daemon_script, resolve_node_binary};
use crate::VERSION;

#[derive(Debug, Clone, Deserialize)]
pub struct Release {
    pub version: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PreparedUpdate {
    pub source: PathBuf,
    pub helper: PathBuf,
    pub sha256: String,
    pub version: String,
}

fn backend() -> Command {
    let mut command = Command::new(resolve_node_binary());
    command
        .arg(resolve_daemon_script().with_file_name("updater.mjs"))
        .args(["--current", VERSION]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
}

fn run_backend<T: serde::de::DeserializeOwned>(command: &mut Command) -> Result<T, String> {
    let output = command.output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("Updater exited with {}", output.status)
        } else {
            stderr
        });
    }
    serde_json::from_slice(&output.stdout).map_err(|e| format!("Invalid updater response: {e}"))
}

pub fn check() -> Result<Option<Release>, String> {
    run_backend(&mut backend())
}

pub fn stage(version: &str) -> Result<PreparedUpdate, String> {
    // Refuse development builds / read-only mount locations before downloading.
    install_target()?;
    let update: PreparedUpdate = run_backend(backend().args(["--stage", version]))?;
    if update.version != version {
        return Err("Staged update version does not match".into());
    }
    Ok(update)
}

fn is_symlink(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn ensure_writable_parent(target: &Path) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Cannot determine installation parent directory".to_string())?;
    if !parent.exists() {
        return Ok(());
    }
    let probe = parent.join(format!(".htdr-write-probe-{}", std::process::id()));
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            Ok(())
        }
        Err(_) => Err("Installation directory is not writable; move htdr to a per-user location".into()),
    }
}

pub fn target_for_install(
    os: &str,
    executable: &Path,
    appimage: Option<PathBuf>,
) -> Result<PathBuf, String> {
    match os {
        "linux" => {
            let path = appimage
                .filter(|p| {
                    p.is_absolute()
                        && p.is_file()
                        && p.extension().is_some_and(|e| e == "AppImage")
                })
                .ok_or_else(|| {
                    "Self-update requires an installed AppImage; development binaries cannot update"
                        .to_string()
                })?;
            if is_symlink(&path) {
                return Err("Self-update does not support symlinked AppImage paths".into());
            }
            ensure_writable_parent(&path)?;
            Ok(path)
        }
        "macos" => {
            let path = executable
                .ancestors()
                .find(|p| p.extension().is_some_and(|e| e == "app"))
                .map(Path::to_path_buf)
                .ok_or_else(|| "Self-update requires an installed macOS app bundle".to_string())?;
            let path_str = path.to_string_lossy();
            if path_str.starts_with("/Volumes/") || path_str.contains("/AppTranslocation/") {
                return Err(
                    "Move htdr.app to ~/Applications before updating from a disk image or quarantined location"
                        .into(),
                );
            }
            if is_symlink(&path) {
                return Err("Self-update does not support symlinked app bundles".into());
            }
            ensure_writable_parent(&path)?;
            Ok(path)
        }
        "windows" => {
            if executable
                .ancestors()
                .any(|p| p.file_name().is_some_and(|s| s == "target"))
            {
                return Err("Development binaries cannot update".into());
            }
            let dir = executable
                .parent()
                .map(Path::to_path_buf)
                .ok_or_else(|| "Cannot locate installation".to_string())?;
            if is_symlink(&dir) {
                return Err("Self-update does not support symlinked installation directories".into());
            }
            ensure_writable_parent(&dir)?;
            Ok(dir)
        }
        _ => Err("Updates are not supported on this platform".into()),
    }
}

pub fn install_target() -> Result<PathBuf, String> {
    target_for_install(
        std::env::consts::OS,
        &std::env::current_exe().map_err(|e| e.to_string())?,
        std::env::var_os("APPIMAGE").map(PathBuf::from),
    )
}

/// Starts a detached helper which waits for this tray process to exit. The caller
/// must shut down its managed daemon first and exit only after a successful spawn.
pub fn handoff(update: &PreparedUpdate) -> Result<(), String> {
    let target = install_target()?;
    let directory = update.helper.parent().ok_or("Missing helper directory")?;
    let ready_file = directory.join("ready");
    let _ = fs::remove_file(&ready_file);
    let log = File::create(directory.join("install.log")).map_err(|e| e.to_string())?;
    let mut command;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command = Command::new("powershell.exe");
        command
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&update.helper)
            .arg("-Source")
            .arg(&update.source)
            .arg("-Sha256")
            .arg(&update.sha256)
            .arg("-Target")
            .arg(&target)
            .arg("-ReadyFile")
            .arg(&ready_file)
            .arg("-WaitPid")
            .arg(std::process::id().to_string())
            .arg("-Restart");
        command.creation_flags(0x08000000 | 0x00000200);
    }
    #[cfg(not(windows))]
    {
        command = Command::new("/bin/sh");
        command
            .arg(&update.helper)
            .arg("--source")
            .arg(&update.source)
            .arg("--sha256")
            .arg(&update.sha256)
            .arg("--target")
            .arg(&target)
            .arg("--ready-file")
            .arg(&ready_file)
            .arg("--wait-pid")
            .arg(std::process::id().to_string())
            .arg("--restart");
        command
            .env_remove("APPDIR")
            .env_remove("APPIMAGE")
            .env_remove("LD_LIBRARY_PATH")
            .env_remove("LD_PRELOAD");
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command
        .current_dir(directory)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone().map_err(|e| e.to_string())?))
        .stderr(Stdio::from(log));
    let mut child = command.spawn().map_err(|e| e.to_string())?;

    // Wait for the helper to complete all preflight/staging checks and signal readiness,
    // or fail early while the tray can still surface the error and recover.
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if ready_file.is_file() {
            return Ok(());
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            let detail = fs::read_to_string(directory.join("install.log")).unwrap_or_default();
            return Err(format!("Installer exited early ({status}): {}", detail.trim()));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
    let detail = fs::read_to_string(directory.join("install.log")).unwrap_or_default();
    Err(format!(
        "Timed out waiting for installer preflight: {}",
        detail.trim()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_development_layouts() {
        assert!(
            target_for_install("linux", Path::new("/project/target/debug/htdr"), None).is_err()
        );
        assert!(
            target_for_install("macos", Path::new("/project/target/debug/htdr"), None).is_err()
        );
        assert!(
            target_for_install("windows", Path::new("/project/target/debug/htdr.exe"), None)
                .is_err()
        );
    }

    #[test]
    fn refuses_macos_dmg_and_translocation_mounts() {
        assert!(target_for_install(
            "macos",
            Path::new("/Volumes/htdr/htdr.app/Contents/MacOS/htdr"),
            None
        )
        .is_err());
        assert!(target_for_install(
            "macos",
            Path::new(
                "/private/var/folders/xx/T/AppTranslocation/ABC/d/htdr.app/Contents/MacOS/htdr"
            ),
            None
        )
        .is_err());
    }

    #[test]
    fn resolves_bundle_and_installed_appimage() {
        assert_eq!(
            target_for_install(
                "macos",
                Path::new("/Users/test/Applications/htdr.app/Contents/MacOS/htdr"),
                None
            )
            .unwrap(),
            PathBuf::from("/Users/test/Applications/htdr.app")
        );
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("htdr.AppImage");
        fs::write(&app, b"test").unwrap();
        assert_eq!(
            target_for_install(
                "linux",
                Path::new("/tmp/.mount/usr/bin/htdr"),
                Some(app.clone())
            )
            .unwrap(),
            app
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_appimage() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real.AppImage");
        let link = dir.path().join("htdr.AppImage");
        fs::write(&real, b"test").unwrap();
        symlink(&real, &link).unwrap();
        assert!(target_for_install(
            "linux",
            Path::new("/tmp/.mount/usr/bin/htdr"),
            Some(link)
        )
        .is_err());
    }
}
