import { currentDocId, docMetadata, isDaemonOnline, isReadOnlyMode } from "./state.ts"

function formatBannerDate(iso?: string): string {
  if (!iso) return ""
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    })
  } catch {
    return iso
  }
}

function formatSourceDisplay(url?: string): string {
  if (!url) return ""
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname}`
  } catch {
    return url
  }
}

export function ArchivalBanner() {
  const meta = docMetadata.value
  const docId = currentDocId.value ?? meta.id
  const liveUrl = docId
    ? `http://127.0.0.1:23742/read/${encodeURIComponent(docId)}/`
    : "http://127.0.0.1:23742/"
  const dateDisplay = formatBannerDate(meta.capturedAt ?? meta.date)
  const sourceDisplay = formatSourceDisplay(meta.sourceUrl)

  const handleOpenFolder = (e: MouseEvent) => {
    if (isDaemonOnline.value !== false && docId) {
      e.preventDefault()
      const daemonBase = !isReadOnlyMode.value ? "" : "http://127.0.0.1:23742"
      fetch(`${daemonBase}/api/library/${encodeURIComponent(docId)}/open`, {
        method: "POST",
      }).catch(() => {})
    }
  }

  return (
    <div id="htdr-archival-banner" class="htdr-archival-banner" role="banner">
      <div class="htdr-banner-left">
        <span class="htdr-banner-brand">htdr</span>
        {dateDisplay && <span class="htdr-banner-meta">Archived on {dateDisplay}</span>}
        {sourceDisplay && meta.sourceUrl && (
          <span class="htdr-banner-meta">
            · Source:{" "}
            <a
              href={meta.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="htdr-banner-link"
            >
              {sourceDisplay}
            </a>
          </span>
        )}
        <span class="htdr-banner-meta">
          ·{" "}
          <a
            href={isReadOnlyMode.value ? "./" : "#"}
            class="htdr-banner-link"
            title="Open paper directory in system file manager"
            onClick={handleOpenFolder}
          >
            Open containing folder
          </a>
        </span>
        {isReadOnlyMode.value && (
          <span class="htdr-banner-notice">
            · Read-only copy.{" "}
            <a
              id="htdr-banner-open-live"
              href={liveUrl}
              class="htdr-banner-link"
              title="Open in local htdr daemon"
            >
              Open with htdr
            </a>
            {" to enable annotations"}
            {isDaemonOnline.value === false && (
              <span class="htdr-banner-offline-hint">
                {" "}
                (server offline, please start htdr first)
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  )
}
