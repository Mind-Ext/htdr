#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
use std::process;

use single_instance::SingleInstance;

use htdr_desktop::cli::{filter_cli_args, run_cli_forward};
use htdr_desktop::tray::run_tray_app;

fn main() {
    // 1. CLI forwarding check BEFORE GTK, SingleInstance, or EventLoop
    let user_args = filter_cli_args(env::args().skip(1));
    if !user_args.is_empty() {
        process::exit(run_cli_forward(&user_args));
    }

    // 2. Single-instance guard for tray mode (silent no-op on duplicate launch)
    let instance = match SingleInstance::new("org.htdr.desktop.tray") {
        Ok(inst) => inst,
        Err(err) => {
            eprintln!("[htdr] Failed to initialize single-instance lock: {err}");
            process::exit(1);
        }
    };
    if !instance.is_single() {
        return;
    }

    // 3. Start native tray supervisor event loop
    if let Err(err) = run_tray_app() {
        eprintln!("[htdr] Tray supervisor exited with error: {err}");
        process::exit(1);
    }
}
