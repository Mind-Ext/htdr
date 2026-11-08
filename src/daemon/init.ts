import { readdir, readFile, stat } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import type { HtdrData, W3CAnnotation } from "../shared/types.ts"
import {
  BOOK_OPEN_TEXT_ICON_SVG,
  CHECK_ICON_SVG,
  DOWNLOAD_ICON_SVG,
  FOLDER_OPEN_ICON_SVG,
  FOLDER_SEARCH_ICON_SVG,
  getHtdrFaviconDataUrl,
  HTDR_PAGE_TITLES,
  renderThemeToggleHtml,
  SCROLL_TEXT_ICON_SVG,
  SQUARE_ARROW_OUT_UP_RIGHT_ICON_SVG,
} from "../ui/icons.ts"
import {
  A11Y_BASELINE_CSS,
  DESIGN_TOKENS_CSS,
  THEME_STORAGE_KEY,
  type ThemeMode,
} from "../ui/tokens.ts"
import { ensureSharedReaderBundle, linkOrCopyAsset } from "./cas.ts"
import {
  AGENTS_MD_FILE,
  ASSETS_JSON_FILE,
  DOCUMENTS_DIR_NAME,
  expandTilde,
  getAgentsMdPath,
  getAssetsJsonPath,
  getDocumentsDir,
  getSettingsJsonPath,
  getSharedAssetsDir,
  getUserConfigPath,
  HTDR_CONNECTOR_USERSCRIPT_NAME,
  HTDR_DATA_JS_FILE,
  HTDR_READER_BUNDLE_NAME,
  INDEX_HTML_FILE,
  SETTINGS_JSON_FILE,
  SHARED_ASSETS_DIR_NAME,
  VERSION,
  WELCOME_DOC_ID,
} from "./config.ts"
import { ensureDir, isNotFound } from "./fs_util.ts"
import { DEFAULT_SETTINGS, loadSettings, readSettingsSnapshot, saveSettings } from "./settings.ts"
import { serializeHtdrData, writeTextFileAtomic } from "./storage.ts"

export interface UserConfig {
  archiveDir?: string
}

export interface InitializeLibraryOptions {
  seedSample?: boolean
  saveGlobalPointer?: boolean
  theme?: ThemeMode
}

export interface InitResult {
  archiveDir: string
  initialized: boolean
  createdFiles: string[]
  sampleDocId: string | null
  sampleAvailable: boolean
}

export interface RenderInitPageOptions {
  archiveDir: string
  serverUrl?: string
  initialized: boolean
  sampleAvailable: boolean
  theme?: ThemeMode
}

/**
 * Reads the user-level pointer config (`~/.config/htdr/config.json`).
 */
export async function readUserConfig(): Promise<UserConfig> {
  const configPath = getUserConfigPath()
  try {
    const raw = await readFile(configPath, "utf8")
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed === "object" && parsed !== null) {
      return {
        archiveDir:
          typeof parsed.archiveDir === "string" && parsed.archiveDir.trim().length > 0
            ? expandTilde(parsed.archiveDir)
            : undefined,
      }
    }
    return {}
  } catch {
    return {}
  }
}

/**
 * Atomically saves the user-level pointer config (`~/.config/htdr/config.json`).
 */
export async function saveUserConfig(config: UserConfig): Promise<void> {
  const configPath = getUserConfigPath()
  await ensureDir(dirname(configPath))
  await writeTextFileAtomic(configPath, JSON.stringify(config, null, 2) + "\n")
}

/**
 * Recognizes the complete core layout produced by initialization, including legacy libraries.
 * File contents may be temporarily invalid while being edited; setup remains complete.
 */
export async function isLibraryInitialized(archiveDir: string): Promise<boolean> {
  const resolved = resolve(expandTilde(archiveDir))
  try {
    const [documents, settings, assets, reader] = await Promise.all([
      stat(join(resolved, DOCUMENTS_DIR_NAME)),
      stat(join(resolved, SETTINGS_JSON_FILE)),
      stat(getAssetsJsonPath(resolved)),
      stat(join(resolved, SHARED_ASSETS_DIR_NAME, HTDR_READER_BUNDLE_NAME)),
    ])
    return documents.isDirectory() && settings.isFile() && assets.isFile() && reader.isFile()
  } catch {
    return false
  }
}

/**
 * Checks whether the starter sample paper (`documents/htdr_welcome/index.html`) exists.
 */
export async function isSamplePaperPresent(archiveDir: string): Promise<boolean> {
  const resolved = resolve(expandTilde(archiveDir))
  try {
    const s = await stat(join(resolved, DOCUMENTS_DIR_NAME, WELCOME_DOC_ID, INDEX_HTML_FILE))
    return s.isFile()
  } catch {
    return false
  }
}

