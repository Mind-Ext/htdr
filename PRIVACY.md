# Privacy Policy — htdr

**htdr** (including the local daemon, desktop app, reader, and the **htdr connector** browser extension) is local-first software for archiving and annotating web papers.

## Data Collection
**htdr does not collect, store, sell, or transmit any personal data, browsing history, usage analytics, or telemetry to the developer or any third party.**

## Local App & Daemon
- **Local storage:** Archived papers, assets, annotations, and settings are stored locally on your machine in your configured library directory.
- **Network requests:** The local daemon binds to localhost (`127.0.0.1`) by default and makes no outbound requests. If you use the desktop app's update checker, it queries GitHub Releases only to check for newer versions.

## Browser Extension (`htdr connector`)
- **User-triggered capture only:** The extension does not run in the background on webpages. It reads the active tab's content and fetches referenced assets only when you explicitly click the toolbar icon, press the configured shortcut, or choose **Save to htdr** from the context menu.
- **Destination of captured data:** Captured page content and assets are sent exclusively to your local `htdr` daemon (`http://127.0.0.1`) or to a server URL you explicitly configure in the extension's Connection settings.
- **Local configuration storage:** Your optional Server URL and Auth Token are stored locally in your browser via `storage.local`. If an Auth Token is configured, it is sent only to the API endpoints of your configured `htdr` server and never to any other website.

## Source Code & Contact
`htdr` is open source: https://github.com/Mind-Ext/htdr

If you have questions about this policy, please open an issue on the GitHub repository.
