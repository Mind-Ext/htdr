import { currentDocId, docMetadata, isBannerCollapsed, isReadOnlyMode } from "./state.ts"
import { CloseIcon } from "./annotator.tsx"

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
  if (!isReadOnlyMode.value) {
    return null
  }

  const meta = docMetadata.value
  const docId = currentDocId.value ?? meta.id
  const liveUrl = docId
    ? `http://127.0.0.1:23742/read/${encodeURIComponent(docId)}/`
    : "http://127.0.0.1:23742/"
  const dateDisplay = formatBannerDate(meta.capturedAt ?? meta.date)
  const sourceDisplay = formatSourceDisplay(meta.sourceUrl)

  if (isBannerCollapsed.value) {
    return (
      <button
        id="htdr-banner-collapsed"
        type="button"
        class="htdr-banner-collapsed-pill"
        title="Expand htdr archival info"
        onClick={() => {
          isBannerCollapsed.value = false
        }}
      >
        🎓 htdr (read-only)
      </button>
    )
  }

  return (
    <div id="htdr-archival-banner" class="htdr-archival-banner" role="banner">
      <div class="htdr-banner-left">
        <span class="htdr-banner-brand">🎓 htdr</span>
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
        <span class="htdr-banner-notice">
          (Read-only copy. Open with htdr to enable annotations)
        </span>
      </div>
      <div class="htdr-banner-right">
        <a
          id="htdr-banner-open-live"
          href={liveUrl}
          class="htdr-banner-open-btn"
          title="Open in local htdr daemon"
        >
          ↗ Open
        </a>
        <button
          id="htdr-banner-dismiss"
          type="button"
          class="htdr-icon-btn"
          title="Collapse banner"
          aria-label="Collapse banner"
          onClick={() => {
            isBannerCollapsed.value = true
          }}
        >
          <CloseIcon />
        </button>
      </div>
    </div>
  )
}
