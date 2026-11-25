use std::process::{Command, Stdio};

use crate::config::{resolve_daemon_script, resolve_node_binary};

/// Filters OS-injected launch tokens (`-psn_*` on macOS, `--autostart` from startup entries)
/// so they are not treated as user CLI subcommands.
pub fn filter_cli_args<I, S>(raw_args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    raw_args
        .into_iter()
        .map(|s| s.as_ref().to_string())
        .filter(|arg| !arg.starts_with("-psn_") && arg != "--autostart")
        .collect()
}

/// Forwards CLI invocations (`htdr <subcommand|flags...>`) directly to `<node> <dist>/daemon.mjs`
/// with inherited stdio and returns the child's exit code.
pub fn run_cli_forward(user_args: &[String]) -> i32 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }

    let node_bin = resolve_node_binary();
    let daemon_script = resolve_daemon_script();

    let status = Command::new(&node_bin)
        .arg(&daemon_script)
        .args(user_args)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status();

    match status {
        Ok(exit_status) => exit_status.code().unwrap_or(1),
        Err(err) => {
            eprintln!(
                "[htdr] Failed to launch CLI via '{}' '{}': {}",
                node_bin.display(),
                daemon_script.display(),
                err
            );
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_os_launch_tokens() {
        assert!(filter_cli_args(["-psn_0_123456"]).is_empty());
        assert!(filter_cli_args(["--autostart"]).is_empty());
        assert!(filter_cli_args(["-psn_0_999", "--autostart"]).is_empty());
        assert!(filter_cli_args(Vec::<String>::new()).is_empty());
    }

    #[test]
    fn preserves_cli_subcommands_and_flags() {
        assert_eq!(filter_cli_args(["--version"]), vec!["--version"]);
        assert_eq!(
            filter_cli_args(["-psn_0_42", "prune", "--dry-run"]),
            vec!["prune", "--dry-run"]
        );
        assert_eq!(
            filter_cli_args(["--autostart", "init", "--yes"]),
            vec!["init", "--yes"]
        );
    }
}