const WELCOME_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><text x="15" y="27" font-size="29" text-anchor="middle">📜</text></svg>`
const WELCOME_FAVICON_DATA_URL = `data:image/svg+xml,${encodeURIComponent(WELCOME_FAVICON_SVG)}`

const WELCOME_ARTICLE_INNER_HTML = `<header class="paper-header">
  <h1>Welcome to htdr</h1>
  <p class="paper-lead"><code>htdr</code> is a local-first tool for archiving and annotating HTML papers. This sample page demonstrates how reading, annotation, and storage work in your library.</p>
</header>

<section>
  <h2>1. Highlighting and Notes</h2>
  <p>Select any phrase or paragraph on this page to show the annotation popup. Click the highlighter icon or any color swatch to highlight, or click the speech bubble to attach a note (<code>Ctrl+Enter</code> to save, <code>Esc</code> to cancel).</p>
  <p>Click on any existing highlight in the text to inspect its note, switch its style, or delete it. You can also press number keys <code>1</code> through <code>5</code> while the selection toolbar is open to apply the corresponding annotation style directly.</p>
</section>

<section>
  <h2>2. Minimap and Sidebar</h2>
  <p>Along the right edge of the viewport, the minimap strip shows colored ticks at the vertical position of every highlight. Hover over a tick to preview the quoted passage, or click to scroll into view.</p>
  <p>Click the floating notebook button on the right edge to open the annotation drawer (drag its left edge to resize). From the drawer, you can filter quotes and notes or copy any annotation as Markdown (<code>&gt; quote</code> + note). Notice that the browser tab icon’s bookmark ribbon turns from yellow to green whenever a paper has annotations.</p>
</section>

<section>
  <h2>3. Library Folder Layout</h2>
  <p>Every archived paper lives in its own <code>documents/&lt;docId&gt;/</code> folder. The paper is captured in <code>index.html</code> and a companion <code>htdr-data.js</code> file stores metadata and annotations. Figures are stored in the <code>assets/</code> folder of each paper. Shared fonts and stylesheets are deduplicated in <code>shared_assets/</code> and hardlinked into each folder to save disk space. Every paper remains 100% portable offline, which can be opened directly as a read-only HTML file without htdr running. You can simply zip the paper folder to share it. A root <code>AGENTS.md</code> file is included to help AI agents navigate and query your library.</p>
</section>`

export const DEFAULT_LIBRARY_AGENTS_MD = `# htdr Library Guide for AI Agents

This is the library folder for \`htdr\`, a local-first tool for archiving and annotating HTML papers.

## Directory Structure
- \`documents/<docId>/index.html\`: Self-contained archived HTML paper.
- \`documents/<docId>/htdr-data.js\`: Paper metadata and W3C Web Annotations.
- \`documents/<docId>/assets/\` & \`shared_assets/\`: Paper-specific figures/assets and hardlinked shared assets (stylesheets, fonts, and \`htdr-reader.js\`) so each paper folder is 100% self-contained.
- \`settings.json\`: Library preferences and ingestion rules.
- \`shared_assets/\` & \`shared_assets/assets.json\`: Master deduplicated shared assets (hardlinked into each \`documents/<docId>/shared_assets/\`) and SHA-256 content-addressed shared asset index.

## Searching & Parsing \`htdr-data.js\`
Each \`documents/<docId>/htdr-data.js\` file has \`window.__HTDR_DATA__ =\` on line 1, followed by pretty-printed JSON from line 2 onward:
- **\`metadata\`:** \`{ id, title, authors, date, venue, sourceUrl, capturedAt }\`
- **\`annotations\`:** Array of W3C Web Annotations where highlighted text is in \`target..selector[]\` (\`type: "TextQuoteSelector"\` → \`exact\`) and user notes are in \`body[]\` (\`purpose: "commenting"\` → \`value\`).
- **Fast search:** Use your built-in grep/search tool across \`documents/*/htdr-data.js\` (for titles, authors, quotes, and notes) or \`documents/*/index.html\` (for full paper text).
- **Programmatic parsing:** Strip line 1 and parse as standard JSON in Node.js, Python, or \`jq\`.

## File Editing Guidelines
- **Do not edit htdr-managed files:** To preserve archival integrity, do not modify files and folders mentioned in "Directory Structure" section above, except for \`settings.json\` which may be edited when requested by the user (maintain valid JSON).
- **Extra files are allowed:** You are free to create companion files such as Markdown summaries, notes, or literature reviews (e.g., \`documents/<docId>/SUMMARY.md\`), as well as extending this \`AGENTS.md\`.
`

/**
 * Generates the HTML content for `documents/htdr_welcome/index.html`.
 */
