/**
 * Single source of truth for application and connector versions.
 *
 * - `DAEMON_VERSION` covers the daemon, CLI, reader, library, settings, and desktop app
 *   (kept in sync with package.json, desktop/Cargo.toml, and desktop/Packager.toml).
 * - `CONNECTOR_VERSION` covers the browser extension and userscript, versioned
 *   independently so daemon releases do not require browser store re-reviews.
 */
export const DAEMON_VERSION = "0.1.0"
export const CONNECTOR_VERSION = "0.1.0"
export const CONNECTOR_VERSION_HEADER = "X-Htdr-Connector-Version"
