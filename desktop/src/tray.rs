use std::fs;
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use auto_launch::AutoLaunchBuilder;
use tao::event::Event;
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

use crate::config::resolve_autostart_executable;
use crate::daemon::{DaemonState, DaemonSupervisor, SupervisorConfig};
use crate::icons::{build_tray_icon, TrayIconState};
use crate::VERSION;

const ID_LIBRARY: &str = "open_library";
const ID_SETTINGS: &str = "open_settings";
const ID_LIBRARY_FOLDER: &str = "open_library_folder";
const ID_START: &str = "daemon_start";
const ID_STOP: &str = "daemon_stop";
const ID_RESTART: &str = "daemon_restart";
const ID_AUTOSTART: &str = "toggle_autostart";
const ID_QUIT: &str = "quit";

#[derive(Debug, Clone)]
enum TrayUserEvent {
    StateUpdated(DaemonState),
    MenuClicked(MenuId),
    TrayLeftClicked,
}

enum SupervisorCommand {
    Start,
    Stop,
    Restart,
    Quit(mpsc::Sender<()>),
}

pub fn format_status_label(state: &DaemonState) -> String {
    match state {
        DaemonState::RunningManaged { port, .. } => {
            format!("htdr v{VERSION} · Running (:{port})")
        }
        DaemonState::RunningAttached { port, .. } => {
            format!("htdr v{VERSION} · Running (:{port}, CLI)")
        }
        DaemonState::Starting { .. } => format!("htdr v{VERSION} · Starting…"),
        DaemonState::Stopped { .. } => format!("htdr v{VERSION} · Stopped"),
        DaemonState::Error { .. } => format!("htdr v{VERSION} · Error"),
    }
}

pub fn icon_state_for_daemon(state: &DaemonState) -> TrayIconState {
    match state {
        DaemonState::RunningManaged { .. } | DaemonState::RunningAttached { .. } => {
            TrayIconState::Running
        }
        DaemonState::Starting { .. } | DaemonState::Stopped { .. } => TrayIconState::Stopped,
        DaemonState::Error { .. } => TrayIconState::Error,
    }
}

fn build_auto_launch() -> Option<auto_launch::AutoLaunch> {
    let exe = resolve_autostart_executable()?;
    let exe_str = exe.to_string_lossy().to_string();
    let mut builder = AutoLaunchBuilder::new();
    builder
        .set_app_name("htdr")
        .set_app_path(&exe_str)
        .set_args(&["--autostart"]);
    builder.build().ok()
}

