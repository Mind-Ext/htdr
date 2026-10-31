import { spawn } from "node:child_process"
import { mkdir, stat } from "node:fs/promises"
import { platform } from "node:os"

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
    child.unref()
    return true
  } catch {
    return false
  }
}
