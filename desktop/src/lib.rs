pub mod cli;
pub mod config;
pub mod daemon;
pub mod icons;
pub mod tray;
pub mod updater;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
