/**
 * Full Ingestion Pipeline orchestrator for the browser connector.
 * Clones DOM, discovers and fetches assets, preflights CAS, uploads delta multipart payload,
 * and redirects to the local reader.
 */

import type { SettingsSnapshot } from "../shared/settings.ts"
import { expandFigureDisclosures, expandHighWireTables } from "./disclosures.ts"
import { cloneAndPrepareDom, DEFAULT_PRUNE_SELECTORS } from "./dom.ts"
import { extractClientMetadata } from "./metadata.ts"
import { discoverAssets, fetchAssetTwoTier, getFixedAssetMaxBytes } from "./assets.ts"
import { computeHash16Client } from "./hash.ts"
import type { CaptureOptions, GMXmlHttpRequestFunction, IngestManifestEntry } from "./types.ts"
import type {
  IngestMetadataPart,
  IngestResponse,
  IngestSuccessResponse,
  PreflightAssetManifestItem,
  PreflightRequest,
  PreflightResponse,
} from "../shared/types.ts"
import { DEFAULT_DAEMON_URL, discoverActiveDaemon, probeDaemon } from "../shared/ports.ts"
import { CONNECTOR_VERSION, CONNECTOR_VERSION_HEADER } from "../shared/version.ts"

export { DEFAULT_DAEMON_URL }

let cachedDaemonUrl: string | null = null

export function getCachedDaemonUrl(): string | null {
  return cachedDaemonUrl
}

export function setCachedDaemonUrl(url: string | null): void {
  cachedDaemonUrl = url
}

export class DaemonTransportError extends Error {}

/**
 * Runs tasks with a specified concurrency limit.
 */
async function mapConcurrent<T>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return
  let index = 0
  const workerCount = Math.min(limit, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (index < items.length) {
      const i = index++
      await fn(items[i], i)
    }
  })
  await Promise.all(workers)
}

/**
 * Sends a request to the local daemon, preferring GM_xmlhttpRequest if available,
 * falling back to native fetch.
 */
