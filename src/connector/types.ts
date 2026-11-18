/**
 * Types and contracts for the htdr browser connector.
 */

import type {
  GMXmlHttpRequestFunction,
  GMXmlHttpRequestOptions,
  GMXmlHttpRequestResponse,
} from "../shared/ports.ts"
import type { AssetType, PreflightAssetManifestItem } from "../shared/types.ts"

export type { GMXmlHttpRequestFunction, GMXmlHttpRequestOptions, GMXmlHttpRequestResponse }

export type GMRegisterMenuCommandFunction = (
  name: string,
  fn: () => void,
  accessKey?: string,
) => void

export interface DiscoveredAsset {
  url: string
  type: AssetType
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
  omitCanonical?: boolean
}

export interface MountUiOptions {
  doc?: Document
  daemonUrl?: string
  onSave: () => Promise<void>
  canOpen?: () => boolean
  position?: ConnectorPosition
  onPositionChange?: (position: ConnectorPosition) => void
}

/** Fractions of the horizontal and vertical space available to move the control. */
export interface ConnectorPosition {
  x: number
  y: number
}

export interface ConnectorUiHandle {
  save(): Promise<void>
  updateStatus(message: string, progress?: number): void
  setReaderUrl(url: string | null): void
  remove(): void
}

export interface IngestManifestEntry extends PreflightAssetManifestItem {
  buffer?: Uint8Array
}
