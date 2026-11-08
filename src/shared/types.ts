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
  canonicalUrl?: string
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

export type AssetType =
  "stylesheet" | "image" | "video" | "audio" | "media" | "canvas" | "font" | "other"

/**
 * Preflight request and response types for CAS deduplication
 */
export interface PreflightAssetManifestItem {
  url: string
  hash: string // 16-hex character SHA-256 prefix
  contentType?: string
  name?: string
  assetType?: AssetType
}

export interface PreflightRequest {
  manifest: PreflightAssetManifestItem[]
}

export interface PreflightResponse {
  missingHashes: string[]
}

/**
 * Client-submitted metadata (optional hints from userscript/caller).
 * Daemon authoritatively manages id, sourceUrl, and capturedAt.
 */
export interface IngestClientMetadata {
  title?: string
  authors?: string[]
  date?: string
  doi?: string
  arxivId?: string
  abstract?: string
  [key: string]: unknown
}

/**
 * Ingestion request metadata and response
 */
export interface IngestMetadataPart {
  url: string
  html: string
  metadata?: IngestClientMetadata
  assetManifest: PreflightAssetManifestItem[]
}

export interface IngestSuccessResponse {
  success: true
  docId: string
  readerUrl: string
}

export interface IngestErrorResponse {
  success: false
  error: string
}

export type IngestResponse = IngestSuccessResponse | IngestErrorResponse

export interface IngestNewAssetBlob {
  hash: string
  contentType?: string
  name?: string
  dataBase64?: string
}

export interface IngestPayloadJSON {
  url: string
  html: string
  metadata?: IngestClientMetadata
  assetManifest: PreflightAssetManifestItem[]
  newAssetBlobs?: IngestNewAssetBlob[]
}
