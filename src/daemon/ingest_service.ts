import { join } from "@std/path"
import { ensureDir } from "@std/fs"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  getDocumentsDir,
  HTDR_DATA_JS_FILE,
  INDEX_HTML_FILE,
} from "./config.ts"
import { normalizeDocId } from "./normalize.ts"
import {
  computeHash16,
  ensureSharedReaderBundle,
  findSharedAssetByHash,
  isSharedAsset,
  linkOrCopyAsset,
  resolveAssetExtension,
  saveSharedAsset,
  updateAssetsJson,
} from "./cas.ts"
import {
  type HtdrData,
  type IngestClientMetadata,
  type IngestNewAssetBlob,
  type IngestSuccessResponse,
  type PreflightAssetManifestItem,
  type PreflightRequest,
  type PreflightResponse,
  type W3CAnnotation,
} from "../shared/types.ts"
import { readHtdrDataFile, serializeHtdrData } from "./storage.ts"
import { extractCanonicalUrlFromHtml, extractDocumentMetadata } from "./metadata.ts"

export interface UploadedBlobItem {
  hash?: string
  data: Uint8Array
  contentType?: string
  name?: string
}

export interface IngestServiceOptions {
  archiveDir: string
  host?: string
  port?: number
}

export class IngestionService {
  private archiveDir: string
  private host: string
  private port: number
  private inFlightIngestions = new Map<string, Promise<IngestSuccessResponse>>()

  constructor(options: IngestServiceOptions) {
    this.archiveDir = options.archiveDir
    this.host = options.host ?? DEFAULT_HOST
    this.port = options.port ?? DEFAULT_PORT
  }

  getArchiveDir(): string {
    return this.archiveDir
  }

  /**
   * Preflight check: scans .shared_assets/ and returns hashes not yet present.
   */
  async preflight(req: PreflightRequest): Promise<PreflightResponse> {
    const missingHashes: string[] = []

    for (const item of req.manifest) {
      if (!item.hash) continue
      const found = await findSharedAssetByHash(this.archiveDir, item.hash)
      if (!found) {
        missingHashes.push(item.hash)
      }
    }

    return { missingHashes }
  }

  /**
   * Ingests document HTML, metadata, and asset blobs into CAS and flat document folder.
   */
  async ingest(params: {
    url: string
    html: string
    metadata?: IngestClientMetadata
    assetManifest?: PreflightAssetManifestItem[]
    uploadedBlobs?: Map<string, UploadedBlobItem>
    jsonBlobs?: IngestNewAssetBlob[]
  }): Promise<IngestSuccessResponse> {
    // 1. Invariant Document ID
    const canonicalUrl = extractCanonicalUrlFromHtml(params.html) ||
      (params.metadata?.canonicalUrl as string | undefined)
    const docId = await normalizeDocId(params.url, canonicalUrl)

    // 2. Concurrency Lock: coalesce duplicate requests for same docId
    const existingPromise = this.inFlightIngestions.get(docId)
    if (existingPromise) {
      return await existingPromise
    }

    const ingestPromise = this.executeIngest(docId, params)
    this.inFlightIngestions.set(docId, ingestPromise)

    try {
      return await ingestPromise
    } finally {
      this.inFlightIngestions.delete(docId)
    }
  }

