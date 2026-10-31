import {
  currentDocId,
  daemonBaseUrl,
  docMetadata,
  isDaemonOnline,
  isReadOnlyMode,
} from "./state.ts"

export function formatBannerDate(iso?: string): string {
  if (!iso) return ""
  const trimmed = iso.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(trimmed)) return trimmed.replace(/\//g, "-")
  if (/^\d{4}$/.test(trimmed)) return trimmed
  try {
    const d = new Date(trimmed)
    if (Number.isNaN(d.getTime())) return trimmed
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, "0")
    const day = String(d.getDate()).padStart(2, "0")
    return `${year}-${month}-${day}`
  } catch {
    return trimmed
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

function BannerSeparator() {
  return (
    <span class="htdr-banner-sep" aria-hidden="true">
      ·
    </span>
  )
}

export function ArchivalBanner() {
  const meta = docMetadata.value
  const docId = currentDocId.value ?? meta.id
  const liveBase = !isReadOnlyMode.value ? "" : daemonBaseUrl.value
  const liveUrl = docId
    ? `${daemonBaseUrl.value}/read/${encodeURIComponent(docId)}/`
    : `${daemonBaseUrl.value}/`
  const dateDisplay = formatBannerDate(meta.capturedAt ?? meta.date)
  const sourceDisplay = formatSourceDisplay(meta.sourceUrl)

  const handleOpenFolder = (e: MouseEvent) => {
    if (isDaemonOnline.value !== false && docId) {
      e.preventDefault()
      fetch(`${liveBase}/api/library/${encodeURIComponent(docId)}/open`, {
        method: "POST",
      }).catch(() => {})
    }
  }

  return (
    <div id="htdr-archival-banner" class="htdr-archival-banner" role="banner">
      <div class="htdr-banner-left">
        <span class="htdr-banner-brand">htdr</span>
        {(dateDisplay || (sourceDisplay && meta.sourceUrl)) && (
          <span class="htdr-banner-meta" title={meta.capturedAt ?? meta.date}>
            Archived
            {dateDisplay && ` on ${dateDisplay}`}
            {sourceDisplay && meta.sourceUrl && (
              <>
                {" from "}
                <a
                  href={meta.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="htdr-banner-link"
                >
                  {sourceDisplay}
                </a>
              </>
            )}
          </span>
        )}
        <BannerSeparator />
        <span class="htdr-banner-meta">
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
          <>
            <BannerSeparator />
            <span class="htdr-banner-notice">
              Read-only mode. To enable annotations,{" "}
              <a
                id="htdr-banner-open-live"
                href={liveUrl}
                class="htdr-banner-link"
                title="Open in local htdr daemon"
              >
                open with htdr
              </a>
              {isDaemonOnline.value === false ? (
                <span class="htdr-banner-offline-hint">
                  {" "}
                  (server offline, please start htdr first).
                </span>
              ) : (
                "."
              )}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
