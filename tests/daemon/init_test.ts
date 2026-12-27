import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer as createHttpServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import {
  AGENTS_MD_FILE,
  ASSETS_JSON_FILE,
  expandTilde,
  getDefaultArchiveDir,
  SETTINGS_JSON_FILE,
  WELCOME_DOC_ID,
} from "../../src/daemon/config.ts"
import {
  buildWelcomeSampleData,
  buildWelcomeSampleHtml,
  initializeLibrary,
  isLibraryInitialized,
  isSamplePaperPresent,
  readUserConfig,
} from "../../src/daemon/init.ts"
import { parseCliArgs, runCli } from "../../src/daemon/main.ts"
import { createApp } from "../../src/daemon/server.ts"
import { loadSettings } from "../../src/daemon/settings.ts"
import { buildPowerShellPickScript } from "../../src/daemon/fs_util.ts"

test("init - expandTilde expands ~ using HOME", () => {
  const originalHome = process.env.HOME
  try {
    process.env.HOME = "/home/testuser"
    expect(expandTilde("~")).toStrictEqual("/home/testuser")
    expect(expandTilde("~/my-papers")).toStrictEqual(join("/home/testuser", "my-papers"))
    expect(expandTilde("/abs/path")).toStrictEqual("/abs/path")
  } finally {
    if (originalHome !== undefined) {
      process.env.HOME = originalHome
    } else {
      delete process.env.HOME
    }
  }
})

test("init - initializeLibrary creates subfolders, AGENTS.md, settings.json, assets.json, and sample paper", async () => {
  const baseTmp = await mkdtemp(join(tmpdir(), "htdr-init-"))
  const targetLib = join(baseTmp, "my-htdr-library")
  const configDir = join(baseTmp, "config")
  const originalConfigDir = process.env.HTDR_CONFIG_DIR

  try {
    process.env.HTDR_CONFIG_DIR = configDir

    // 1. Before initialization, targetLib does not exist
    expect(await isLibraryInitialized(targetLib)).toStrictEqual(false)
    expect(await isSamplePaperPresent(targetLib)).toStrictEqual(false)

    // 2. Initialize library
    const res = await initializeLibrary(targetLib)
    expect(res.initialized).toStrictEqual(true)
    expect(res.archiveDir).toStrictEqual(targetLib)
    expect(res.sampleDocId).toStrictEqual(WELCOME_DOC_ID)
    expect(res.sampleAvailable).toStrictEqual(true)

    expect(await isLibraryInitialized(targetLib)).toStrictEqual(true)
    expect(await isSamplePaperPresent(targetLib)).toStrictEqual(true)

    // 3. Verify AGENTS.md exists and contains library structure & parsing guide
    const agentsMd = await readFile(join(targetLib, AGENTS_MD_FILE), "utf8")
    expect(agentsMd).toContain("# htdr Library Guide for AI Agents")
    expect(agentsMd).toContain("documents/<docId>/htdr-data.js")
    expect(agentsMd).toContain("window.__HTDR_DATA__ =")
    expect(agentsMd).toContain("## File Editing Guidelines")
    expect(agentsMd).toContain("Do not edit htdr-managed files")
    expect(agentsMd).toContain("settings.json")

    // 4. Verify settings.json and assets.json exist and are valid JSON
    const settingsRaw = await readFile(join(targetLib, SETTINGS_JSON_FILE), "utf8")
    const settings = JSON.parse(settingsRaw) as { theme?: string }
    expect(settings.theme).toStrictEqual("system")

    const assetsRaw = await readFile(join(targetLib, "shared_assets", ASSETS_JSON_FILE), "utf8")
    expect(JSON.parse(assetsRaw)).toStrictEqual({})

    // 5. Verify shared_assets/htdr-reader.js and sample paper shared_assets/htdr-reader.js
    const masterReaderStat = await stat(join(targetLib, "shared_assets", "htdr-reader.js"))
    expect(masterReaderStat.isFile()).toStrictEqual(true)

    const sampleDir = join(targetLib, "documents", WELCOME_DOC_ID)
    const sampleReaderStat = await stat(join(sampleDir, "shared_assets", "htdr-reader.js"))
    expect(sampleReaderStat.isFile()).toStrictEqual(true)

    // 6. Verify sample paper index.html and htdr-data.js (tail -n +2 valid JSON + exact quote offsets)
    const sampleHtml = await readFile(join(sampleDir, "index.html"), "utf8")
    expect(sampleHtml).toContain("Welcome to htdr")
    expect(sampleHtml).toContain('<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,')
    expect(sampleHtml).toContain(encodeURIComponent("📜"))
    expect(sampleHtml).toContain("background: var(--htdr-bg-canvas);")
    expect(sampleHtml).not.toContain("background: var(--htdr-bg-surface);")
    expect(sampleHtml).not.toContain("paper-venue")
    expect(sampleHtml).not.toContain("paper-authors")
    expect(sampleHtml).not.toContain('class="abstract"')
    expect(sampleHtml).toContain('./htdr-data.js"')
    expect(sampleHtml).toContain('./shared_assets/htdr-reader.js"')

    const sampleDataJs = await readFile(join(sampleDir, "htdr-data.js"), "utf8")
    const lines = sampleDataJs.split("\n")
    expect(lines[0]).toStrictEqual("window.__HTDR_DATA__ =")
    const parsedData = JSON.parse(lines.slice(1).join("\n")) as {
      metadata: { id: string; title: string }
      annotations: Array<{
        id: string
        target: {
          selector: Array<{
            type: string
            exact?: string
            start?: number
            end?: number
          }>
        }
      }>
    }
    expect(parsedData.metadata.id).toStrictEqual(WELCOME_DOC_ID)
    expect(parsedData.annotations.length).toStrictEqual(3)

    // Verify TextPositionSelector start/end match exact quote inside <article>
    const articleMatch = sampleHtml.match(/<article>([\s\S]*?)<\/article>/)
    expect(articleMatch).not.toBeNull()
    const articlePlain = articleMatch![1]
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")

    for (const anno of parsedData.annotations) {
      const quoteSel = anno.target.selector.find((s) => s.type === "TextQuoteSelector")!
      const posSel = anno.target.selector.find((s) => s.type === "TextPositionSelector")!
      expect(articlePlain.slice(posSel.start, posSel.end)).toStrictEqual(quoteSel.exact)
    }

    // 7. Verify global pointer config saved to HTDR_CONFIG_DIR/config.json
    const userCfg = await readUserConfig()
    expect(userCfg.libraryDir).toStrictEqual(targetLib)
    expect(getDefaultArchiveDir()).toStrictEqual(targetLib)

    // 8. Verify idempotency: custom edits to AGENTS.md and settings.json are preserved on re-init
    await writeFile(join(targetLib, AGENTS_MD_FILE), "# Custom Agent Rules\n", "utf8")
    await writeFile(join(targetLib, SETTINGS_JSON_FILE), '{"theme":"dark"}\n', "utf8")

    const secondRes = await initializeLibrary(targetLib)
    expect(secondRes.createdFiles).toStrictEqual([])
    expect(await readFile(join(targetLib, AGENTS_MD_FILE), "utf8")).toStrictEqual(
      "# Custom Agent Rules\n",
    )
    expect(await readFile(join(targetLib, SETTINGS_JSON_FILE), "utf8")).toStrictEqual(
      '{"theme":"dark"}\n',
    )
  } finally {
    if (originalConfigDir !== undefined) {
      process.env.HTDR_CONFIG_DIR = originalConfigDir
    } else {
      delete process.env.HTDR_CONFIG_DIR
    }
    await rm(baseTmp, { recursive: true, force: true })
  }
})

