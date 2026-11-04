import { execFile, spawn } from "node:child_process"
import { mkdir, stat } from "node:fs/promises"
import { platform } from "node:os"

export interface FolderPickResult {
  path: string | null
  cancelled?: boolean
  unsupported?: boolean
}

export function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "ENOENT"
  )
}

export function isAddrInUse(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "EADDRINUSE"
  )
}

export async function ensureDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true })
}

/**
 * Opens a local directory in the user's native OS file manager.
 * Supports Linux (xdg-open), macOS (open), and Windows (explorer.exe).
 */
export async function openFolderInSystem(folderPath: string): Promise<boolean> {
  try {
    const s = await stat(folderPath)
    if (!s.isDirectory()) return false
  } catch {
    return false
  }

  // In test environments, avoid spawning interactive OS GUI processes
  if (process.env.NODE_ENV === "test" || process.env.VITEST) {
    return true
  }

  const osPlatform = platform()
  let cmd: string
  let args: string[]

  if (osPlatform === "darwin") {
    cmd = "open"
    args = [folderPath]
  } else if (osPlatform === "win32") {
    cmd = "explorer.exe"
    args = [folderPath]
  } else {
    cmd = "xdg-open"
    args = [folderPath]
  }

  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" })
    child.on("error", () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

/**
 * Opens an HTTP/HTTPS URL in the user's default web browser.
 */
export async function openUrlInSystem(url: string): Promise<boolean> {
  // In test environments, avoid spawning interactive OS browser windows
  if (process.env.NODE_ENV === "test" || process.env.VITEST) {
    return true
  }

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return false
  }

  const osPlatform = platform()
  let cmd: string
  let args: string[]

  if (osPlatform === "darwin") {
    cmd = "open"
    args = [url]
  } else if (osPlatform === "win32") {
    cmd = "cmd.exe"
    args = ["/c", "start", "", url]
  } else {
    cmd = "xdg-open"
    args = [url]
  }

  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" })
    child.on("error", () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

function runDialogCommand(
  cmd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): Promise<{ stdout: string; code: number; notFound?: boolean }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 120_000, env }, (err, stdout) => {
      if (!err) {
        resolve({ stdout: String(stdout ?? "").trim(), code: 0 })
        return
      }
      if (isNotFound(err)) {
        resolve({ stdout: "", code: 127, notFound: true })
        return
      }
      const exitCode = typeof err.code === "number" ? err.code : 1
      resolve({ stdout: String(stdout ?? "").trim(), code: exitCode })
    })
  })
}

/**
 * Generates the PowerShell script string for FolderBrowserDialog.
 * Reads initial directory safely from `$env:HTDR_PICK_INITIAL_DIR` to prevent command injection.
 */
export function buildPowerShellPickScript(): string {
  return [
    "Add-Type -AssemblyName System.Windows.Forms;",
    "$f = New-Object System.Windows.Forms.FolderBrowserDialog;",
    '$f.Description = "Select htdr Library Folder";',
    "if ($env:HTDR_PICK_INITIAL_DIR) { $f.SelectedPath = $env:HTDR_PICK_INITIAL_DIR; }",
    "if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }",
  ].join(" ")
}

/**
 * Opens a native OS folder selection dialog and returns the selected directory path.
 * Supports Linux (`zenity`, `kdialog`), macOS (`osascript`), and Windows (PowerShell `FolderBrowserDialog`).
 */
export async function pickFolderInSystem(initialDir?: string): Promise<FolderPickResult> {
  // In test environments, avoid spawning interactive OS dialog processes
  if (process.env.NODE_ENV === "test" || process.env.VITEST) {
    return { path: initialDir ?? null, cancelled: false }
  }

  const osPlatform = platform()

  if (osPlatform === "darwin") {
    const defaultLoc = initialDir
      ? ` default location POSIX file ${JSON.stringify(initialDir)}`
      : ""
    const script = `POSIX path of (choose folder with prompt "Select htdr Library Folder"${defaultLoc})`
    const res = await runDialogCommand("osascript", ["-e", script])
    if (res.notFound) return { path: null, unsupported: true }
    if (res.code !== 0 || !res.stdout) return { path: null, cancelled: true }
    return { path: res.stdout.replace(/\/+$/, "") || "/", cancelled: false }
  }

  if (osPlatform === "win32") {
    const psScript = buildPowerShellPickScript()
    const env = initialDir ? { ...process.env, HTDR_PICK_INITIAL_DIR: initialDir } : process.env
    const res = await runDialogCommand("powershell.exe", ["-NoProfile", "-Command", psScript], env)
    if (res.notFound) return { path: null, unsupported: true }
    if (res.code !== 0 || !res.stdout) return { path: null, cancelled: true }
    return { path: res.stdout, cancelled: false }
  }

  // Linux / POSIX: Try zenity first, then kdialog
  const zenityArgs = ["--file-selection", "--directory", "--title=Select htdr Library Folder"]
  if (initialDir) {
    zenityArgs.push(`--filename=${initialDir.replace(/\/+$/, "")}/`)
  }
  const zenityRes = await runDialogCommand("zenity", zenityArgs)
  if (!zenityRes.notFound) {
    if (zenityRes.code === 0 && zenityRes.stdout) {
      return { path: zenityRes.stdout, cancelled: false }
    }
    return { path: null, cancelled: true }
  }

  const kdialogArgs = ["--getexistingdirectory", initialDir || "."]
  const kdialogRes = await runDialogCommand("kdialog", kdialogArgs)
  if (!kdialogRes.notFound) {
    if (kdialogRes.code === 0 && kdialogRes.stdout) {
      return { path: kdialogRes.stdout, cancelled: false }
    }
    return { path: null, cancelled: true }
  }

  return { path: null, unsupported: true }
}

/** Opens settings in the system's configured JSON application, without a shell. */
export async function openSettingsInSystem(filePath: string): Promise<boolean> {
  try {
    if (!(await stat(filePath)).isFile()) return false
  } catch {
    return false
  }
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return true
  const os = platform()
  const command = os === "darwin" ? "open" : os === "win32" ? "rundll32.exe" : "xdg-open"
  const args = os === "win32" ? ["url.dll,FileProtocolHandler", filePath] : [filePath]
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore" })
    child.once("error", () => resolve(false))
    child.once("exit", (code) => resolve(code === 0))
  })
}
