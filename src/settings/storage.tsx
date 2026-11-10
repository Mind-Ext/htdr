import { useEffect, useState } from "preact/hooks"
import { Button } from "../ui/primitives.tsx"
import {
  CheckIcon,
  FolderOpenIcon,
  FolderSearchIcon,
  RefreshCwIcon,
  SweepIcon,
} from "../ui/icons.tsx"
import type { StorageStats } from "../daemon/storage_maintenance.ts"
import type { ThemeMode } from "../ui/tokens.ts"

const bytes = (value: number) =>
  value < 1024
    ? `${value} B`
    : `${(value / 1024 ** (value < 1024 ** 2 ? 1 : value < 1024 ** 3 ? 2 : 3)).toFixed(1)} ${value < 1024 ** 2 ? "KB" : value < 1024 ** 3 ? "MB" : "GB"}`

const normalizePath = (p: string) => (p || "").trim().replace(/[/\\]+$/, "") || "/"

export interface LibraryFolderCardProps {
  archiveDir: string
  theme?: ThemeMode
  onLibraryChange?: () => void
}

export function LibraryFolderCard({ archiveDir, theme, onLibraryChange }: LibraryFolderCardProps) {
  const [activeDir, setActiveDir] = useState(archiveDir)
  const [dirInput, setDirInput] = useState(archiveDir)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    setActiveDir(archiveDir)
    setDirInput(archiveDir)
  }, [archiveDir])

  const matchesActive = normalizePath(dirInput) === normalizePath(activeDir)

  async function handleBrowse() {
    setBusy(true)
    setError("")
    try {
      const res = await fetch("/api/init/pick-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialDir: dirInput }),
      })
      const data = (await res.json()) as {
        ok: boolean
        path?: string
        unsupported?: boolean
        error?: string
      }
      if (data.ok && data.path) {
        setDirInput(data.path)
      } else if (data.unsupported) {
        setStatus(
          data.error || "Native file dialog unavailable; please type the folder path above.",
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirm() {
    const trimmed = dirInput.trim()
    if (!trimmed) {
      setError("Please enter a valid library folder path.")
      return
    }
    setBusy(true)
    setError("")
    setStatus("Initializing library folder…")
    try {
      const res = await fetch("/api/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archiveDir: trimmed, theme }),
      })
      const data = (await res.json()) as { ok: boolean; archiveDir?: string; error?: string }
      if (!res.ok || !data.ok || !data.archiveDir) {
        throw new Error(data.error || "Failed to initialize library folder.")
      }
      setActiveDir(data.archiveDir)
      setDirInput(data.archiveDir)
      setStatus(`✓ Library initialized at ${data.archiveDir}`)
      onLibraryChange?.()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      setStatus("")
    } finally {
      setBusy(false)
    }
  }

  async function handleOpenFolder() {
    setError("")
    try {
      const res = await fetch("/api/init/open-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archiveDir: activeDir }),
      })
      if (!res.ok) {
        throw new Error("Could not open folder.")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div class="card" id="library-folder">
      <h3>Library folder</h3>
      <p>Select where to store your papers and annotations.</p>
      <div class="folder-row">
        <input
          type="text"
          aria-label="Library folder path"
          value={dirInput}
          onInput={(e) => {
            setDirInput(e.currentTarget.value)
            setError("")
            setStatus("")
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              void handleConfirm()
            }
          }}
          placeholder="/path/to/htdr-library"
          spellcheck={false}
        />
        <Button
          disabled={busy}
          onClick={() => {
            void handleBrowse()
          }}
        >
          <FolderSearchIcon />
          Browse…
        </Button>
        <Button
          variant={matchesActive ? "secondary" : "primary"}
          disabled={busy || !dirInput.trim()}
          onClick={() => {
            void handleConfirm()
          }}
        >
          <CheckIcon />
          Confirm
        </Button>
      </div>
      <div class="status-row">
        <span role="status" class={error ? "status-error" : "status-success"}>
          {error || status || `✓ Library initialized at ${activeDir}`}
        </span>
        <Button
          disabled={busy || !activeDir}
          onClick={() => {
            void handleOpenFolder()
          }}
        >
          <FolderOpenIcon />
          Open Folder
        </Button>
      </div>
    </div>
  )
}

export function StorageSection({ archiveDir }: { archiveDir: string }) {
  const [stats, setStats] = useState<StorageStats | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    if (typeof fetch === "function") {
      fetch("/api/prune?includeDocSizes=true")
        .then(async (response) => {
          if (!response?.ok) return
          const result = (await response.json()) as { error?: string; stats?: StorageStats }
          if (active && result.stats) {
            setStats(result.stats)
          }
        })
        .catch(() => {
          // ignore error in environments where fetch is not stubbed or fails gracefully
        })
    }
    return () => {
      active = false
    }
  }, [archiveDir])

  async function run(action: "stats" | "prune") {
    if (
      action === "prune" &&
      !window.confirm(
        "Prune unreferenced shared assets? This permanently removes unused asset blobs. Saved papers and annotations are kept.",
      )
    )
      return
    setBusy(true)
    setError("")
    setMessage("")
    try {
      if (action === "prune") {
        const response = await fetch("/api/prune", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true }),
        })
        const result = (await response.json()) as {
          error?: string
          result?: { prunedCount: number; reclaimedBytes: number; failedFiles: string[] }
        }
        if (!response.ok || !result.result)
          throw new Error(result.error || "Could not prune assets.")
        setMessage(
          `Pruned ${result.result.prunedCount} assets (${bytes(result.result.reclaimedBytes)}).${result.result.failedFiles.length ? ` ${result.result.failedFiles.length} files could not be removed.` : ""}`,
        )
      }
      const response = await fetch("/api/prune?includeDocSizes=true")
      const result = (await response.json()) as { error?: string; stats: StorageStats }
      if (!response.ok) throw new Error(result.error || "Could not inspect storage.")
      setStats(result.stats)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const sharedAssetsBytes = stats
    ? (stats.sharedAssetsBytes ?? stats.totalSharedAssetsBytes ?? 0)
    : 0
  const privateAssetsBytes = stats ? (stats.privateAssetsBytes ?? 0) : 0
  const htmlPapersBytes = stats ? (stats.htmlPapersBytes ?? stats.documentsSizeBytes ?? 0) : 0
  const metadataAnnotationsBytes = stats ? (stats.metadataAnnotationsBytes ?? 0) : 0
  const totalBytes = stats
    ? (stats.totalBytes ??
      sharedAssetsBytes + privateAssetsBytes + htmlPapersBytes + metadataAnnotationsBytes)
    : 0

  return (
    <div class="card" id="storage">
      <h3>Storage</h3>
      <p>Inspect library disk usage by category and prune unreferenced shared assets.</p>
      {stats && (
        <dl>
          <dt>Total</dt>
          <dd>{bytes(totalBytes)}</dd>
          <dt>Shared assets ({stats.totalSharedAssetsCount})</dt>
          <dd>{bytes(sharedAssetsBytes)}</dd>
          <dt>Private assets</dt>
          <dd>{bytes(privateAssetsBytes)}</dd>
          <dt>HTML Papers ({stats.documentsCount})</dt>
          <dd>{bytes(htmlPapersBytes)}</dd>
          <dt>Metadata & Annotations</dt>
          <dd>{bytes(metadataAnnotationsBytes)}</dd>
          <dt>Unreferenced assets eligible for pruning ({stats.unreferencedCount})</dt>
          <dd>{bytes(stats.unreferencedBytes)}</dd>
        </dl>
      )}
      <div class="actions">
        <Button
          disabled={busy}
          onClick={() => {
            void run("stats")
          }}
        >
          <RefreshCwIcon />
          {stats ? "Refresh storage stats" : "Inspect storage"}
        </Button>
        {stats && (
          <Button
            variant="danger"
            disabled={busy || stats.unreferencedCount === 0}
            onClick={() => {
              void run("prune")
            }}
          >
            <SweepIcon />
            Prune unreferenced assets
          </Button>
        )}
      </div>
      <p>New assets have a one-minute grace period before becoming eligible for pruning.</p>
      <div role="status">{busy ? "Working…" : message}</div>
      {error && <div role="alert">{error}</div>}
    </div>
  )
}
