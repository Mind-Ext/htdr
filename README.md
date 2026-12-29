<h2 align="center">htdr</h2>
<p align="center"> 📜 HyperText: Do Read 🧐</p>
<!-- 📑📃📜📄 -->


`htdr` is a local-first HTML paper archiver and reader.

HTML is becoming an increasingly popular alternative to PDF in academic publishing, widely available from mainstream publishers and preprint servers. HTML papers provide responsive layouts and improved accessibility, but are traditionally hard to save and annotate offline.

`htdr` aims to make HTML viable as a primary format for academic reading by providing a complete offline reading workflow consisting of three components:
-  *Capture*: 1-click saving of papers via a browser extension *connector*
-  *Store*: automatic local library management via a background *daemon*
-  *Read & Annotate*: a purpose-built in-browser *reader* for saved papers

Papers are saved as local HTML files with deduplicated assets. Annotations are stored alongside in JS(ON) files following the W3C Web Annotation Data Model. Both are text-based, easily accessible by programs and agents, and can be opened in any modern web browser (even without `htdr`).

![Screenshot](assets/Screenshot_crop.png)

### Installation

#### Scripted

Downloads the latest desktop package from GitHub Releases, verifies its checksum, and installs it per-user (close `htdr` first if upgrading manually):

- **macOS & Linux (`x86_64`)** — installs to `~/Applications/htdr.app` (macOS) or `~/.local/share/htdr/htdr.AppImage` (Linux):
  ```sh
  curl -fsSL https://github.com/Mind-Ext/htdr/releases/latest/download/install.sh | sh
  ```

- **Windows (`x86_64`, PowerShell)** — installs to `%LOCALAPPDATA%\htdr`:
  ```powershell
  Invoke-WebRequest -UseBasicParsing https://github.com/Mind-Ext/htdr/releases/latest/download/install.ps1 -OutFile install.ps1
  powershell -ExecutionPolicy Bypass -File .\install.ps1
  ```

#### Manual (alternative)

Download the package for your platform from [GitHub Releases](https://github.com/Mind-Ext/htdr/releases/latest):

- **macOS (Apple Silicon)**: download the `.dmg`, open it and drag `htdr.app` into `/Applications` (or `~/Applications`). If macOS shows unverified developer warning and blocks the first launch, please allow it via *System Settings → Privacy & Security → Open Anyway* (or run `xattr -cr /Applications/htdr.app`).
- **Linux (`x86_64`)**: download `htdr-<version>-x86_64-unknown-linux-gnu.AppImage`, run `chmod +x`, and place it in a writable directory (e.g., `~/.local/share/htdr/htdr.AppImage`).
- **Windows (`x86_64`)**: download and run `htdr-<version>-x86_64-pc-windows-msvc-setup.exe`.

The installed app can check for and apply future updates directly from the system tray menu.

#### Browser Extension

Install **htdr connector** to save papers from your browser:

- **Chrome**: Chrome Web Store *(coming soon)*
- **Firefox**: Firefox Add-ons *(coming soon)*

### Scope

- `htdr` prioritizes academic reading with special support for major preprint and publisher websites. It can work on general web articles (e.g. blogs, news) but the experience may vary.
- `htdr` focuses on the reading experience and will not include reference management features. It can work as an external reader integrated with reference managers like Zotero.

### License

Licensed under the [GNU AGPL v3.0](LICENSE).

### References

- [bioRxiv: the preprint server for biology | bioRxiv](https://www.biorxiv.org/content/10.1101/833400v2.full) (doi:10.1101/833400, 2026-02) "The numbers for full-text HTML views are currently around half the level of PDF downloads"
- [HTML papers on arXiv: why it’s important, and how we made it happen](https://arxiv.org/html/2402.08954v1) (arXiv:2402.08954)
- [Accessibility update: arXiv now offers papers in HTML format – News from arXiv](https://blog.arxiv.org/2023/12/21/accessibility-update-arxiv-now-offers-papers-in-html-format/) (2023-12)
- [medRxiv launches full-text HTML of preprints online](https://connect.biorxiv.org/news/2020/10/16/full_text_html_launch) (2020-10)
<!-- [Print/save all articles with in-line figures - bioRxiv](https://connect.biorxiv.org/news/2022/02/25/full_text_print) (2022-02) -->