export function buildWelcomeSampleHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Welcome to htdr</title>
  <link rel="icon" type="image/svg+xml" href="${WELCOME_FAVICON_DATA_URL}">
  <meta name="citation_title" content="Welcome to htdr" data-htdr-injected="true">
  <style>
${DESIGN_TOKENS_CSS}
    body {
      margin: 0;
      padding: 0;
      background: var(--htdr-bg-canvas);
      color: var(--htdr-text-primary);
      font-family: Georgia, "Times New Roman", serif;
      line-height: 1.7;
      font-size: 17px;
    }
    article {
      max-width: 680px;
      margin: 0 auto;
      padding: 40px 20px 80px;
      box-sizing: border-box;
    }
    .paper-header {
      border-bottom: 1px solid var(--htdr-border);
      padding-bottom: 20px;
      margin-bottom: 24px;
    }
    h1 {
      font-size: 26px;
      line-height: 1.3;
      margin: 0 0 12px;
    }
    .paper-lead {
      margin: 0;
      font-size: 16px;
      color: var(--htdr-text-muted);
    }
    h2 {
      font-family: var(--htdr-font-sans);
      font-size: 18px;
      margin: 28px 0 10px;
    }
    p {
      margin: 0 0 14px;
    }
    code {
      font-family: var(--htdr-font-mono);
      font-size: 0.88em;
      background: var(--htdr-bg-subtle);
      border: 1px solid var(--htdr-border);
      padding: 1px 5px;
      border-radius: var(--htdr-radius-sm);
    }
  </style>
</head>
<body>
  <article>${WELCOME_ARTICLE_INNER_HTML}</article>
  <script src="./htdr-data.js" data-htdr-injected="true"></script>
  <script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>