pub fn run_tray_app() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "linux")]
    {
        gtk::init()?;
    }

    #[allow(unused_mut)]
    let mut event_loop = EventLoopBuilder::<TrayUserEvent>::with_user_event().build();

    #[cfg(target_os = "macos")]
    {
        use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
        event_loop.set_activation_policy(ActivationPolicy::Accessory);
    }

    let proxy = event_loop.create_proxy();

    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        let _ = menu_proxy.send_event(TrayUserEvent::MenuClicked(event.id));
    }));

    let tray_proxy = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            let _ = tray_proxy.send_event(TrayUserEvent::TrayLeftClicked);
        }
    }));

    let config = SupervisorConfig::default();
    let initial_state = DaemonState::Starting {
        library_dir: config.library_dir.clone(),
    };

    // Build native menu
    let status_item = MenuItem::new(format_status_label(&initial_state), false, None);
    let library_item = MenuItem::with_id(ID_LIBRARY, "Library", false, None);
    let settings_item = MenuItem::with_id(ID_SETTINGS, "Settings", false, None);
    let folder_item = MenuItem::with_id(ID_LIBRARY_FOLDER, "Library Folder", true, None);
    let start_item = MenuItem::with_id(ID_START, "Start", false, None);
    let stop_item = MenuItem::with_id(ID_STOP, "Stop", false, None);
    let restart_item = MenuItem::with_id(ID_RESTART, "Restart", false, None);

    let auto_launch = build_auto_launch();
    let initial_autostart = auto_launch
        .as_ref()
        .and_then(|al| al.is_enabled().ok())
        .unwrap_or(false);
    let autostart_item = CheckMenuItem::with_id(
        ID_AUTOSTART,
        "Launch on Startup",
        auto_launch.is_some(),
        initial_autostart,
        None,
    );
    let quit_item = MenuItem::with_id(ID_QUIT, "Quit", true, None);

    let menu = Menu::new();
    menu.append(&status_item)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&library_item)?;
    menu.append(&settings_item)?;
    menu.append(&folder_item)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&start_item)?;
    menu.append(&stop_item)?;
    menu.append(&restart_item)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&autostart_item)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&quit_item)?;

    // `with_icon` renders full-color RGBA (non-template) so macOS preserves status underline colors.
    let tray_icon = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_tooltip("htdr")
        .with_icon(build_tray_icon(TrayIconState::Stopped)?)
        .with_menu_on_left_click(cfg!(target_os = "macos"))
        .build()?;

    // Spawn daemon supervisor worker thread
    let (cmd_tx, cmd_rx) = mpsc::channel::<SupervisorCommand>();
    let mut supervisor = DaemonSupervisor::new(config);
    let abort_flag = supervisor.abort_handle();
    let worker_proxy = proxy.clone();
    thread::spawn(move || {
        let initial = supervisor.start();
        let _ = worker_proxy.send_event(TrayUserEvent::StateUpdated(initial));

        loop {
            match cmd_rx.recv_timeout(Duration::from_secs(3)) {
                Ok(SupervisorCommand::Start) => {
                    let _ = worker_proxy.send_event(TrayUserEvent::StateUpdated(
                        DaemonState::Starting {
                            library_dir: supervisor.state().library_dir().to_path_buf(),
                        },
                    ));
                    let next = supervisor.start();
                    let _ = worker_proxy.send_event(TrayUserEvent::StateUpdated(next));
                }
                Ok(SupervisorCommand::Stop) => {
                    let next = supervisor.stop();
                    let _ = worker_proxy.send_event(TrayUserEvent::StateUpdated(next));
                }
                Ok(SupervisorCommand::Restart) => {
                    let _ = worker_proxy.send_event(TrayUserEvent::StateUpdated(
                        DaemonState::Starting {
                            library_dir: supervisor.state().library_dir().to_path_buf(),
                        },
                    ));
                    let next = supervisor.restart();
                    let _ = worker_proxy.send_event(TrayUserEvent::StateUpdated(next));
                }
                Ok(SupervisorCommand::Quit(ack)) => {
                    supervisor.shutdown_for_quit();
                    let _ = ack.send(());
                    break;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    let notify_proxy = worker_proxy.clone();
                    let changed = supervisor.tick_with_notify(|intermediate| {
                        let _ = notify_proxy
                            .send_event(TrayUserEvent::StateUpdated(intermediate.clone()));
                    });
                    if changed {
                        let _ = worker_proxy
                            .send_event(TrayUserEvent::StateUpdated(supervisor.state().clone()));
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    supervisor.shutdown_for_quit();
                    break;
                }
            }
        }
    });

    let mut current_state = initial_state;
    let mut current_icon_state = TrayIconState::Stopped;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::UserEvent(TrayUserEvent::StateUpdated(new_state)) => {
                let is_running = matches!(
                    new_state,
                    DaemonState::RunningManaged { .. } | DaemonState::RunningAttached { .. }
                );
                let is_managed = matches!(new_state, DaemonState::RunningManaged { .. });
                let is_stopped = matches!(new_state, DaemonState::Stopped { .. });
                let is_error = matches!(new_state, DaemonState::Error { .. });

                status_item.set_text(format_status_label(&new_state));
                library_item.set_enabled(is_running);
                settings_item.set_enabled(is_running);
                start_item.set_enabled(is_stopped || is_error);
                stop_item.set_enabled(is_managed);
                restart_item.set_enabled(is_managed || is_error);

                let next_icon_state = icon_state_for_daemon(&new_state);
                if next_icon_state != current_icon_state {
                    if let Ok(icon) = build_tray_icon(next_icon_state) {
                        let _ = tray_icon.set_icon(Some(icon));
                    }
                    current_icon_state = next_icon_state;
                }
                current_state = new_state;
            }
            Event::UserEvent(TrayUserEvent::TrayLeftClicked) => {
                if !cfg!(target_os = "macos") {
                    if let Some(url) = current_state.url() {
                        let _ = open::that(format!("{url}/"));
                    }
                }
            }
            Event::UserEvent(TrayUserEvent::MenuClicked(id)) => match id.0.as_str() {
                ID_LIBRARY => {
                    if let Some(url) = current_state.url() {
                        let _ = open::that(format!("{url}/"));
                    }
                }
                ID_SETTINGS => {
                    if let Some(url) = current_state.url() {
                        let _ = open::that(format!("{url}/settings"));
                    }
                }
                ID_LIBRARY_FOLDER => {
                    let dir = current_state.library_dir();
                    let _ = fs::create_dir_all(dir);
                    let _ = open::that(dir);
                }
                ID_START => {
                    let _ = cmd_tx.send(SupervisorCommand::Start);
                }
                ID_STOP => {
                    abort_flag.store(true, Ordering::SeqCst);
                    let _ = cmd_tx.send(SupervisorCommand::Stop);
                }
                ID_RESTART => {
                    let _ = cmd_tx.send(SupervisorCommand::Restart);
                }
                ID_AUTOSTART => {
                    if let Some(ref al) = auto_launch {
                        let enabled = al.is_enabled().unwrap_or(false);
                        let res = if enabled { al.disable() } else { al.enable() };
                        if res.is_ok() {
                            autostart_item.set_checked(!enabled);
                        } else {
                            autostart_item.set_checked(enabled);
                        }
                    }
                }
                ID_QUIT => {
                    abort_flag.store(true, Ordering::SeqCst);
                    let (ack_tx, ack_rx) = mpsc::channel();
                    let _ = cmd_tx.send(SupervisorCommand::Quit(ack_tx));
                    let _ = ack_rx.recv_timeout(Duration::from_secs(5));
                    *control_flow = ControlFlow::Exit;
                }
                _ => {}
            },
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn formats_status_labels_accurately() {
        let dir = PathBuf::from("/tmp/lib");
        assert_eq!(
            format_status_label(&DaemonState::RunningManaged {
                port: 23742,
                url: "http://127.0.0.1:23742".into(),
                library_dir: dir.clone(),
            }),
            format!("htdr v{VERSION} · Running (:23742)")
        );
        assert_eq!(
            format_status_label(&DaemonState::RunningAttached {
                port: 23742,
                url: "http://127.0.0.1:23742".into(),
                library_dir: dir.clone(),
            }),
            format!("htdr v{VERSION} · Running (:23742, CLI)")
        );
        assert_eq!(
            format_status_label(&DaemonState::Starting {
                library_dir: dir.clone(),
            }),
            format!("htdr v{VERSION} · Starting…")
        );
        assert_eq!(
            format_status_label(&DaemonState::Stopped {
                library_dir: dir.clone(),
            }),
            format!("htdr v{VERSION} · Stopped")
        );
        assert_eq!(
            format_status_label(&DaemonState::Error {
                library_dir: dir,
                message: "boom".into(),
            }),
            format!("htdr v{VERSION} · Error")
        );
    }
}
