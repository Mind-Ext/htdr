import { useState } from "preact/hooks"
import { Button } from "../ui/primitives.tsx"
import { FolderOpenIcon, RefreshCwIcon, TrashIcon } from "../ui/icons.tsx"
import type { StorageStats } from "../daemon/storage_maintenance.ts"

const bytes = (value: number) =>
  value < 1024
    ? `${value} B`
    : `${(value / 1024 ** (value < 1024 ** 2 ? 1 : value < 1024 ** 3 ? 2 : 3)).toFixed(1)} ${value < 1024 ** 2 ? "KB" : value < 1024 ** 3 ? "MB" : "GB"}`

export function StorageSection({ archiveDir }: { archiveDir: string }) {
  const [stats, setStats] = useState<StorageStats | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  async function run(action: "stats" | "open" | "prune") {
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
      if (action === "open") {
        const response = await fetch("/api/library/open", { method: "POST" })
        if (!response.ok) throw new Error("Could not open the library folder.")
        setMessage("Opened the library folder.")
      } else {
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
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section id="storage">
      <h2>Library storage</h2>
      <p>
        Inspect disk usage and maintain shared assets. Document sizes include hardlinked assets;
        these can also appear in the shared asset total.
      </p>
      <div class="path">{archiveDir}</div>
      {stats && (
        <>
          <dl>
            <dt>Documents ({stats.documentsCount})</dt>
            <dd>{bytes(stats.documentsSizeBytes)}</dd>
            <dt>Shared assets ({stats.totalSharedAssetsCount})</dt>
            <dd>{bytes(stats.totalSharedAssetsBytes)}</dd>
            <dt>Unreferenced assets eligible for pruning ({stats.unreferencedCount})</dt>
            <dd>{bytes(stats.unreferencedBytes)}</dd>
          </dl>
        </>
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
          <>
            <Button
              disabled={busy}
              onClick={() => {
                void run("open")
              }}
            >
              <FolderOpenIcon />
              Open library folder
            </Button>
            <Button
              variant="danger"
              disabled={busy || stats.unreferencedCount === 0}
              onClick={() => {
                void run("prune")
              }}
            >
              <TrashIcon />
              Prune unreferenced assets
            </Button>
          </>
        )}
      </div>
      <p>New assets have a one-minute grace period before becoming eligible for pruning.</p>
      <div role="status">{busy ? "Working…" : message}</div>
      {error && <div role="alert">{error}</div>}
    </section>
  )
}