test("init - GET /init does not write to disk before confirmation, and POST /api/init initializes and switches directory", async () => {
  const baseTmp = await mkdtemp(join(tmpdir(), "htdr-init-api-"))
  const initialCandidateDir = join(baseTmp, "default-uncreated")
  const chosenCustomDir = join(baseTmp, "custom-chosen-library")
  const configDir = join(baseTmp, "config")
  const originalConfigDir = process.env.HTDR_CONFIG_DIR

  try {
    process.env.HTDR_CONFIG_DIR = configDir

    const openedFolders: string[] = []
    const app = createApp({
      archiveDir: initialCandidateDir,
      host: "127.0.0.1",
      port: 23742,
      openFolder: async (folder) => {
        openedFolders.push(folder)
        return true
      },
      pickFolder: async () => ({
        path: chosenCustomDir,
        cancelled: false,
      }),
    })

    // 1. Visiting GET /init and GET /api/init/status does NOT create initialCandidateDir on disk
    const pageRes = await app.request("http://127.0.0.1:23742/init")
    expect(pageRes.status).toStrictEqual(200)
    const html = await pageRes.text()
    expect(html).toContain("<title>htdr: init</title>")
    expect(html).toContain('id="htdr-archive-dir-input"')
    expect(html).toContain('id="htdr-browse-btn"')
    expect(html).toContain('id="htdr-install-userscript-link"')
    expect(html).toContain("/static/htdr-connector.user.js")
    expect(html).toContain('id="htdr-sample-btn"')
    expect(html).toContain("/read/htdr_welcome/")
    expect(html).toContain("htdr-theme-slider")
    expect(html).toContain('data-theme-val="light"')
    expect(html).toContain('data-theme-val="system"')
    expect(html).toContain('data-theme-val="dark"')
    expect(html).toContain('title="Light theme"')
    expect(html).toContain('title="System theme"')
    expect(html).toContain('title="Dark theme"')
    expect(html).toContain('aria-label="Light theme"')
    expect(html).toContain('aria-label="System theme"')
    expect(html).toContain('aria-label="Dark theme"')
    expect(html).toContain("4. Capture web papers")
    expect(html).toContain("5. Explore your library")
    // Optional steps 3 & 5 use secondary button styling (no accent color) and open in new tab; sample button is disabled when uninitialized
    expect(html).toContain('id="htdr-sample-btn"')
    expect(html).toContain(
      'href="/read/htdr_welcome/"\n            target="_blank"\n            rel="noopener noreferrer"\n            class="htdr-btn htdr-btn-secondary htdr-btn-disabled" aria-disabled="true" disabled tabindex="-1"',
    )
    expect(html).toContain(
      '<a\n            href="/"\n            target="_blank"\n            rel="noopener noreferrer"\n            class="htdr-btn htdr-btn-secondary"',
    )
    // Refined icons: scroll-text for sample paper, book-open-text for Go to library, folder-search for browse, square-arrow-out-up-right for link
    expect(html).toContain("M15 12h-5") // scroll-text path
    expect(html).toContain("M16 12h2") // book-open-text path
    expect(html).toContain('cx="18" cy="18"') // folder-search path
    expect(html).toContain("m21 3-9 9") // square-arrow-out-up-right path
    // Real example paper in sec 4
    expect(html).toContain("https://arxiv.org/html/2402.08954v1")
    expect(html).toContain("HTML papers on arXiv")
    // Header does not include settings button
    expect(html).not.toContain('href="/settings"')
    // When uninitialized, confirm/init button is primary
    expect(html).toContain('id="htdr-init-btn"')
    expect(html).toContain('class="htdr-btn htdr-btn-primary"')
    expect(html).toContain('id="htdr-init-btn-label">Initialize</span>')

    // Verify initialized page demotes confirm button to htdr-btn-secondary
    const { renderInitPageHtml } = await import("../../src/daemon/init.ts")
    const htmlInit = await renderInitPageHtml({
      archiveDir: initialCandidateDir,
      serverUrl: "http://127.0.0.1:23742",
      initialized: true,
      sampleAvailable: true,
    })
    expect(htmlInit).toContain('id="htdr-init-btn"')
    expect(htmlInit).toContain('class="htdr-btn htdr-btn-secondary"')
    expect(htmlInit).toContain('id="htdr-init-btn-label">Confirm</span>')
    expect(htmlInit).toContain(
      'id="htdr-sample-btn"\n            href="/read/htdr_welcome/"\n            target="_blank"\n            rel="noopener noreferrer"\n            class="htdr-btn htdr-btn-secondary"\n          >',
    )
    expect(htmlInit).not.toContain('class="htdr-btn htdr-btn-secondary htdr-btn-disabled"')

    expect(await isLibraryInitialized(initialCandidateDir)).toStrictEqual(false)
    await expect(stat(initialCandidateDir)).rejects.toThrow()

    const statusBefore = await app.request("http://127.0.0.1:23742/api/init/status")
    expect(statusBefore.status).toStrictEqual(200)
    const statusBeforeJson = (await statusBefore.json()) as {
      initialized: boolean
      archiveDir: string
      sampleAvailable: boolean
    }
    expect(statusBeforeJson.initialized).toStrictEqual(false)
    expect(statusBeforeJson.sampleAvailable).toStrictEqual(false)
    expect(statusBeforeJson.archiveDir).toStrictEqual(initialCandidateDir)

    // 2. Test folder picker endpoint (POST /api/init/pick-folder)
    const pickRes = await app.request("http://127.0.0.1:23742/api/init/pick-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initialDir: initialCandidateDir }),
    })
    expect(pickRes.status).toStrictEqual(200)
    const pickData = (await pickRes.json()) as { ok: boolean; path: string; cancelled: boolean }
    expect(pickData.ok).toStrictEqual(true)
    expect(pickData.path).toStrictEqual(chosenCustomDir)
    expect(pickData.cancelled).toStrictEqual(false)

    // 3. Confirm initialization with chosenCustomDir (POST /api/init)
    const initRes = await app.request("http://127.0.0.1:23742/api/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archiveDir: chosenCustomDir }),
    })
    expect(initRes.status).toStrictEqual(200)
    const initData = (await initRes.json()) as {
      ok: boolean
      archiveDir: string
      initialized: boolean
      sampleDocId: string
      sampleAvailable: boolean
      sampleUrl: string
    }
    expect(initData.ok).toStrictEqual(true)
    expect(initData.archiveDir).toStrictEqual(chosenCustomDir)
    expect(initData.initialized).toStrictEqual(true)
    expect(initData.sampleDocId).toStrictEqual(WELCOME_DOC_ID)
    expect(initData.sampleAvailable).toStrictEqual(true)
    expect(initData.sampleUrl).toStrictEqual("/read/htdr_welcome/")

    // initialCandidateDir was NEVER created on disk!
    await expect(stat(initialCandidateDir)).rejects.toThrow()
    // chosenCustomDir IS created and initialized!
    expect(await isLibraryInitialized(chosenCustomDir)).toStrictEqual(true)

    // 4. Verify live server switched its active archiveDir to chosenCustomDir
    const healthRes = await app.request("http://127.0.0.1:23742/api/health")
    const healthJson = (await healthRes.json()) as { archiveDir: string }
    expect(healthJson.archiveDir).toStrictEqual(chosenCustomDir)

    // 5. Verify sample paper is immediately readable at /read/htdr_welcome/ and annotations API works
    const readSampleRes = await app.request("http://127.0.0.1:23742/read/htdr_welcome/")
    expect(readSampleRes.status).toStrictEqual(200)
    const readSampleHtml = await readSampleRes.text()
    expect(readSampleHtml).toContain("Welcome to htdr")

    const annoRes = await app.request("http://127.0.0.1:23742/api/annotations/htdr_welcome")
    expect(annoRes.status).toStrictEqual(200)
    const annoList = (await annoRes.json()) as Array<{ id: string }>
    expect(annoList.length).toStrictEqual(3)

    // 6. Test open-folder endpoint
    const openRes = await app.request("http://127.0.0.1:23742/api/init/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    expect(openRes.status).toStrictEqual(200)
    expect(openedFolders).toStrictEqual([chosenCustomDir])

    // 7. Test theme toggle endpoint (POST /api/init/theme) persists theme to settings.json
    const themeRes = await app.request("http://127.0.0.1:23742/api/init/theme", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: "dark" }),
    })
    expect(themeRes.status).toStrictEqual(200)
    const themeJson = (await themeRes.json()) as { ok: boolean; theme: string }
    expect(themeJson.ok).toStrictEqual(true)
    expect(themeJson.theme).toStrictEqual("dark")

    const updatedSettings = await loadSettings(chosenCustomDir)
    expect(updatedSettings.theme).toStrictEqual("dark")

    // 8. Test cross-origin requests to /api/init are rejected (403 Forbidden)
    const csrfRes = await app.request("http://127.0.0.1:23742/api/init", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://malicious.example.com",
      },
      body: JSON.stringify({ archiveDir: initialCandidateDir }),
    })
    expect(csrfRes.status).toStrictEqual(403)

    const secFetchRes = await app.request("http://127.0.0.1:23742/api/init/theme", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Sec-Fetch-Site": "cross-site",
      },
      body: JSON.stringify({ theme: "light" }),
    })
    expect(secFetchRes.status).toStrictEqual(403)
  } finally {
    if (originalConfigDir !== undefined) {
      process.env.HTDR_CONFIG_DIR = originalConfigDir
    } else {
      delete process.env.HTDR_CONFIG_DIR
    }
    await rm(baseTmp, { recursive: true, force: true })
  }
})