</body>
</html>
`
}

function createSampleAnnotation(
  articlePlainText: string,
  options: {
    id: string
    quote: string
    color: "yellow" | "green" | "blue" | "orange" | "purple"
    note?: string
    created: string
  },
): W3CAnnotation {
  const start = articlePlainText.indexOf(options.quote)
  if (start < 0) {
    throw new Error(`Sample quote not found in welcome text: "${options.quote}"`)
  }
  const end = start + options.quote.length
  const prefix = articlePlainText.slice(Math.max(0, start - 24), start)
  const suffix = articlePlainText.slice(end, Math.min(articlePlainText.length, end + 24))

  const bodies: Array<Record<string, unknown>> = [
    {
      id: `${options.id}-highlight`,
      annotation: options.id,
      type: "TextualBody",
      value: options.color,
      purpose: "highlighting",
    },
  ]

  if (options.note) {
    bodies.push({
      id: `${options.id}-comment`,
      annotation: options.id,
      type: "TextualBody",
      value: options.note,
      purpose: "commenting",
    })
  }

  return {
    "@context": "http://www.w3.org/ns/anno.jsonld",
    id: options.id,
    type: "Annotation",
    created: options.created,
    modified: options.created,
    target: {
      source: "index.html",
      selector: [
        {
          type: "TextQuoteSelector",
          exact: options.quote,
          prefix,
          suffix,
        },
        {
          type: "TextPositionSelector",
          start,
          end,
        },
      ],
    },
    body: bodies,
  }
}

/**
 * Builds the structured `HtdrData` object (metadata + 3 starter annotations) for `htdr_welcome`.
 */
export function buildWelcomeSampleData(capturedAt = new Date().toISOString()): HtdrData {
  const articlePlainText = WELCOME_ARTICLE_INNER_HTML.replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")

  const anno1 = createSampleAnnotation(articlePlainText, {
    id: "urn:uuid:htdr-welcome-sample-1",
    quote: "Select any phrase or paragraph on this page to show the annotation popup.",
    color: "yellow",
    note: "Try selecting any sentence on this page to create your own highlight or attach a note!",
    created: capturedAt,
  })

  const anno2 = createSampleAnnotation(articlePlainText, {
    id: "urn:uuid:htdr-welcome-sample-2",
    quote: "the minimap strip shows colored ticks at the vertical position of every highlight",
    color: "green",
    created: capturedAt,
  })

  const anno3 = createSampleAnnotation(articlePlainText, {
    id: "urn:uuid:htdr-welcome-sample-3",
    quote: "Every paper remains 100% portable offline",
    color: "blue",
    note: "Each paper can be opened in read-only mode directly from documents/<docId>/index.html even without htdr running.",
    created: capturedAt,
  })

  return {
    metadata: {
      id: WELCOME_DOC_ID,
      title: "Welcome to htdr",
      capturedAt,
    },
    annotations: [anno1, anno2, anno3],
  }
}

/**
 * Formats `htdr-data.js` for the welcome sample paper.
 */
export function buildWelcomeSampleDataJs(capturedAt = new Date().toISOString()): string {
  const data = buildWelcomeSampleData(capturedAt)
  return serializeHtdrData(data)
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch (err) {
    if (isNotFound(err)) return false
    return false
  }
}

/**
 * Idempotently initializes the htdr library directory structure and starter files:
 * - `documents/`
 * - `shared_assets/` (with `htdr-reader.js` and `assets.json`)
 * - `settings.json` (if missing)
 * - `AGENTS.md` (empty file if missing)
 * - `documents/htdr_welcome/` sample paper (if `documents/` is empty or `seedSample: true`)
 * - Saves `{ archiveDir }` pointer to `~/.config/htdr/config.json` (unless `saveGlobalPointer: false`)
 */
export async function initializeLibrary(
  archiveDir: string,
  options?: InitializeLibraryOptions,
): Promise<InitResult> {
  const targetDir = resolve(expandTilde(archiveDir))
  const createdFiles: string[] = []

  const docsDir = getDocumentsDir(targetDir)
  const sharedDir = getSharedAssetsDir(targetDir)

  await ensureDir(targetDir)
  await ensureDir(docsDir)
  await ensureDir(sharedDir)

  // 1. Ensure shared_assets/htdr-reader.js exists
  const readerExisted = await fileExists(join(sharedDir, HTDR_READER_BUNDLE_NAME))
  const masterReaderPath = await ensureSharedReaderBundle(targetDir, true)
  if (!readerExisted) {
    createdFiles.push(`${SHARED_ASSETS_DIR_NAME}/${HTDR_READER_BUNDLE_NAME}`)
  }

  // 2. settings.json (preserve if already exists)
  const settingsPath = getSettingsJsonPath(targetDir)
  if (!(await fileExists(settingsPath))) {
    const initialSettings = options?.theme
      ? { ...DEFAULT_SETTINGS, theme: options.theme }
      : DEFAULT_SETTINGS
    await saveSettings(targetDir, initialSettings)
    createdFiles.push(SETTINGS_JSON_FILE)
  } else if (options?.theme) {
    const snapshot = await readSettingsSnapshot(targetDir)
    if (!snapshot.warning && snapshot.settings.theme !== options.theme) {
      snapshot.settings.theme = options.theme
      await saveSettings(targetDir, snapshot.settings, snapshot.revision)
    }
  }

  // 3. shared_assets/assets.json (preserve if already exists)
  const assetsPath = getAssetsJsonPath(targetDir)
  if (!(await fileExists(assetsPath))) {
    await writeTextFileAtomic(assetsPath, "{}\n")
    createdFiles.push(`${SHARED_ASSETS_DIR_NAME}/${ASSETS_JSON_FILE}`)
  }

  // 4. AGENTS.md (populate starter guide if missing, preserve if already exists)
  const agentsMdPath = getAgentsMdPath(targetDir)
  if (!(await fileExists(agentsMdPath))) {
    await writeTextFileAtomic(agentsMdPath, DEFAULT_LIBRARY_AGENTS_MD)
    createdFiles.push(AGENTS_MD_FILE)
  }

  // 5. Starter sample paper (`documents/htdr_welcome/`)
  const shouldSeedSample = options?.seedSample ?? true
  let sampleDocId: string | null = null

  const welcomeDir = join(docsDir, WELCOME_DOC_ID)
  const welcomeIndex = join(welcomeDir, INDEX_HTML_FILE)
  const welcomeExists = await fileExists(welcomeIndex)

  if (welcomeExists) {
    sampleDocId = WELCOME_DOC_ID
  } else if (shouldSeedSample) {
    // Check if documents/ has any existing non-hidden document folders
    let hasExistingDocs = false
    try {
      const entries = await readdir(docsDir, { withFileTypes: true })
      hasExistingDocs = entries.some((e) => e.isDirectory() && !e.name.startsWith("."))
    } catch {
      hasExistingDocs = false
    }

    if (!hasExistingDocs || options?.seedSample === true) {
      const welcomeSharedDir = join(welcomeDir, "shared_assets")
      await ensureDir(welcomeSharedDir)

      await writeTextFileAtomic(welcomeIndex, buildWelcomeSampleHtml())
      await writeTextFileAtomic(join(welcomeDir, HTDR_DATA_JS_FILE), buildWelcomeSampleDataJs())
      await linkOrCopyAsset(masterReaderPath, join(welcomeSharedDir, HTDR_READER_BUNDLE_NAME))

      createdFiles.push(`${DOCUMENTS_DIR_NAME}/${WELCOME_DOC_ID}/${INDEX_HTML_FILE}`)
      createdFiles.push(`${DOCUMENTS_DIR_NAME}/${WELCOME_DOC_ID}/${HTDR_DATA_JS_FILE}`)
      sampleDocId = WELCOME_DOC_ID
    }
  }

  if (!(await isLibraryInitialized(targetDir))) {
    throw new Error(
      "Library setup is incomplete. Check that settings.json, assets.json, and the shared reader are files, and documents is a directory.",
    )
  }

  // 6. Save global pointer config (`~/.config/htdr/config.json`)
  if (options?.saveGlobalPointer !== false) {
    try {
      await saveUserConfig({ archiveDir: targetDir })
    } catch {
      // ignore if config dir is read-only
    }
  }

  const sampleAvailable = await isSamplePaperPresent(targetDir)

  return {
    archiveDir: targetDir,
    initialized: true,
    createdFiles,
    sampleDocId: sampleAvailable ? WELCOME_DOC_ID : sampleDocId,
    sampleAvailable,
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * Renders the standalone `/init` onboarding & setup web page using the shared `src/ui/` design system.
 */
export async function renderInitPageHtml(options: RenderInitPageOptions): Promise<string> {
  const settings = await loadSettings(options.archiveDir)
  const theme = options.theme ?? settings.theme ?? "system"
  const htmlThemeAttr =
    theme === "light" || theme === "dark" ? ` data-theme="${escapeHtml(theme)}"` : ""

  const faviconDataUrl = getHtdrFaviconDataUrl("init")
  const safeArchiveDir = escapeHtml(options.archiveDir)
  const userscriptPath = `/static/${HTDR_CONNECTOR_USERSCRIPT_NAME}`
  const sampleReadPath = `/read/${WELCOME_DOC_ID}/`

  return `<!DOCTYPE html>
