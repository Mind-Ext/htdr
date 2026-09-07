/**
 * Shared types and data contracts across daemon, reader, and userscript.
 */

export const HTDR_DATA_HEADER = "window.__HTDR_DATA__ ="

export interface HtdrMetadata {
  id?: string
  title?: string
  authors?: string[]
  date?: string
  doi?: string
  arxivId?: string
  abstract?: string
  sourceUrl?: string
  capturedAt?: string
  [key: string]: unknown
}

export interface W3CAnnotation {
  "@context"?: string
  id?: string
  type?: string
  created?: string
  modified?: string
  target?: unknown
  body?: unknown
  [key: string]: unknown
}

export interface HtdrData {
  metadata: HtdrMetadata
  annotations: W3CAnnotation[]
}

/**
 * Preflight request and response types for CAS deduplication
 */
export interface PreflightAssetManifestItem {
  url: string
  hash: string // 16-hex character SHA-256 prefix
  contentType?: string
  name?: string
}

export interface PreflightRequest {
  manifest: PreflightAssetManifestItem[]
}

export interface PreflightResponse {
  missingHashes: string[]
}

/**
 * Ingestion request metadata and response
 */
export interface IngestMetadataPart {
  url: string
  html: string
  metadata: HtdrMetadata
  assetManifest: PreflightAssetManifestItem[]
}

export interface IngestResponse {
  success: boolean
  docId: string
  readerUrl: string
}