test("init - CLI htdr init -y initializes non-interactively and htdr init opens existing daemon", async () => {
  const baseTmp = await mkdtemp(join(tmpdir(), "htdr-cli-init-"))
  const libDir = join(baseTmp, "cli-lib")
  const configDir = join(baseTmp, "config")
  const originalConfigDir = process.env.HTDR_CONFIG_DIR

  const parsed = parseCliArgs(["init", "-d", libDir, "-y"])
  expect(parsed.command).toStrictEqual("init")
  expect(parsed.archiveDir).toStrictEqual(libDir)
  expect(parsed.yes).toStrictEqual(true)

  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {})
  const exitSpy = vi.spyOn(process, "exit").mockImplementation((code?: string | number | null) => {
    throw new Error(`EXIT_${typeof code === "number" ? code : 0}`)
  })

  try {
    process.env.HTDR_CONFIG_DIR = configDir

    // 1. Non-interactive `htdr init -d <libDir> -y`
    await expect(runCli(["init", "-d", libDir, "-y"])).rejects.toThrow("EXIT_0")
    expect(await isLibraryInitialized(libDir)).toStrictEqual(true)
    expect(await isSamplePaperPresent(libDir)).toStrictEqual(true)

    // 2. `htdr init` when daemon is already running for libDir
    const htdrServer = createHttpServer((req, res) => {
      if (req.url === "/api/health") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ status: "ok", service: "htdr", archiveDir: libDir }))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((resolve) => htdrServer.listen(0, "127.0.0.1", () => resolve()))
    const boundPort = (htdrServer.address() as AddressInfo).port
    process.env.HTDR_PORT_BASE = String(boundPort)

    try {
      await expect(runCli(["init", "-H", "127.0.0.1", "-d", libDir])).rejects.toThrow("EXIT_0")
    } finally {
      delete process.env.HTDR_PORT_BASE
      await new Promise<void>((resolve) => htdrServer.close(() => resolve()))
    }
  } finally {
    logSpy.mockRestore()
    exitSpy.mockRestore()
    if (originalConfigDir !== undefined) {
      process.env.HTDR_CONFIG_DIR = originalConfigDir
    } else {
      delete process.env.HTDR_CONFIG_DIR
    }
    await rm(baseTmp, { recursive: true, force: true })
  }
})

