use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use htdr_desktop::daemon::{
    probe_health, terminate_child, DaemonState, DaemonSupervisor, SupervisorConfig,
};

fn workspace_daemon_script() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("dist")
        .join("daemon.mjs")
}

fn htdr_bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_htdr"))
}

fn init_temp_library(root: &Path, name: &str) -> PathBuf {
    let dir = root.join(name);
    let status = Command::new(htdr_bin())
        .args(["init", "--yes", &dir.to_string_lossy()])
        .env("HTDR_NODE_BIN", "node")
        .env("HTDR_DAEMON_SCRIPT", workspace_daemon_script())
        .env("HTDR_CONFIG_DIR", root.join("config"))
        .status()
        .expect("failed to execute htdr init --yes");
    assert!(status.success(), "htdr init --yes failed");
    dir
}

fn wait_for_health(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if probe_health(port, Duration::from_millis(200)).is_some() {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

fn wait_for_down(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if probe_health(port, Duration::from_millis(150)).is_none() {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

#[test]
fn cli_forwarding_version_and_init_yes() {
    let script = workspace_daemon_script();
    assert!(
        script.is_file(),
        "dist/daemon.mjs must be built before running desktop integration tests"
    );

    let out = Command::new(htdr_bin())
        .arg("--version")
        .env("HTDR_NODE_BIN", "node")
        .env("HTDR_DAEMON_SCRIPT", &script)
        .output()
        .expect("failed to execute htdr --version");
    assert!(out.status.success());
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        stdout.contains("htdr v0.1.0"),
        "unexpected --version output: {stdout}"
    );

    let tmp = tempfile::tempdir().unwrap();
    let lib_dir = init_temp_library(tmp.path(), "my-lib");
    assert!(lib_dir.join("settings.json").is_file());
    assert!(lib_dir.join("AGENTS.md").is_file());
    let saved_config = fs::read_to_string(tmp.path().join("config").join("config.json")).unwrap();
    let saved_config: serde_json::Value = serde_json::from_str(&saved_config).unwrap();
    assert_eq!(saved_config["libraryDir"].as_str(), lib_dir.to_str());
}

#[test]
fn managed_lifecycle_start_stop_and_quit() {
    let tmp = tempfile::tempdir().unwrap();
    let lib_dir = init_temp_library(tmp.path(), "managed-lib");

    let port_base = 24210;
    let config = SupervisorConfig {
        node_bin: PathBuf::from("node"),
        daemon_script: workspace_daemon_script(),
        library_dir: lib_dir,
        port_base,
        ..SupervisorConfig::default()
    };

    let mut supervisor = DaemonSupervisor::new(config);
    let state = supervisor.start();
    let port = match state {
        DaemonState::RunningManaged { port, .. } => port,
        other => panic!("expected RunningManaged, got {other:?}"),
    };
    assert!(probe_health(port, Duration::from_millis(300)).is_some());

    let stopped = supervisor.stop();
    assert!(matches!(stopped, DaemonState::Stopped { .. }));
    assert!(
        wait_for_down(port, Duration::from_secs(3)),
        "daemon should be terminated after stop()"
    );

    let restarted = supervisor.start();
    let port2 = match restarted {
        DaemonState::RunningManaged { port, .. } => port,
        other => panic!("expected RunningManaged after restart, got {other:?}"),
    };
    supervisor.shutdown_for_quit();
    assert!(
        wait_for_down(port2, Duration::from_secs(3)),
        "daemon should be terminated after shutdown_for_quit()"
    );
}

#[test]
fn attached_mode_tracks_external_cli_and_never_respawns_or_kills_on_quit() {
    let tmp = tempfile::tempdir().unwrap();
    let lib_dir = init_temp_library(tmp.path(), "attached-lib");

    let port_base = 24240;
    let mut external = Command::new("node")
        .arg(workspace_daemon_script())
        .arg("serve")
        .env("HTDR_LIBRARY_DIR", &lib_dir)
        .env("HTDR_PORT_BASE", port_base.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("failed to spawn external CLI daemon");

    assert!(
        wait_for_health(port_base, Duration::from_secs(6)),
        "external CLI daemon did not become healthy"
    );

    let config = SupervisorConfig {
        node_bin: PathBuf::from("node"),
        daemon_script: workspace_daemon_script(),
        library_dir: lib_dir.clone(),
        port_base,
        ..SupervisorConfig::default()
    };
    let mut supervisor = DaemonSupervisor::new(config);
    let state = supervisor.start();
    assert!(
        matches!(state, DaemonState::RunningAttached { port, .. } if port == port_base),
        "expected RunningAttached on {port_base}, got {state:?}"
    );

    // Quit must leave the external CLI daemon untouched
    supervisor.shutdown_for_quit();
    assert!(
        probe_health(port_base, Duration::from_millis(300)).is_some(),
        "external CLI daemon must remain running after tray quit"
    );

    // Kill external daemon -> tick() transitions to Stopped without auto-respawning
    terminate_child(&mut external, Duration::from_secs(2));
    assert!(wait_for_down(port_base, Duration::from_secs(3)));

    let changed = supervisor.tick();
    assert!(changed, "tick() should detect external daemon exit");
    assert!(
        matches!(supervisor.state(), DaemonState::Stopped { .. }),
        "expected Stopped, got {:?}",
        supervisor.state()
    );
    assert!(
        probe_health(port_base, Duration::from_millis(250)).is_none(),
        "supervisor must NOT auto-respawn when an attached CLI daemon stops"
    );
}

#[test]
fn crash_backoff_transitions_to_error_after_three_retries() {
    let tmp = tempfile::tempdir().unwrap();
    let lib_dir = tmp.path().join("crash-lib");
    fs::create_dir_all(&lib_dir).unwrap();
    let marker = tmp.path().join("already-ran");
    let fake_daemon = tmp.path().join("flaky-daemon.mjs");

    // First run serves /api/health briefly, then crashes with exit code 1.
    // Subsequent runs exit 1 immediately so all 3 backoff retries fail.
    let script = format!(
        r#"
import http from "node:http";
import fs from "node:fs";

const marker = {marker:?};
const port = Number(process.env.HTDR_PORT_BASE || 24270);
const libraryDir = process.env.HTDR_LIBRARY_DIR;

if (fs.existsSync(marker)) {{
  process.exit(1);
}}
fs.writeFileSync(marker, "1");

let exiting = false;
const server = http.createServer((req, res) => {{
  if (req.url === "/api/health") {{
    res.writeHead(200, {{ "Content-Type": "application/json" }});
    res.end(
      JSON.stringify({{ status: "ok", service: "htdr", version: "0.1.0", libraryDir, archiveDir: libraryDir }}),
      () => {{
        if (!exiting) {{
          exiting = true;
          setTimeout(() => process.exit(1), 100);
        }}
      }},
    );
    return;
  }}
  res.writeHead(404);
  res.end();
}});

server.listen(port, "127.0.0.1");
"#,
        marker = marker.to_string_lossy()
    );
    fs::write(&fake_daemon, script).unwrap();

    let port_base = 24270;
    let config = SupervisorConfig {
        node_bin: PathBuf::from("node"),
        daemon_script: fake_daemon,
        library_dir: lib_dir,
        port_base,
        startup_timeout: Duration::from_secs(3),
        startup_poll_interval: Duration::from_millis(50),
        health_timeout: Duration::from_millis(150),
        backoff_schedule: [
            Duration::from_millis(50),
            Duration::from_millis(100),
            Duration::from_millis(150),
        ],
        stop_grace_period: Duration::from_millis(500),
        ..SupervisorConfig::default()
    };

    let mut supervisor = DaemonSupervisor::new(config);
    let initial = supervisor.start();
    assert!(
        matches!(initial, DaemonState::RunningManaged { .. }),
        "expected initial RunningManaged, got {initial:?}"
    );

    // Wait for flaky daemon to crash after serving initial /api/health
    assert!(
        wait_for_down(port_base, Duration::from_secs(3)),
        "flaky daemon should exit after serving initial /api/health"
    );
    thread::sleep(Duration::from_millis(150));

    let mut intermediate_states = Vec::new();
    let changed = supervisor.tick_with_notify(|state| {
        intermediate_states.push(state.clone());
    });
    assert!(changed);
    assert_eq!(supervisor.retry_count(), 3);
    assert_eq!(intermediate_states.len(), 3);
    assert!(intermediate_states
        .iter()
        .all(|s| matches!(s, DaemonState::Starting { .. })));
    assert!(
        matches!(supervisor.state(), DaemonState::Error { .. }),
        "expected Error after 3 failed retries, got {:?}",
        supervisor.state()
    );
}

#[test]
fn abort_flag_interrupts_crash_backoff_without_leaking_children() {
    let tmp = tempfile::tempdir().unwrap();
    let lib_dir = tmp.path().join("abort-lib");
    fs::create_dir_all(&lib_dir).unwrap();
    let marker = tmp.path().join("abort-ran");
    let fake_daemon = tmp.path().join("slow-flaky-daemon.mjs");

    let script = format!(
        r#"
import http from "node:http";
import fs from "node:fs";

const marker = {marker:?};
const port = Number(process.env.HTDR_PORT_BASE || 24295);
const libraryDir = process.env.HTDR_LIBRARY_DIR;

if (fs.existsSync(marker)) {{
  setTimeout(() => process.exit(1), 4000);
}} else {{
  fs.writeFileSync(marker, "1");
  let exiting = false;
  const server = http.createServer((req, res) => {{
    if (req.url === "/api/health") {{
      res.writeHead(200, {{ "Content-Type": "application/json" }});
      res.end(
        JSON.stringify({{ status: "ok", service: "htdr", version: "0.1.0", libraryDir, archiveDir: libraryDir }}),
        () => {{
          if (!exiting) {{
            exiting = true;
            setTimeout(() => process.exit(1), 100);
          }}
        }},
      );
      return;
    }}
    res.writeHead(404);
    res.end();
  }});
  server.listen(port, "127.0.0.1");
}}
"#,
        marker = marker.to_string_lossy()
    );
    fs::write(&fake_daemon, script).unwrap();

    let config = SupervisorConfig {
        node_bin: PathBuf::from("node"),
        daemon_script: fake_daemon,
        library_dir: lib_dir,
        port_base: 24295,
        startup_timeout: Duration::from_secs(6),
        startup_poll_interval: Duration::from_millis(50),
        health_timeout: Duration::from_millis(100),
        backoff_schedule: [
            Duration::from_secs(5),
            Duration::from_secs(5),
            Duration::from_secs(5),
        ],
        stop_grace_period: Duration::from_millis(300),
        ..SupervisorConfig::default()
    };

    let mut supervisor = DaemonSupervisor::new(config);
    let abort = supervisor.abort_handle();
    let initial = supervisor.start();
    assert!(
        matches!(initial, DaemonState::RunningManaged { .. }),
        "expected initial RunningManaged, got {initial:?}"
    );

    assert!(
        wait_for_down(24295, Duration::from_secs(3)),
        "flaky daemon should exit after serving initial /api/health"
    );
    thread::sleep(Duration::from_millis(150));

    let killer = thread::spawn(move || {
        thread::sleep(Duration::from_millis(100));
        abort.store(true, std::sync::atomic::Ordering::SeqCst);
    });

    let start = Instant::now();
    supervisor.tick();
    let elapsed = start.elapsed();
    killer.join().unwrap();

    assert!(
        elapsed < Duration::from_secs(2),
        "abort flag should interrupt 5s backoff promptly, took {elapsed:?}"
    );
    assert!(matches!(supervisor.state(), DaemonState::Stopped { .. }));
}