  private async executeIngest(
    docId: string,
    params: {
      url: string
      html: string
      metadata?: IngestClientMetadata
      assetManifest?: PreflightAssetManifestItem[]
      uploadedBlobs?: Map<string, UploadedBlobItem>
      jsonBlobs?: IngestNewAssetBlob[]
    },
  ): Promise<IngestSuccessResponse> {
    const documentsDir = getDocumentsDir(this.archiveDir)
    await ensureDir(documentsDir)

    // Staging sandbox directory
    const stagingDir = join(
      documentsDir,
      `.staging_${docId}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
    )
    const stagingAssetsDir = join(stagingDir, "assets")
    const stagingSharedDir = join(stagingDir, "shared_assets")

    await ensureDir(stagingAssetsDir)
    await ensureDir(stagingSharedDir)

    const newAssetsJsonEntries: Record<string, string> = {}
    const manifest = params.assetManifest ?? []
    const manifestMap = new Map<string, PreflightAssetManifestItem>()
    for (const item of manifest) {
      if (item.hash) {
        manifestMap.set(item.hash, item)
      }
    }

    try {
      // 1. Process uploaded blobs (multipart parts or JSON blobs)
      const blobsToProcess: UploadedBlobItem[] = []

      if (params.uploadedBlobs) {
        for (const blob of params.uploadedBlobs.values()) {
          blobsToProcess.push(blob)
        }
      }

      if (params.jsonBlobs) {
        for (const jb of params.jsonBlobs) {
          let data: Uint8Array
          if (jb.dataBase64) {
            const binaryString = atob(jb.dataBase64)
            const len = binaryString.length
            const bytes = new Uint8Array(len)
            for (let i = 0; i < len; i++) {
              bytes[i] = binaryString.charCodeAt(i)
            }
            data = bytes
          } else {
            data = new Uint8Array()
          }
          blobsToProcess.push({
            hash: jb.hash,
            data,
            contentType: jb.contentType,
            name: jb.name,
          })
        }
      }

      const processedHashes = new Set<string>()

      for (const blob of blobsToProcess) {
        const hash = blob.hash || await computeHash16(blob.data)
        processedHashes.add(hash)

        // Manifest lookup for url or content-type hints
        const manifestItem = manifestMap.get(hash)
        const contentType = blob.contentType || manifestItem?.contentType
        const name = blob.name || manifestItem?.name
        const ext = resolveAssetExtension(contentType, blob.data, name)
        const size = blob.data.byteLength

        const isShared = isSharedAsset({
          contentType,
          size,
          urlOrName: name || manifestItem?.url,
          isCanvasOrBlob: name?.startsWith("blob_") || name?.startsWith("canvas_"),
        })

        if (isShared) {
          // Save to central CAS
          const savedCasFilename = await saveSharedAsset(this.archiveDir, hash, ext, blob.data)
          // Link into staging shared_assets
          const sourceCasPath = join(this.archiveDir, ".shared_assets", savedCasFilename)
          const targetPath = join(stagingSharedDir, savedCasFilename)
          await linkOrCopyAsset(sourceCasPath, targetPath)

          if (manifestItem?.url) {
            newAssetsJsonEntries[manifestItem.url] = savedCasFilename
          }
        } else {
          // Document-specific asset
          const filename = name && !name.includes("/") && !name.includes("\\")
            ? name
            : `${hash}${ext}`
          await Deno.writeFile(join(stagingAssetsDir, filename), blob.data)
        }
      }

      // 2. Link existing shared CAS assets declared in assetManifest
      for (const item of manifest) {
        if (processedHashes.has(item.hash)) continue

        const existingFilename = await findSharedAssetByHash(this.archiveDir, item.hash)
        if (existingFilename) {
          const sourceCasPath = join(this.archiveDir, ".shared_assets", existingFilename)
          const targetPath = join(stagingSharedDir, existingFilename)
          await linkOrCopyAsset(sourceCasPath, targetPath)
          newAssetsJsonEntries[item.url] = existingFilename
        } else if (item.url && /^https?:\/\//i.test(item.url)) {
          // Fallback fetcher for secondary subresources or missing blobs
          try {
            const resp = await fetch(item.url, { signal: AbortSignal.timeout(15000) })
            if (resp.ok) {
              const buffer = new Uint8Array(await resp.arrayBuffer())
              const hash = await computeHash16(buffer)
              const fetchedContentType = resp.headers.get("content-type") || item.contentType ||
                undefined
              const ext = resolveAssetExtension(fetchedContentType, buffer, item.url)
              const isShared = isSharedAsset({
                contentType: fetchedContentType,
                size: buffer.byteLength,
                urlOrName: item.url,
              })

              if (isShared) {
                const savedCasFilename = await saveSharedAsset(this.archiveDir, hash, ext, buffer)
                const sourceCasPath = join(this.archiveDir, ".shared_assets", savedCasFilename)
                const targetPath = join(stagingSharedDir, savedCasFilename)
                await linkOrCopyAsset(sourceCasPath, targetPath)
                newAssetsJsonEntries[item.url] = savedCasFilename
              } else {
                const filename = item.name || `${hash}${ext}`
                await Deno.writeFile(join(stagingAssetsDir, filename), buffer)
              }
            }
          } catch (err) {
            console.warn(`[htdr] Fallback fetch failed for ${item.url}:`, err)
          }
        }
      }

      // 3. Ensure static reader bundle is present and linked into staging
      const readerMasterPath = await ensureSharedReaderBundle(this.archiveDir)
      await linkOrCopyAsset(readerMasterPath, join(stagingSharedDir, "htdr-reader.js"))

      // 4. Annotation preservation on re-ingestion
      const targetDocDir = join(documentsDir, docId)
      let preservedAnnotations: W3CAnnotation[] = []
      try {
        const existingDataPath = join(targetDocDir, HTDR_DATA_JS_FILE)
        const existingData = await readHtdrDataFile(existingDataPath)
        if (Array.isArray(existingData.annotations) && existingData.annotations.length > 0) {
          preservedAnnotations = existingData.annotations
        }
      } catch {
        // Doc didn't exist or had no annotations
      }

      // 5. Write htdr-data.js and index.html in staging
      const autoMetadata = await extractDocumentMetadata(params.html, params.url)
      const clientMeta = params.metadata ?? {}

      const htdrData: HtdrData = {
        metadata: {
          ...autoMetadata,
          ...clientMeta,
          id: docId,
          sourceUrl: params.url,
          capturedAt: new Date().toISOString(),
        },
        annotations: preservedAnnotations,
      }
      await Deno.writeTextFile(
        join(stagingDir, HTDR_DATA_JS_FILE),
        serializeHtdrData(htdrData),
      )
      await Deno.writeTextFile(
        join(stagingDir, INDEX_HTML_FILE),
        params.html,
      )

      // 6. Update assets.json atomically if new mappings exist
      if (Object.keys(newAssetsJsonEntries).length > 0) {
        await updateAssetsJson(this.archiveDir, newAssetsJsonEntries)
      }

      // 7. Atomic Swap into documents/<docId>/
      let targetExists = false
      try {
        const stat = await Deno.stat(targetDocDir)
        if (stat.isDirectory) {
          targetExists = true
        }
      } catch {
        targetExists = false
      }

      if (targetExists) {
        const trashDir = join(
          documentsDir,
          `.trash_${docId}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
        )
        await Deno.rename(targetDocDir, trashDir)
        await Deno.rename(stagingDir, targetDocDir)
        try {
          await Deno.remove(trashDir, { recursive: true })
        } catch {
          // ignore trash cleanup failure
        }
      } else {
        await Deno.rename(stagingDir, targetDocDir)
      }

      return {
        success: true,
        docId,
        readerUrl: `http://${this.host}:${this.port}/read/${docId}/`,
      }
    } catch (error) {
      // Auto-cleanup on error
      try {
        await Deno.remove(stagingDir, { recursive: true })
      } catch {
        // ignore
      }
      throw error
    }
  }
}

/**
 * Scans documents/ directory and purges leftover .staging_* and .trash_* directories.
 */
export async function cleanupStagingDirectories(archiveDir: string): Promise<number> {
  const docsDir = getDocumentsDir(archiveDir)
  let count = 0
  try {
    for await (const entry of Deno.readDir(docsDir)) {
      if (
        entry.isDirectory &&
        (entry.name.startsWith(".staging_") || entry.name.startsWith(".trash_"))
      ) {
        const fullPath = join(docsDir, entry.name)
        try {
          await Deno.remove(fullPath, { recursive: true })
          count++
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // docsDir does not exist yet
  }
  return count
}