<html lang="en"${htmlThemeAttr}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(HTDR_PAGE_TITLES.init)}</title>
  <link rel="icon" type="image/svg+xml" href="${faviconDataUrl}">
  <style>
${DESIGN_TOKENS_CSS}
${A11Y_BASELINE_CSS}

body {
  margin: 0;
  padding: 0;
  background: var(--htdr-bg-canvas);
  color: var(--htdr-text-primary);
  font-family: var(--htdr-font-sans);
  font-size: var(--htdr-font-size-base);
  line-height: var(--htdr-line-height-base);
  min-height: 100vh;
}

.htdr-page-shell {
  max-width: 680px;
  margin: 0 auto;
  padding: 32px 20px 80px;
}

/* Header */
.htdr-app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 16px;
  margin-bottom: 28px;
  border-bottom: 1px solid var(--htdr-border);
}

.htdr-brand-group {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.htdr-brand-title {
  font-size: var(--htdr-font-size-xl);
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--htdr-text-primary);
}

.htdr-version-text {
  font-family: var(--htdr-font-mono);
  font-size: var(--htdr-font-size-xs);
  color: var(--htdr-text-dim);
}

.htdr-mono-code {
  font-family: var(--htdr-font-mono);
  font-size: var(--htdr-font-size-code);
  background: var(--htdr-bg-subtle);
  color: var(--htdr-text-primary);
  padding: 2px 6px;
  border-radius: var(--htdr-radius-sm);
  border: 1px solid var(--htdr-border);
}

/* Natural Sections with Separator */
.htdr-section {
  padding-bottom: 28px;
  margin-bottom: 28px;
  border-bottom: 1px solid var(--htdr-border);
}

.htdr-section:last-of-type {
  border-bottom: none;
  padding-bottom: 0;
  margin-bottom: 0;
}

.htdr-section-title {
  font-size: var(--htdr-font-size-md);
  font-weight: 600;
  margin: 0 0 6px;
  color: var(--htdr-text-primary);
}

.htdr-section-desc {
  color: var(--htdr-text-muted);
  margin: 0 0 14px;
  font-size: var(--htdr-font-size-base);
  line-height: var(--htdr-line-height-base);
}

/* Standardized Form Control Heights */
.htdr-btn,
.htdr-input {
  height: 32px;
  box-sizing: border-box;
}

.htdr-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: var(--htdr-font-size-sm);
}

.htdr-btn:disabled,
.htdr-btn[disabled],
.htdr-btn[aria-disabled="true"],
.htdr-btn.htdr-btn-disabled {
  opacity: 0.55;
  cursor: not-allowed;
  pointer-events: none;
}

/* Folder Picker Row */
.htdr-folder-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.htdr-folder-input {
  flex: 1 1 280px;
  font-family: var(--htdr-font-mono);
  font-size: var(--htdr-font-size-sm);
}

.htdr-init-feedback {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--htdr-font-size-sm);
}

.htdr-status-text-ready {
  color: var(--htdr-status-success);
  font-weight: 500;
}

.htdr-status-text-pending {
  color: var(--htdr-text-dim);
}

/* Instructions List */
.htdr-steps-list {
  margin: 0 0 16px;
  padding-left: 20px;
  color: var(--htdr-text-primary);
  font-size: var(--htdr-font-size-base);
  line-height: var(--htdr-line-height-relaxed);
}

