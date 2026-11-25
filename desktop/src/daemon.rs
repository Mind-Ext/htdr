use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::config::{
    normalize_path_for_compare, resolve_daemon_script, resolve_explicit_env_library_dir,
    resolve_library_dir, resolve_node_binary, resolve_port_base, DEFAULT_HOST, PORT_SCAN_RANGE,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HealthInfo {
    pub port: u16,
    pub url: String,
    pub library_dir: Option<PathBuf>,
    pub version: Option<String>,
}

#[derive(Debug, Deserialize)]
struct HealthResponse {
    status: Option<String>,
    service: Option<String>,
    version: Option<String>,
    #[serde(rename = "archiveDir")]
    archive_dir: Option<String>,
    #[serde(rename = "libraryDir")]
    library_dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaemonState {
    Starting {
        library_dir: PathBuf,
    },
    RunningManaged {
        port: u16,
        url: String,
        library_dir: PathBuf,
    },
    RunningAttached {
        port: u16,
        url: String,
        library_dir: PathBuf,
    },
    Stopped {
        library_dir: PathBuf,
    },
    Error {
        library_dir: PathBuf,
        message: String,
    },
}

impl DaemonState {
    pub fn library_dir(&self) -> &Path {
        match self {
            DaemonState::Starting { library_dir }
            | DaemonState::RunningManaged { library_dir, .. }
            | DaemonState::RunningAttached { library_dir, .. }
            | DaemonState::Stopped { library_dir }
            | DaemonState::Error { library_dir, .. } => library_dir,
        }
    }

    pub fn url(&self) -> Option<&str> {
        match self {
            DaemonState::RunningManaged { url, .. } | DaemonState::RunningAttached { url, .. } => {
                Some(url)
            }
            _ => None,
        }
    }
}

/// Decodes an HTTP/1.1 `Transfer-Encoding: chunked` body if present.
fn decode_chunked_body(raw: &str) -> Option<String> {
    let mut out = String::new();
    let mut rest = raw;
    loop {
        let crlf = rest.find("\r\n")?;
        let size_str = rest[..crlf].split(';').next()?.trim();
        let size = usize::from_str_radix(size_str, 16).ok()?;
        rest = &rest[crlf + 2..];
        if size == 0 {
            break;
        }
        if rest.len() < size {
            return None;
        }
        out.push_str(&rest[..size]);
        rest = &rest[size..];
        if let Some(stripped) = rest.strip_prefix("\r\n") {
            rest = stripped;
        }
    }
    Some(out)
}

/// Performs an origin-less HTTP/1.1 `GET http://127.0.0.1:<port>/api/health` probe
/// using `std::net::TcpStream` with zero OpenSSL/TLS dependencies.
pub fn probe_health(port: u16, timeout: Duration) -> Option<HealthInfo> {
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    let mut stream = TcpStream::connect_timeout(&addr, timeout).ok()?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let request = format!(
        "GET /api/health HTTP/1.1\r\nHost: {DEFAULT_HOST}:{port}\r\nConnection: close\r\nAccept: application/json\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;

    let mut response_bytes = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                response_bytes.extend_from_slice(&buf[..n]);
                if response_bytes.len() > 64 * 1024 {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let response_str = String::from_utf8_lossy(&response_bytes);
    let (headers, raw_body) = response_str.split_once("\r\n\r\n")?;
    let status_line = headers.lines().next()?;
    let status_code = status_line.split_whitespace().nth(1)?.parse::<u16>().ok()?;
    if !(200..300).contains(&status_code) {
        return None;
    }

    let is_chunked = headers.lines().any(|l| {
        l.to_ascii_lowercase().contains("transfer-encoding:")
            && l.to_ascii_lowercase().contains("chunked")
    });

    let body_owned;
    let body = if is_chunked {
        body_owned = decode_chunked_body(raw_body)?;
        body_owned.as_str()
    } else {
        raw_body
    };

    let parsed: HealthResponse = serde_json::from_str(body.trim()).ok()?;
    let dir_str = parsed.library_dir.or(parsed.archive_dir);
    let is_htdr = parsed.service.as_deref() == Some("htdr")
        || (parsed.status.as_deref() == Some("ok") && dir_str.is_some());
    if !is_htdr {
        return None;
    }

    Some(HealthInfo {
        port,
        url: format!("http://{DEFAULT_HOST}:{port}"),
        library_dir: dir_str.map(PathBuf::from),
        version: parsed.version,
    })
}

/// Scans `port_base..port_base + scan_range` for a live `htdr` daemon serving `target_library_dir`.
/// Probes `port_base` on the fast path first, then probes remaining fallback ports concurrently
/// so unbound loopback ports on Windows never accumulate sequential SYN timeouts.
pub fn discover_active_daemon(
    port_base: u16,
    scan_range: u16,
    target_library_dir: &Path,
    timeout: Duration,
) -> Option<HealthInfo> {
    if scan_range == 0 {
        return None;
    }

    let target_norm = normalize_path_for_compare(target_library_dir);
    let matches_target = |info: &HealthInfo| -> bool {
        info.library_dir
            .as_deref()
            .map(|cand| normalize_path_for_compare(cand) == target_norm)
            .unwrap_or(false)
    };

    // 1. Fast-path: check primary port first (<1ms on loopback when active)
    if let Some(primary) = probe_health(port_base, timeout) {
        if matches_target(&primary) {
            return Some(primary);
        }
    }

    if scan_range <= 1 {
        return None;
    }

    // 2. Probe fallback ports concurrently and pick the lowest matching port
    let fallback_ports: Vec<u16> = (1..scan_range)
        .filter_map(|offset| port_base.checked_add(offset))
        .collect();

    let results: Vec<Option<HealthInfo>> = thread::scope(|s| {
        let handles: Vec<_> = fallback_ports
            .iter()
            .copied()
            .map(|port| s.spawn(move || probe_health(port, timeout)))
            .collect();
        handles
            .into_iter()
            .map(|h| h.join().ok().flatten())
            .collect()
    });

    results.into_iter().flatten().find(matches_target)
}

#[derive(Debug, Clone)]
pub struct SupervisorConfig {
    pub node_bin: PathBuf,
    pub daemon_script: PathBuf,
    pub library_dir: PathBuf,
    pub dynamic_library_dir_marker: Option<PathBuf>,
    pub port_base: u16,
    pub port_scan_range: u16,
    pub startup_timeout: Duration,
    pub startup_poll_interval: Duration,
    pub health_timeout: Duration,
    pub backoff_schedule: [Duration; 3],
    pub stop_grace_period: Duration,
}

impl Default for SupervisorConfig {
    fn default() -> Self {
        let library_dir = resolve_library_dir();
        let dynamic_library_dir_marker = if resolve_explicit_env_library_dir().is_none() {
            Some(library_dir.clone())
        } else {
            None
        };
        Self {
            node_bin: resolve_node_binary(),
            daemon_script: resolve_daemon_script(),
            library_dir,
            dynamic_library_dir_marker,
            port_base: resolve_port_base(),
            port_scan_range: PORT_SCAN_RANGE,
            startup_timeout: Duration::from_secs(8),
            startup_poll_interval: Duration::from_millis(150),
            health_timeout: Duration::from_millis(300),
            backoff_schedule: [
                Duration::from_millis(500),
                Duration::from_millis(1500),
                Duration::from_millis(3000),
            ],
            stop_grace_period: Duration::from_secs(2),
        }
    }
}

pub struct DaemonSupervisor {
    config: SupervisorConfig,
    state: DaemonState,
    child: Option<Child>,
    retry_count: u32,
    abort_flag: Arc<AtomicBool>,
}

impl DaemonSupervisor {
    pub fn new(config: SupervisorConfig) -> Self {
        let initial_dir = config.library_dir.clone();
        Self {
            config,
            state: DaemonState::Stopped {
                library_dir: initial_dir,
            },
            child: None,
            retry_count: 0,
            abort_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn abort_handle(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.abort_flag)
    }

    pub fn state(&self) -> &DaemonState {
        &self.state
    }

    pub fn retry_count(&self) -> u32 {
        self.retry_count
    }

    fn uses_dynamic_user_config(&self) -> bool {
        self.config.dynamic_library_dir_marker.as_deref() == Some(self.config.library_dir.as_path())
            && resolve_explicit_env_library_dir().is_none()
    }

    fn update_tracked_library_dir(&mut self, next_dir: PathBuf) {
        if self.uses_dynamic_user_config() {
            self.config.dynamic_library_dir_marker = Some(next_dir.clone());
        }
        self.config.library_dir = next_dir;
    }

    fn sleep_interruptible(&self, total: Duration) -> bool {
        let deadline = Instant::now() + total;
        while Instant::now() < deadline {
            if self.abort_flag.load(Ordering::SeqCst) {
                return false;
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            thread::sleep(remaining.min(Duration::from_millis(25)));
        }
        !self.abort_flag.load(Ordering::SeqCst)
    }

    fn spawn_daemon_child(&self) -> Result<Child, std::io::Error> {
        let mut cmd = Command::new(&self.config.node_bin);
        cmd.arg(&self.config.daemon_script)
            .arg("serve")
            .env("HTDR_PORT_BASE", self.config.port_base.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        if !self.uses_dynamic_user_config() {
            cmd.env("HTDR_LIBRARY_DIR", &self.config.library_dir);
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        cmd.spawn()
    }

    /// Starts or attaches to the `htdr` daemon. Resets the crash retry counter.
    pub fn start(&mut self) -> DaemonState {
        self.abort_flag.store(false, Ordering::SeqCst);
        self.retry_count = 0;
        self.start_internal()
    }

    fn start_internal(&mut self) -> DaemonState {
        if self.uses_dynamic_user_config() {
            let refreshed = resolve_library_dir();
            self.config.dynamic_library_dir_marker = Some(refreshed.clone());
            self.config.library_dir = refreshed;
        }

        // 1. Check if an external daemon is already running for this libraryDir
        if let Some(info) = discover_active_daemon(
            self.config.port_base,
            self.config.port_scan_range,
            &self.config.library_dir,
            self.config.health_timeout,
        ) {
            if let Some(dir) = info.library_dir {
                self.update_tracked_library_dir(dir);
            }
            self.state = DaemonState::RunningAttached {
                port: info.port,
                url: info.url,
                library_dir: self.config.library_dir.clone(),
            };
            return self.state.clone();
        }

        // 2. Spawn managed child
        self.state = DaemonState::Starting {
            library_dir: self.config.library_dir.clone(),
        };

        let mut child = match self.spawn_daemon_child() {
            Ok(c) => c,
            Err(err) => {
                self.state = DaemonState::Error {
                    library_dir: self.config.library_dir.clone(),
                    message: format!("Failed to spawn daemon: {err}"),
                };
                return self.state.clone();
            }
        };

        // 3. Fast readiness poll up to startup_timeout (interruptible by Stop / Quit)
        let deadline = Instant::now() + self.config.startup_timeout;
        while Instant::now() < deadline {
            if self.abort_flag.load(Ordering::SeqCst) {
                terminate_child(&mut child, self.config.stop_grace_period);
                self.state = DaemonState::Stopped {
                    library_dir: self.config.library_dir.clone(),
                };
                return self.state.clone();
            }

            if let Ok(Some(exit_status)) = child.try_wait() {
                // Race handling: if child exited 0 because another daemon just won the port
                if exit_status.success() {
                    if let Some(info) = discover_active_daemon(
                        self.config.port_base,
                        self.config.port_scan_range,
                        &self.config.library_dir,
                        self.config.health_timeout,
                    ) {
                        if let Some(dir) = info.library_dir {
                            self.update_tracked_library_dir(dir);
                        }
                        self.state = DaemonState::RunningAttached {
                            port: info.port,
                            url: info.url,
                            library_dir: self.config.library_dir.clone(),
                        };
                        return self.state.clone();
                    }
                }
                self.state = DaemonState::Error {
                    library_dir: self.config.library_dir.clone(),
                    message: format!("Daemon exited during startup ({exit_status})"),
                };
                return self.state.clone();
            }

            if let Some(info) = discover_active_daemon(
                self.config.port_base,
                self.config.port_scan_range,
                &self.config.library_dir,
                self.config.health_timeout,
            ) {
                if let Some(dir) = info.library_dir {
                    self.update_tracked_library_dir(dir);
                }
                self.child = Some(child);
                self.state = DaemonState::RunningManaged {
                    port: info.port,
                    url: info.url,
                    library_dir: self.config.library_dir.clone(),
                };
                return self.state.clone();
            }

            if !self.sleep_interruptible(self.config.startup_poll_interval) {
                terminate_child(&mut child, self.config.stop_grace_period);
                self.state = DaemonState::Stopped {
                    library_dir: self.config.library_dir.clone(),
                };
                return self.state.clone();
            }
        }

        // Startup timed out: clean up child
        terminate_child(&mut child, self.config.stop_grace_period);
        self.state = DaemonState::Error {
            library_dir: self.config.library_dir.clone(),
            message: "Timed out waiting for daemon /api/health".to_string(),
        };
        self.state.clone()
    }

    /// Attempts to recover from an unexpected crash of a managed child,
    /// using the 3-step backoff schedule (`500ms`, `1500ms`, `3000ms`).
    fn recover_from_crash<F: FnMut(&DaemonState)>(&mut self, notify: &mut F) -> DaemonState {
        let max_retries = self.config.backoff_schedule.len() as u32;
        while self.retry_count < max_retries {
            let delay = self.config.backoff_schedule[self.retry_count as usize];
            self.retry_count += 1;
            self.state = DaemonState::Starting {
                library_dir: self.config.library_dir.clone(),
            };
            notify(&self.state);
            if !self.sleep_interruptible(delay) {
                self.state = DaemonState::Stopped {
                    library_dir: self.config.library_dir.clone(),
                };
                return self.state.clone();
            }
            let next = self.start_internal();
            if self.abort_flag.load(Ordering::SeqCst) {
                return self.state.clone();
            }
            if matches!(
                next,
                DaemonState::RunningManaged { .. } | DaemonState::RunningAttached { .. }
            ) {
                return next;
            }
        }

        self.state = DaemonState::Error {
            library_dir: self.config.library_dir.clone(),
            message: format!("Daemon crashed and failed after {max_retries} restart attempts"),
        };
        self.state.clone()
    }

    /// Steady-state supervision tick. Returns `true` if `DaemonState` changed.
    pub fn tick(&mut self) -> bool {
        self.tick_with_notify(|_| {})
    }

    /// Steady-state supervision tick that invokes `notify` on intermediate state transitions
    /// (such as `Starting` during crash recovery backoff).
    pub fn tick_with_notify<F: FnMut(&DaemonState)>(&mut self, mut notify: F) -> bool {
        let prev = self.state.clone();

        match self.state.clone() {
            DaemonState::RunningAttached { port, .. } => {
                if let Some(info) = probe_health(port, self.config.health_timeout) {
                    if let Some(dir) = info.library_dir {
                        self.update_tracked_library_dir(dir);
                    }
                    self.state = DaemonState::RunningAttached {
                        port: info.port,
                        url: info.url,
                        library_dir: self.config.library_dir.clone(),
                    };
                } else {
                    // External CLI daemon stopped -> transition to Stopped (do NOT auto-spawn)
                    self.state = DaemonState::Stopped {
                        library_dir: self.config.library_dir.clone(),
                    };
                }
            }
            DaemonState::RunningManaged { port, .. } => {
                let crashed = match self.child.as_mut() {
                    Some(child) => matches!(child.try_wait(), Ok(Some(_)) | Err(_)),
                    None => true,
                };

                if crashed {
                    self.child = None;
                    self.recover_from_crash(&mut notify);
                } else if let Some(info) = probe_health(port, self.config.health_timeout) {
                    if let Some(dir) = info.library_dir {
                        self.update_tracked_library_dir(dir);
                    }
                    self.state = DaemonState::RunningManaged {
                        port: info.port,
                        url: info.url,
                        library_dir: self.config.library_dir.clone(),
                    };
                }
            }
            DaemonState::Starting { .. }
            | DaemonState::Stopped { .. }
            | DaemonState::Error { .. } => {}
        }

        self.state != prev
    }

    /// Stops the managed child daemon. No-op when `RunningAttached`.
    pub fn stop(&mut self) -> DaemonState {
        if matches!(self.state, DaemonState::RunningAttached { .. }) {
            self.abort_flag.store(false, Ordering::SeqCst);
            return self.state.clone();
        }
        if let Some(mut child) = self.child.take() {
            terminate_child(&mut child, self.config.stop_grace_period);
        }
        self.abort_flag.store(false, Ordering::SeqCst);
        self.state = DaemonState::Stopped {
            library_dir: self.config.library_dir.clone(),
        };
        self.state.clone()
    }

    /// Stops any managed child, resets retry count, and starts fresh.
    pub fn restart(&mut self) -> DaemonState {
        self.abort_flag.store(false, Ordering::SeqCst);
        if let Some(mut child) = self.child.take() {
            terminate_child(&mut child, self.config.stop_grace_period);
        }
        self.start()
    }

    /// Cleanly terminates the managed child on tray Quit, while leaving external
    /// `RunningAttached` CLI daemons untouched.
    pub fn shutdown_for_quit(&mut self) {
        self.abort_flag.store(true, Ordering::SeqCst);
        if matches!(self.state, DaemonState::RunningAttached { .. }) {
            return;
        }
        if let Some(mut child) = self.child.take() {
            terminate_child(&mut child, self.config.stop_grace_period);
        }
    }
}

impl Drop for DaemonSupervisor {
    fn drop(&mut self) {
        self.shutdown_for_quit();
    }
}

/// Gracefully stops a child process (`SIGTERM` -> grace timeout -> `SIGKILL` on Unix;
/// `kill()` on Windows).
pub fn terminate_child(child: &mut Child, grace: Duration) {
    if let Ok(Some(_)) = child.try_wait() {
        return;
    }

    #[cfg(unix)]
    {
        let pid = child.id() as libc::pid_t;
        unsafe {
            libc::kill(pid, libc::SIGTERM);
        }
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
    }

    #[cfg(not(unix))]
    {
        let _ = grace;
        let _ = child.kill();
        let _ = child.wait();
    }
}