test("init - initializeLibrary does not seed welcome sample if documents/ already has papers unless seedSample=true", async () => {
  const baseTmp = await mkdtemp(join(tmpdir(), "htdr-existing-docs-"))
  try {
    const existingDocDir = join(baseTmp, "documents", "arxiv_2401.00001")
    await mkdir(existingDocDir, { recursive: true })
    await writeFile(join(existingDocDir, "index.html"), "<html></html>", "utf8")

    const res = await initializeLibrary(baseTmp, { saveGlobalPointer: false })
    expect(res.initialized).toStrictEqual(true)
    expect(res.sampleAvailable).toStrictEqual(false)
    expect(await isSamplePaperPresent(baseTmp)).toStrictEqual(false)
    // AGENTS.md, settings.json, assets.json are still created
    expect(await readFile(join(baseTmp, AGENTS_MD_FILE), "utf8")).toContain(
      "# htdr Library Guide for AI Agents",
    )

    // Verify buildWelcomeSampleHtml and buildWelcomeSampleData helpers directly
    expect(buildWelcomeSampleHtml()).toContain("<article>")
    const sampleData = buildWelcomeSampleData("2026-01-01T00:00:00Z")
    expect(sampleData.annotations.length).toStrictEqual(3)
    expect(sampleData.metadata.sourceUrl).toBeUndefined()
    const targetStr1 = JSON.stringify(sampleData.annotations[0].target)
    const targetStr2 = JSON.stringify(sampleData.annotations[1].target)
    const targetStr3 = JSON.stringify(sampleData.annotations[2].target)
    expect(targetStr1).toContain("TextQuoteSelector")
    expect(targetStr1).toContain('"start"')
    expect(targetStr2).toContain("TextQuoteSelector")
    expect(targetStr2).toContain('"start"')
    expect(targetStr3).toContain("TextQuoteSelector")
    expect(targetStr3).toContain('"start"')
    // anno2 is highlight-only in green (single body with purpose: highlighting)
    const anno2Bodies = sampleData.annotations[1].body as Array<{ purpose: string; value: string }>
    expect(Array.isArray(anno2Bodies)).toStrictEqual(true)
    expect(anno2Bodies.length).toStrictEqual(1)
    expect(anno2Bodies[0].purpose).toStrictEqual("highlighting")
    expect(anno2Bodies[0].value).toStrictEqual("green")

    // anno3 is highlight with note in blue
    const anno3Bodies = sampleData.annotations[2].body as Array<{ purpose: string; value: string }>
    expect(anno3Bodies[0].value).toStrictEqual("blue")
    expect(anno3Bodies[1].value).toContain("documents/<docId>/index.html")
  } finally {
    await rm(baseTmp, { recursive: true, force: true })
  }
})

test("fs_util - buildPowerShellPickScript safely uses environment variable instead of interpolation", () => {
  const script = buildPowerShellPickScript()
  expect(script).toContain("$env:HTDR_PICK_INITIAL_DIR")
  expect(script).not.toContain("JSON.stringify")
  // Script does not interpolate raw variables
  expect(script).toContain("$f.SelectedPath = $env:HTDR_PICK_INITIAL_DIR")
})