.htdr-steps-list li {
  margin-bottom: 6px;
}

.htdr-steps-list a,
.htdr-section-desc a {
  color: var(--htdr-link);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.htdr-cta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
  </style>
</head>
<body>
  <div class="htdr-page-shell">
    <header class="htdr-app-header">
      <div class="htdr-brand-group">
        <span class="htdr-brand-title">htdr</span>
        <span class="htdr-version-text">v${escapeHtml(VERSION)}</span>
      </div>
      ${renderThemeToggleHtml({ currentTheme: theme })}
    </header>

    <main>
      <!-- 1. Library Folder Setup -->
      <section class="htdr-section" aria-labelledby="htdr-step-folder">
        <h2 class="htdr-section-title" id="htdr-step-folder">1. Library folder</h2>
        <p class="htdr-section-desc">
          Select where to store your papers and annotations.
        </p>

        <div class="htdr-folder-row">
          <input
            id="htdr-archive-dir-input"
            type="text"
            class="htdr-input htdr-folder-input"
            value="${safeArchiveDir}"
            aria-label="Library folder path"
            placeholder="/path/to/htdr-library"
            spellcheck="false"
          />
          <button type="button" id="htdr-browse-btn" class="htdr-btn htdr-btn-secondary" title="Choose folder using native file dialog">
            ${FOLDER_SEARCH_ICON_SVG}
            Browse…
          </button>
          <button
            type="button"
            id="htdr-init-btn"
            class="htdr-btn ${options.initialized ? "htdr-btn-secondary" : "htdr-btn-primary"}"
          >
            ${CHECK_ICON_SVG}
            <span id="htdr-init-btn-label">${options.initialized ? "Confirm" : "Initialize"}</span>
          </button>
        </div>

        <div
          id="htdr-init-feedback"
          class="htdr-init-feedback"
          data-state="${options.initialized ? "ready" : "pending"}"
          role="status"
          aria-live="polite"
        >
          <span id="htdr-init-status-text" class="${options.initialized ? "htdr-status-text-ready" : "htdr-status-text-pending"}">
            ${
              options.initialized
                ? `✓ Library initialized at ${safeArchiveDir}`
                : "Click “Initialize” to create the folder structure, starter files, and sample paper."
            }
          </span>
          <button
            type="button"
            id="htdr-open-folder-btn"
            class="htdr-btn htdr-btn-secondary"
            ${options.initialized ? "" : "hidden"}
          >
            ${FOLDER_OPEN_ICON_SVG}
            Open Folder
          </button>
        </div>
      </section>

      <!-- 2. Browser Connector Userscript -->
      <section class="htdr-section" aria-labelledby="htdr-step-connector">
        <h2 class="htdr-section-title" id="htdr-step-connector">
          2. Install browser connector userscript
        </h2>
        <p class="htdr-section-desc">
          The connector userscript captures papers from your browser and sends them to your library in 1 click.
        </p>

        <ol class="htdr-steps-list">
          <li>
            Install a userscript manager browser extension such as
            <a href="https://violentmonkey.github.io/get-it/" target="_blank" rel="noopener noreferrer">Violentmonkey</a>
            or
            <a href="https://www.tampermonkey.net/" target="_blank" rel="noopener noreferrer">Tampermonkey</a>.
          </li>
          <li>
            Click <strong>Install Connector Userscript</strong> below — your userscript manager will automatically open an installation prompt for <code class="htdr-mono-code">${escapeHtml(HTDR_CONNECTOR_USERSCRIPT_NAME)}</code>.
          </li>
        </ol>

        <div class="htdr-cta-row">
          <a
            id="htdr-install-userscript-link"
            href="${userscriptPath}"
            class="htdr-btn htdr-btn-primary"
          >
            ${DOWNLOAD_ICON_SVG}
            Install Connector Userscript
          </a>
        </div>
      </section>

      <!-- 3. Try Sample Paper Immediately -->
      <section class="htdr-section" aria-labelledby="htdr-step-sample">
        <h2 class="htdr-section-title" id="htdr-step-sample">
          3. Try annotation immediately
        </h2>
        <p class="htdr-section-desc">
          Your library includes a starter HTML sample paper <code class="htdr-mono-code">${escapeHtml(WELCOME_DOC_ID)}</code> with pre-populated highlights and notes so you can try text selection, annotation styles, the minimap, and the annotation drawer right away.
        </p>

        <div class="htdr-cta-row">
          <a
            id="htdr-sample-btn"
            href="${sampleReadPath}"
            target="_blank"
            rel="noopener noreferrer"
            class="htdr-btn htdr-btn-secondary${options.initialized ? "" : " htdr-btn-disabled"}"${options.initialized ? "" : ' aria-disabled="true" disabled tabindex="-1"'}
          >
            ${SCROLL_TEXT_ICON_SVG}
            Open Sample Paper
          </a>
        </div>
      </section>

      <!-- 4. Capture Web Papers -->
      <section class="htdr-section" aria-labelledby="htdr-step-capture">
        <h2 class="htdr-section-title" id="htdr-step-capture">
          4. Capture web papers
        </h2>
        <p class="htdr-section-desc">
          Navigate to any web paper or article. The htdr connector displays a floating <strong>Save</strong> button in the bottom-right corner — click it to capture the page into your library.
        </p>
        <p class="htdr-section-desc">
          Try capturing a real arXiv HTML paper:
          <br>
          <a href="https://arxiv.org/html/2402.08954v1" target="_blank" rel="noopener noreferrer">
            HTML papers on arXiv — why it is important, and how we made it happen
          </a>
        </p>
        <div class="htdr-cta-row">
          <a
            href="https://arxiv.org/html/2402.08954v1"
            target="_blank"
            rel="noopener noreferrer"
            class="htdr-btn htdr-btn-secondary"
          >
            ${SQUARE_ARROW_OUT_UP_RIGHT_ICON_SVG}
            Open Example
          </a>
        </div>
      </section>

      <!-- 5. Explore Library -->
      <section class="htdr-section" aria-labelledby="htdr-step-library">
        <h2 class="htdr-section-title" id="htdr-step-library">
          5. Explore your library
        </h2>
        <p class="htdr-section-desc">
          Browse your archived collection, search titles and authors, and revisit saved notes anytime.
        </p>
        <div class="htdr-cta-row">
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            class="htdr-btn htdr-btn-secondary"
          >
            ${BOOK_OPEN_TEXT_ICON_SVG}
            Go to Library
          </a>
        </div>
      </section>
    </main>
  </div>

  <script>
    (function () {
      const dirInput = document.getElementById("htdr-archive-dir-input");
      const browseBtn = document.getElementById("htdr-browse-btn");
      const initBtn = document.getElementById("htdr-init-btn");
      const initBtnLabel = document.getElementById("htdr-init-btn-label");
      const feedbackBox = document.getElementById("htdr-init-feedback");
      const statusText = document.getElementById("htdr-init-status-text");
      const openFolderBtn = document.getElementById("htdr-open-folder-btn");
      const sampleBtn = document.getElementById("htdr-sample-btn");

      let isInitialized = ${options.initialized ? "true" : "false"};
      let activeArchiveDir = ${JSON.stringify(options.archiveDir)};
      let currentTheme = ${JSON.stringify(theme)};

      function applyTheme(mode) {
        currentTheme = mode;
        if (mode === "light" || mode === "dark") {
          document.documentElement.setAttribute("data-theme", mode);
        } else {
          document.documentElement.removeAttribute("data-theme");
        }
        document.querySelectorAll(".htdr-theme-btn").forEach(function (btn) {
          const isMatch = btn.getAttribute("data-theme-val") === mode;
          btn.classList.toggle("active", isMatch);
          btn.setAttribute("aria-checked", isMatch ? "true" : "false");
        });
        try {
          localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, mode);
        } catch {
          // ignore
        }
      }

      try {
        const savedTheme = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
        if (
          !isInitialized && savedTheme &&
          (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") &&
          savedTheme !== currentTheme
        ) {
          applyTheme(savedTheme);
        }
      } catch {
        // ignore
      }

      let settingsEvents;
      function connectThemeSettings() {
        if (!isInitialized || settingsEvents || typeof EventSource === "undefined") return;
        settingsEvents = new EventSource("/api/settings/events");
        settingsEvents.addEventListener("settings", function (event) {
          try {
            const snapshot = JSON.parse(event.data);
            applyTheme(snapshot.settings.theme);
          } catch { /* reconnect will refresh settings */ }
        });
      }
      connectThemeSettings();

      document.querySelectorAll(".htdr-theme-btn").forEach(function (btn) {
        btn.addEventListener("click", async function () {
          const mode = btn.getAttribute("data-theme-val");
          if (!mode) return;
          applyTheme(mode);
          if (isInitialized) {
            try {
              await fetch("/api/init/theme", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ theme: mode, archiveDir: activeArchiveDir }),
              });
            } catch {
              // ignore
            }
          }
        });
      });

      function setStatus(state, message, showOpenBtn) {
        if (feedbackBox) feedbackBox.setAttribute("data-state", state);
        if (statusText) {
          statusText.textContent = message;
          statusText.className = state === "ready" ? "htdr-status-text-ready" : "htdr-status-text-pending";
        }
        if (openFolderBtn) {
          if (showOpenBtn) {
            openFolderBtn.removeAttribute("hidden");
          } else {
            openFolderBtn.setAttribute("hidden", "");
          }
        }
      }

      function normalizePath(p) {
        return (p || "").trim().replace(/[/]+$/, "") || "/";
      }

      async function performInit(seedSample) {
        const targetDir = dirInput ? dirInput.value.trim() : "";
        if (!targetDir) {
          setStatus("error", "Please enter a valid library folder path.", false);
          return null;
        }
        if (initBtn) initBtn.disabled = true;
        setStatus("pending", "Initializing library folder…", false);
        try {
          const bodyPayload = {
            archiveDir: targetDir,
            theme: currentTheme,
          };
          if (typeof seedSample === "boolean") {
            bodyPayload.seedSample = seedSample;
          }
          const res = await fetch("/api/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyPayload),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            setStatus("error", data.error || "Failed to initialize library folder.", false);
            return null;
          }
          isInitialized = true;
          connectThemeSettings();
          activeArchiveDir = data.archiveDir;
          if (dirInput) dirInput.value = data.archiveDir;
          if (initBtnLabel) initBtnLabel.textContent = "Confirm";
          if (initBtn) {
            initBtn.classList.remove("htdr-btn-primary");
            initBtn.classList.add("htdr-btn-secondary");
          }
          if (sampleBtn) {
            sampleBtn.removeAttribute("aria-disabled");
            sampleBtn.removeAttribute("disabled");
            sampleBtn.removeAttribute("tabindex");
            sampleBtn.classList.remove("htdr-btn-disabled");
          }
          setStatus("ready", "✓ Library initialized at " + data.archiveDir, true);
          return data;
        } catch (err) {
          setStatus("error", "Network error while initializing library.", false);
          return null;
        } finally {
          if (initBtn) initBtn.disabled = false;
        }
      }

      if (initBtn) {
        initBtn.addEventListener("click", function () {
          void performInit();
        });
      }

      if (dirInput) {
        dirInput.addEventListener("input", function () {
          const currentVal = dirInput.value.trim();
          const matchesActive = normalizePath(currentVal) === normalizePath(activeArchiveDir);
          if (matchesActive && isInitialized) {
            if (initBtn) {
              initBtn.classList.remove("htdr-btn-primary");
              initBtn.classList.add("htdr-btn-secondary");
            }
            if (initBtnLabel) initBtnLabel.textContent = "Confirm";
            if (sampleBtn) {
              sampleBtn.removeAttribute("aria-disabled");
              sampleBtn.removeAttribute("disabled");
              sampleBtn.removeAttribute("tabindex");
              sampleBtn.classList.remove("htdr-btn-disabled");
            }
          } else {
            if (initBtn) {
              initBtn.classList.remove("htdr-btn-secondary");
              initBtn.classList.add("htdr-btn-primary");
            }
            if (initBtnLabel) {
              initBtnLabel.textContent = isInitialized ? "Confirm" : "Initialize";
            }
            if (sampleBtn) {
              sampleBtn.setAttribute("aria-disabled", "true");
              sampleBtn.setAttribute("disabled", "");
              sampleBtn.setAttribute("tabindex", "-1");
              sampleBtn.classList.add("htdr-btn-disabled");
            }
          }
        });

        dirInput.addEventListener("keydown", function (e) {
          if (e.key === "Enter") {
            e.preventDefault();
            void performInit();
          }
        });
      }

      if (browseBtn) {
        browseBtn.addEventListener("click", async function () {
          browseBtn.disabled = true;
          try {
            const currentVal = dirInput ? dirInput.value.trim() : activeArchiveDir;
            const res = await fetch("/api/init/pick-folder", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ initialDir: currentVal }),
            });
            const data = await res.json();
            if (data.ok && data.path && dirInput) {
              dirInput.value = data.path;
              dirInput.dispatchEvent(new Event("input"));
              dirInput.focus();
            } else if (data.unsupported) {
              setStatus("pending", data.error || "Native file dialog unavailable; please type the folder path above.", isInitialized);
              if (dirInput) dirInput.focus();
            }
          } catch {
            if (dirInput) dirInput.focus();
          } finally {
            browseBtn.disabled = false;
          }
        });
      }

      if (openFolderBtn) {
        openFolderBtn.addEventListener("click", async function () {
          await fetch("/api/init/open-folder", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ archiveDir: activeArchiveDir }),
          });
        });
      }

      if (sampleBtn) {
        sampleBtn.addEventListener("click", function (e) {
          const inputDir = dirInput ? dirInput.value.trim() : activeArchiveDir;
          if (
            !isInitialized ||
            sampleBtn.getAttribute("aria-disabled") === "true" ||
            (inputDir && normalizePath(inputDir) !== normalizePath(activeArchiveDir))
          ) {
            e.preventDefault();
            return;
          }
        });
      }
    })();
  </script>
</body>
</html>`
}