export async function sendDaemonPost<T>(
  url: string,
  body: string | FormData,
  contentType: string | null,
  options?: {
    gmXhr?: GMXmlHttpRequestFunction
    fetchFn?: typeof fetch
    timeoutMs?: number
    method?: "GET" | "POST"
  },
): Promise<T> {
  const gmXhr = options?.gmXhr
  const fetchFn =
    options?.fetchFn ||
    (typeof globalThis !== "undefined" && "fetch" in globalThis
      ? globalThis.fetch.bind(globalThis)
      : undefined)

  if (gmXhr) {
    return await new Promise<T>((resolve, reject) => {
      const headers: Record<string, string> = {
        [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION,
      }
      if (contentType) {
        headers["Content-Type"] = contentType
      }
      gmXhr({
        method: options?.method ?? "POST",
        url,
        headers,
        data: options?.method === "GET" ? undefined : body,
        responseType: "json",
        timeout: options?.timeoutMs ?? 60000,
        onload: (resp) => {
          if (resp.status >= 200 && resp.status < 300) {
            let parsed = resp.response
            if (typeof parsed === "string") {
              try {
                parsed = JSON.parse(parsed)
              } catch {
                // leave as string
              }
            }
            resolve(parsed as T)
          } else {
            let errorMsg = `Server error ${resp.status}`
            try {
              const errObj = (
                typeof resp.response === "string" ? JSON.parse(resp.response) : resp.response
              ) as { error?: string } | null
              if (errObj?.error) errorMsg = errObj.error
            } catch {
              // Ignore parse error
            }
            reject(new Error("Could not connect to htdr daemon at " + url + ": " + errorMsg))
          }
        },
        onerror: (err) => {
          const rawDetail =
            err instanceof Error
              ? err.message
              : typeof err === "object" &&
                  err !== null &&
                  "message" in err &&
                  typeof (err as { message?: unknown }).message === "string"
                ? (err as { message: string }).message
                : typeof err === "string"
                  ? err
                  : ""
          const detail = rawDetail ? ` (${rawDetail})` : ""
          reject(
            new DaemonTransportError(
              "Could not connect to htdr daemon at " + url + ". Is htdr running?" + detail,
            ),
          )
        },
        ontimeout: () => reject(new DaemonTransportError("Daemon request timed out at " + url)),
      })
    })
  }

  if (fetchFn) {
    const headers: Record<string, string> = {
      [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION,
    }
    if (contentType) {
      headers["Content-Type"] = contentType
    }
    const res = await fetchFn(url, {
      method: options?.method ?? "POST",
      ...(options?.timeoutMs !== undefined
        ? { signal: AbortSignal.timeout(options.timeoutMs) }
        : {}),
      headers,
      body: options?.method === "GET" ? undefined : body,
    })
    if (!res.ok) {
      const errObj = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(errObj.error || `HTTP ${res.status}: ${res.statusText}`)
    }
    return (await res.json()) as T
  }

  throw new Error("No HTTP transport available (neither GM_xmlhttpRequest nor fetch)")
}

/**
 * Runs the full capture and ingestion flow.
 */
export async function captureAndIngest(options?: CaptureOptions): Promise<IngestSuccessResponse> {
  const doc = options?.doc || document
  const url =
    options?.url || (typeof globalThis !== "undefined" ? globalThis.location?.href || "" : "")
  const gmXhr = options?.gmXhr
  const fetchFn = options?.fetchFn
  let daemonUrl = options?.daemonUrl
  if (!daemonUrl) {
    if (cachedDaemonUrl) {
      try {
        const parsed = new URL(cachedDaemonUrl)
        const port = parsed.port
          ? Number.parseInt(parsed.port, 10)
          : parsed.protocol === "https:"
            ? 443
            : 80
        const probe = await probeDaemon(parsed.hostname, port, {
          gmXhr,
          fetchFn,
          timeoutMs: 300,
          headers: { [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION },
        })
        if (probe) {
          daemonUrl = probe.url
        }
      } catch {
        cachedDaemonUrl = null
      }
    }

    if (!daemonUrl) {
      const discovered = await discoverActiveDaemon({
        gmXhr,
        fetchFn,
        headers: { [CONNECTOR_VERSION_HEADER]: CONNECTOR_VERSION },
      })
      daemonUrl = discovered?.url || DEFAULT_DAEMON_URL
      if (discovered) {
        cachedDaemonUrl = discovered.url
      }
    }
  }
  const onProgress = options?.onProgress
  const autoRedirect = options?.autoRedirect !== false

  // 1. Prepare cloned DOM & extract metadata
  onProgress?.("Scanning DOM & metadata...", 10)
  let hostname = ""
  try {
    if (url) hostname = new URL(url).hostname
  } catch {
    // ignore
  }
  let pruneSelectors: Record<string, string[]> | undefined
  let maxVideoSizeMb = 0
  let maxAudioSizeMb = 0
  try {
    const snapshot = await sendDaemonPost<SettingsSnapshot>(`${daemonUrl}/api/settings`, "", null, {
      gmXhr,
      fetchFn,
      method: "GET",
      timeoutMs: 3000,
    })
    pruneSelectors = snapshot.settings?.pruneSelectors
    if (typeof snapshot.settings?.maxVideoSizeMb === "number") {
      maxVideoSizeMb = snapshot.settings.maxVideoSizeMb
    }
    if (typeof snapshot.settings?.maxAudioSizeMb === "number") {
      maxAudioSizeMb = snapshot.settings.maxAudioSizeMb
    }
  } catch {
    // Older or temporarily unavailable daemons retain built-in capture rules.
  }
  if (options?.omitCanonical) {
    const selectors = pruneSelectors ?? DEFAULT_PRUNE_SELECTORS
    pruneSelectors = { ...selectors, "*": [...(selectors["*"] ?? []), 'link[rel="canonical" i]'] }
  }
  onProgress?.("Expanding captions and tables...", 15)
  const expansions = await Promise.allSettled([
    expandFigureDisclosures(doc),
    expandHighWireTables(doc, hostname),
  ])
  for (const expansion of expansions) {
    if (expansion.status === "rejected") {
      console.debug("[htdr] Could not expand captions or tables", expansion.reason)
    }
  }
  const { root, html, canvasSnapshots } = cloneAndPrepareDom(doc, { hostname, pruneSelectors })
  const metadata = extractClientMetadata(doc)

  // 2. Discover subresource assets
  onProgress?.("Discovering assets...", 20)
  const discovered = discoverAssets(root, url)

  // 3. Fetch assets & compute hashes in parallel using concurrency pool
  onProgress?.("Fetching subresource assets...", 30)
  const manifestByUrl = new Map<string, IngestManifestEntry>()
  const blobByHash = new Map<string, { buffer: Uint8Array; contentType?: string; name?: string }>()

  let fetchedCount = 0
  const totalToFetch = discovered.length

  await mapConcurrent(discovered, 6, async (asset) => {
    if (asset.type === "video" || asset.type === "media") {
      if (maxVideoSizeMb > 0) {
        manifestByUrl.set(asset.url, {
          url: asset.url,
          hash: "",
          contentType: asset.contentType,
          name: asset.name,
          assetType: "video",
        })
      }
    } else if (asset.type === "audio") {
      if (maxAudioSizeMb > 0) {
        manifestByUrl.set(asset.url, {
          url: asset.url,
          hash: "",
          contentType: asset.contentType,
          name: asset.name,
          assetType: "audio",
        })
      }
    } else {
      let exceededLimit = false
      const maxBytes = getFixedAssetMaxBytes(asset.type)
      try {
        const res = await fetchAssetTwoTier(asset.url, {
          gmXhr,
          fetchFn,
          maxBytes,
          onExceededLimit: () => {
            exceededLimit = true
          },
        })
        if (res && res.buffer.byteLength > 0) {
          const hash = await computeHash16Client(res.buffer)
          manifestByUrl.set(asset.url, {
            url: asset.url,
            hash,
            contentType: res.contentType,
            name: asset.name,
            assetType: asset.type,
            buffer: res.buffer,
          })
          blobByHash.set(hash, {
            buffer: res.buffer,
            contentType: res.contentType,
            name: asset.name,
          })
        } else if (!exceededLimit) {
          // Fetch failed on client: report URL to manifest with empty hash so daemon fallback fetcher can try
          manifestByUrl.set(asset.url, {
            url: asset.url,
            hash: "",
            contentType: asset.contentType,
            name: asset.name,
            assetType: asset.type,
          })
        }
      } catch {
        if (!exceededLimit) {
          // Fetch failed with error: report URL to manifest so daemon fallback fetcher can try
          manifestByUrl.set(asset.url, {
            url: asset.url,
            hash: "",
            contentType: asset.contentType,
            name: asset.name,
            assetType: asset.type,
          })
        }
      }
    }
    fetchedCount++
    if (totalToFetch > 0) {
      const pct = 30 + Math.floor((fetchedCount / totalToFetch) * 30)
      onProgress?.(`Fetching assets (${fetchedCount}/${totalToFetch})...`, pct)
    }
  })

  // Process rasterized dynamic canvas elements
  const maxCanvasBytes = getFixedAssetMaxBytes("canvas")
  for (const canvas of canvasSnapshots) {
    if (canvas.buffer.byteLength > maxCanvasBytes) continue
    const hash = await computeHash16Client(canvas.buffer)
    const canvasUrl = `canvas://${canvas.id}`
    manifestByUrl.set(canvasUrl, {
      url: canvasUrl,
      hash,
      contentType: canvas.contentType,
      name: `${canvas.id}.png`,
      assetType: "canvas",
      buffer: canvas.buffer,
    })
    blobByHash.set(hash, {
      buffer: canvas.buffer,
      contentType: canvas.contentType,
      name: `${canvas.id}.png`,
    })
  }

  // 4. Preflight Check: POST /api/preflight
  onProgress?.("Checking CAS cache deduplication...", 70)
  const preflightManifest: PreflightAssetManifestItem[] = Array.from(manifestByUrl.values()).map(
    (item) => ({
      url: item.url,
      hash: item.hash,
      contentType: item.contentType,
      name: item.name,
      ...(item.assetType ? { assetType: item.assetType } : {}),
    }),
  )

  const preflightReq: PreflightRequest = {
    manifest: preflightManifest.filter((item) => item.hash && item.hash.length > 0),
  }

  let missingHashes: string[] = []
  try {
    const preflightRes = await sendDaemonPost<PreflightResponse>(
      `${daemonUrl}/api/preflight`,
      JSON.stringify(preflightReq),
      "application/json",
      { gmXhr, fetchFn },
    )
    missingHashes = preflightRes.missingHashes || []
  } catch (err) {
    console.warn("[htdr] Preflight check failed, uploading all fetched assets:", err)
    missingHashes = Array.from(blobByHash.keys())
  }

  // 5. Ingestion Payload: POST /api/ingest
  onProgress?.(`Ingesting ${missingHashes.length} new asset blobs...`, 85)

  const formData = new FormData()

  const metaPart: IngestMetadataPart = {
    url,
    html,
    metadata,
    assetManifest: preflightManifest,
  }
  formData.append("metadata", JSON.stringify(metaPart))

  // Attach discrete binary blobs for missing hashes
  for (const hash of missingHashes) {
    const blobItem = blobByHash.get(hash)
    if (blobItem?.buffer) {
      const arrayBuffer = blobItem.buffer.buffer.slice(
        blobItem.buffer.byteOffset,
        blobItem.buffer.byteOffset + blobItem.buffer.byteLength,
      ) as ArrayBuffer
      const blob = new Blob([arrayBuffer], {
        type: blobItem.contentType || "application/octet-stream",
      })
      formData.append(`asset_${hash}`, blob, blobItem.name || "asset")
    }
  }

  const hasDelegatedMedia = preflightManifest.some(
    (item) => item.assetType === "video" || item.assetType === "audio",
  )

  // Send multipart/form-data (letting browser set multipart boundary)
  const ingestRes = await sendDaemonPost<IngestResponse>(
    `${daemonUrl}/api/ingest`,
    formData,
    null, // null Content-Type lets FormData set its boundary automatically
    { gmXhr, fetchFn, timeoutMs: hasDelegatedMedia ? 180000 : 60000 },
  )

  if (!ingestRes.success) {
    throw new Error(ingestRes.error || "Ingestion failed")
  }

  onProgress?.("Saved to htdr! Redirecting...", 100)

  if (
    autoRedirect &&
    typeof globalThis !== "undefined" &&
    globalThis.location &&
    ingestRes.readerUrl
  ) {
    globalThis.location.href = ingestRes.readerUrl
  }

  return ingestRes
}
