/**
 * Types and contracts for the htdr browser connector.
 */

import type { PreflightAssetManifestItem } from "../shared/types.ts"

export interface GMXmlHttpRequestResponse {
  status: number
  statusText: string
  responseHeaders: string
  response: unknown
  responseText: string
}

export interface GMXmlHttpRequestOptions {
  method: "GET" | "POST" | "HEAD"
  url: string
  headers?: Record<string, string>
  data?: string | FormData | Blob
  responseType?: "text" | "arraybuffer" | "blob" | "json"
  timeout?: number
  onload?: (response: GMXmlHttpRequestResponse) => void
  onerror?: (error: unknown) => void
  ontimeout?: () => void
}

export type GMXmlHttpRequestFunction = (options: GMXmlHttpRequestOptions) => void

export type GMRegisterMenuCommandFunction = (
  name: string,
  fn: () => void,
  accessKey?: string,
) => void

export interface DiscoveredAsset {
  url: string
  type: "stylesheet" | "image" | "media" | "canvas" | "font" | "other"
  contentType?: string
  buffer?: Uint8Array
  hash?: string
  name?: string
}

export interface DomCloneOptions {
  pruneSelectors?: Record<string, string[]>
  hostname?: string
}

export interface CaptureOptions {
  doc?: Document
  url?: string
  daemonUrl?: string
  gmXhr?: GMXmlHttpRequestFunction
  fetchFn?: typeof fetch
  onProgress?: (status: string, percent?: number) => void
  autoRedirect?: boolean
}

export interface MountUiOptions {
  doc?: Document
  daemonUrl?: string
  onSave: () => Promise<void>
}

export interface ConnectorUiHandle {
  updateStatus(message: string, progress?: number): void
  showError(message: string): void
  setSaving(saving: boolean): void
  remove(): void
}

export interface IngestManifestEntry extends PreflightAssetManifestItem {
  buffer?: Uint8Array
}
