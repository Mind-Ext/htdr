import { readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  getDocumentsDir,
  getSharedAssetsDir,
  HTDR_DATA_JS_FILE,
  INDEX_HTML_FILE,
} from "./config.ts"
import { ensureDir } from "./fs_util.ts"
import { normalizeDocId } from "./normalize.ts"
import {
  computeHash16,
  ensureSharedReaderBundle,
  findSharedAssetByHash,
  isSharedAsset,
  linkOrCopyAsset,
  readAssetsJson,
  resolveAssetExtension,
  saveSharedAsset,
  updateAssetsJson,
} from "./cas.ts"
import {
  type AssetType,
  type HtdrData,
  type IngestClientMetadata,
  type IngestNewAssetBlob,
  type IngestSuccessResponse,
  type PreflightAssetManifestItem,
  type PreflightRequest,
  type PreflightResponse,
  type W3CAnnotation,
} from "../shared/types.ts"
import {
  MAX_FONT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_OTHER_ASSET_BYTES,
  MAX_STYLESHEET_BYTES,
} from "../shared/settings.ts"
import { normalizeAuthors } from "../shared/author.ts"
import { stripUrlHash } from "../shared/canonical_url.ts"
import { formatDate } from "../shared/date.ts"
import { readHtdrDataFile, serializeHtdrData } from "./storage.ts"
import { extractCanonicalUrlFromHtml, extractDocumentMetadata } from "./metadata.ts"
import { loadSettings } from "./settings.ts"
import {
  computeCssRelativePath,
  extractCssUrls,
  rewriteCss,
  type DiscoveredCssAsset,
} from "./css_rewrite.ts"
import { getInlineStylesheets, lookupAssetRelativePath, rewriteDom } from "./dom_rewrite.ts"

/**
 * Resolves a clean, filesystem-safe filename for document-specific assets.
 * Preserves original natural filenames (e.g. "performance.png"), falling back to
 * <hash>_<filename> on collision, or <hash>.<ext> for anonymous assets.
 */
export function resolveDocAssetFilename(
  urlOrName: string | undefined,
  hash: string,
  ext: string,
  usedFilenames: Set<string>,
): string {
  let baseName = ""
  if (urlOrName) {
    try {
      const clean = urlOrName.startsWith("http")
        ? new URL(urlOrName).pathname
        : urlOrName.split(/[?#]/)[0]
      const parts = clean.split("/").filter((p) => p.length > 0)
      if (parts.length > 0) {
        baseName = parts[parts.length - 1]
      }
    } catch {
      // ignore
    }
  }

  // If baseName is invalid or contains path separators or has no extension, fallback
  if (!baseName || baseName.includes("\\") || baseName.length < 2) {
    baseName = `${hash}${ext}`
  } else if (!baseName.includes(".")) {
    baseName += ext
  }

  // Disambiguate on collision
  if (!usedFilenames.has(baseName)) {
    usedFilenames.add(baseName)
    return baseName
  }

  const disambiguated = `${hash}_${baseName}`
  usedFilenames.add(disambiguated)
  return disambiguated
}

/**
 * Resolves the maximum allowed byte size for an asset based on its type, MIME, URL/filename, and user settings.
 */
export function resolveAssetMaxBytes(
  options: {
    assetType?: AssetType
    contentType?: string
    urlOrName?: string
  },
  settings: { maxVideoSizeMb: number; maxAudioSizeMb: number },
): number {
  const type = options.assetType
  const mime = (options.contentType ?? "").toLowerCase()
  const cleanPath = (options.urlOrName ?? "").split(/[?#]/)[0].toLowerCase()

  // 1. Explicit assetType takes precedence
  if (type === "video" || type === "media") {
    return Math.max(0, settings.maxVideoSizeMb) * 1024 * 1024
  }
  if (type === "audio") {
    return Math.max(0, settings.maxAudioSizeMb) * 1024 * 1024
  }
  if (type === "stylesheet") {
    return MAX_STYLESHEET_BYTES
  }
  if (type === "font") {
    return MAX_FONT_BYTES
  }
  if (type === "image" || type === "canvas") {
    return MAX_IMAGE_BYTES
  }

  // 2. MIME contentType takes next precedence
  if (mime.startsWith("video/")) {
    return Math.max(0, settings.maxVideoSizeMb) * 1024 * 1024
  }
  if (mime.startsWith("audio/")) {
    return Math.max(0, settings.maxAudioSizeMb) * 1024 * 1024
  }
  if (mime.includes("text/css")) {
    return MAX_STYLESHEET_BYTES
  }
  if (mime.startsWith("font/") || mime.includes("font")) {
    return MAX_FONT_BYTES
  }
  if (mime.startsWith("image/")) {
    return MAX_IMAGE_BYTES
  }

  // 3. Fallback to URL pathname extension (without query or fragment)
  if (/\.(mp4|webm|mov|ogv)$/i.test(cleanPath)) {
    return Math.max(0, settings.maxVideoSizeMb) * 1024 * 1024
  }
  if (/\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(cleanPath)) {
    return Math.max(0, settings.maxAudioSizeMb) * 1024 * 1024
  }
  if (/\.css$/i.test(cleanPath)) {
    return MAX_STYLESHEET_BYTES
  }
  if (/\.(woff2?|ttf|otf|eot)$/i.test(cleanPath)) {
    return MAX_FONT_BYTES
  }
  if (/\.(png|jpe?g|gif|svg|webp|avif|ico)$/i.test(cleanPath)) {
    return MAX_IMAGE_BYTES
  }
  return MAX_OTHER_ASSET_BYTES
}

/**
 * Reads an HTTP response body while enforcing a strict byte ceiling via Content-Length and streaming chunks.
 */
async function readResponseWithLimit(resp: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (maxBytes <= 0) {
    await resp.body?.cancel().catch(() => {})
    return null
  }
  const cl = resp.headers.get("content-length")
  const declared = cl ? Number.parseInt(cl, 10) : NaN
  if (Number.isFinite(declared) && declared > maxBytes) {
    await resp.body?.cancel().catch(() => {})
    return null
  }
  if (!resp.body) {
    const buf = new Uint8Array(await resp.arrayBuffer())
    return buf.byteLength <= maxBytes ? buf : null
  }
  const reader = resp.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          return null
        }
        chunks.push(value)
      }
    }
  } finally {
    reader.releaseLock()
  }
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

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
   * Checks whether any document ingestions are currently in-flight.
   */
  hasInFlightIngestions(): boolean {
    return this.inFlightIngestions.size > 0
  }

  /**
   * Awaits all currently in-flight document ingestions.
   */
  async waitForInFlightIngestions(): Promise<void> {
    while (this.inFlightIngestions.size > 0) {
      const active = Array.from(this.inFlightIngestions.values())
      await Promise.allSettled(active)
    }
  }

  /**
   * Preflight check: scans shared_assets/ and returns hashes not yet present.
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
    const cleanUrl = stripUrlHash(params.url)
    const rawCanonicalUrl =
      extractCanonicalUrlFromHtml(params.html) ||
      (typeof params.metadata?.canonicalUrl === "string" ? params.metadata.canonicalUrl : undefined)
    const canonicalUrl = rawCanonicalUrl ? stripUrlHash(rawCanonicalUrl) : undefined
    const docId = await normalizeDocId(cleanUrl, canonicalUrl)

    // 2. Concurrency Lock: coalesce duplicate requests for same docId
    const existingPromise = this.inFlightIngestions.get(docId)
    if (existingPromise) {
      return await existingPromise
    }

    const ingestPromise = this.executeIngest(docId, { ...params, url: cleanUrl }, canonicalUrl)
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
    canonicalUrl?: string,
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
    const manifestItemsByHash = new Map<string, PreflightAssetManifestItem[]>()
    for (const item of manifest) {
      if (item.hash) {
        const list = manifestItemsByHash.get(item.hash) || []
        list.push(item)
        manifestItemsByHash.set(item.hash, list)
      }
    }

    const settings = await loadSettings(this.archiveDir)
    const assetMap = new Map<string, string>()
    const usedDocFilenames = new Set<string>()
    const cssFilesToProcess: Array<{ path: string; sourceUrl?: string; isShared: boolean }> = []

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
        const hash = blob.hash || (await computeHash16(blob.data))
        processedHashes.add(hash)

        // Manifest lookup for url or content-type hints
        const matchingItems = manifestItemsByHash.get(hash) || []
        const firstItem = matchingItems[0]
        const contentType = blob.contentType || firstItem?.contentType
        const rawName = blob.name || firstItem?.name
        const name = rawName && rawName !== "asset" && rawName !== "blob" ? rawName : undefined
        const maxBytes = resolveAssetMaxBytes(
          {
            assetType: firstItem?.assetType,
            contentType,
            urlOrName: name || firstItem?.url,
          },
          settings,
        )
        if (blob.data.byteLength > maxBytes) {
          continue
        }
        const ext = resolveAssetExtension(contentType, blob.data, name || firstItem?.url)
        const size = blob.data.byteLength

        const isShared = isSharedAsset({
          contentType,
          extension: ext,
          size,
          urlOrName: name || firstItem?.url,
          isCanvasOrBlob: name?.startsWith("blob_") || name?.startsWith("canvas_"),
        })

        if (isShared) {
          // Save to central CAS
          const savedCasFilename = await saveSharedAsset(this.archiveDir, hash, ext, blob.data)
          // Link into staging shared_assets
          const sourceCasPath = join(getSharedAssetsDir(this.archiveDir), savedCasFilename)
          const targetPath = join(stagingSharedDir, savedCasFilename)
          await linkOrCopyAsset(sourceCasPath, targetPath)

          assetMap.set(savedCasFilename, `./shared_assets/${savedCasFilename}`)
          for (const item of matchingItems) {
            if (item.url) {
              newAssetsJsonEntries[item.url] = savedCasFilename
              assetMap.set(item.url, `./shared_assets/${savedCasFilename}`)
            }
          }
          if (name) {
            assetMap.set(name, `./shared_assets/${savedCasFilename}`)
          }
          if (savedCasFilename.endsWith(".css")) {
            cssFilesToProcess.push({
              path: targetPath,
              sourceUrl: firstItem?.url,
              isShared: true,
            })
          }
        } else {
          // Document-specific asset
          const filename = resolveDocAssetFilename(
            name || firstItem?.url,
            hash,
            ext,
            usedDocFilenames,
          )
          const targetPath = join(stagingAssetsDir, filename)
          await writeFile(targetPath, blob.data)

          const relPath = `./assets/${filename}`
          assetMap.set(filename, relPath)
          for (const item of matchingItems) {
            if (item.url) {
              assetMap.set(item.url, relPath)
            }
          }
          if (name) {
            assetMap.set(name, relPath)
          }
          if (filename.endsWith(".css")) {
            cssFilesToProcess.push({
              path: targetPath,
              sourceUrl: firstItem?.url,
              isShared: false,
            })
          }
        }
      }

      // 2. Link existing shared CAS assets declared in assetManifest, or queue for concurrent fallback fetch
      const fallbackItems: PreflightAssetManifestItem[] = []
      for (const item of manifest) {
        if (item.hash && processedHashes.has(item.hash)) continue

        const existingFilename = item.hash
          ? await findSharedAssetByHash(this.archiveDir, item.hash)
          : null
        if (existingFilename) {
          const sourceCasPath = join(getSharedAssetsDir(this.archiveDir), existingFilename)
          const targetPath = join(stagingSharedDir, existingFilename)
          await linkOrCopyAsset(sourceCasPath, targetPath)
          newAssetsJsonEntries[item.url] = existingFilename

          assetMap.set(item.url, `./shared_assets/${existingFilename}`)
          assetMap.set(existingFilename, `./shared_assets/${existingFilename}`)
          if (item.name) {
            assetMap.set(item.name, `./shared_assets/${existingFilename}`)
          }
          if (existingFilename.endsWith(".css")) {
            cssFilesToProcess.push({
              path: targetPath,
              sourceUrl: item.url,
              isShared: true,
            })
          }
        } else if (item.url && /^https?:\/\//i.test(item.url)) {
          const initialMaxBytes = resolveAssetMaxBytes(
            {
              assetType: item.assetType,
              contentType: item.contentType,
              urlOrName: item.name || item.url,
            },
            settings,
          )
          if (initialMaxBytes > 0) {
            fallbackItems.push(item)
          }
        }
      }

      if (fallbackItems.length > 0) {
        const fetchedResults = new Array<{
          item: PreflightAssetManifestItem
          buffer: Uint8Array
          fetchedContentType?: string
        } | null>(fallbackItems.length).fill(null)
        let nextIdx = 0
        const workerCount = Math.min(4, fallbackItems.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (nextIdx < fallbackItems.length) {
              const i = nextIdx++
              const item = fallbackItems[i]
              try {
                const resp = await fetch(item.url, { signal: AbortSignal.timeout(30000) })
                if (resp.ok) {
                  const fetchedContentType =
                    resp.headers.get("content-type") || item.contentType || undefined
                  const maxBytes = resolveAssetMaxBytes(
                    {
                      assetType: item.assetType,
                      contentType: fetchedContentType,
                      urlOrName: item.name || item.url,
                    },
                    settings,
                  )
                  const buffer = await readResponseWithLimit(resp, maxBytes)
                  if (buffer) {
                    fetchedResults[i] = { item, buffer, fetchedContentType }
                  }
                }
              } catch (err) {
                console.warn(`[htdr] Fallback fetch failed for ${item.url}:`, err)
              }
            }
          }),
        )

        for (const res of fetchedResults) {
          if (!res) continue
          const { item, buffer, fetchedContentType } = res
          const hash = await computeHash16(buffer)
          const ext = resolveAssetExtension(fetchedContentType, buffer, item.url)
          const isShared = isSharedAsset({
            contentType: fetchedContentType,
            extension: ext,
            size: buffer.byteLength,
            urlOrName: item.url,
          })

          if (isShared) {
            const savedCasFilename = await saveSharedAsset(this.archiveDir, hash, ext, buffer)
            const sourceCasPath = join(getSharedAssetsDir(this.archiveDir), savedCasFilename)
            const targetPath = join(stagingSharedDir, savedCasFilename)
            await linkOrCopyAsset(sourceCasPath, targetPath)
            newAssetsJsonEntries[item.url] = savedCasFilename

            assetMap.set(item.url, `./shared_assets/${savedCasFilename}`)
            assetMap.set(savedCasFilename, `./shared_assets/${savedCasFilename}`)
            if (item.name) {
              assetMap.set(item.name, `./shared_assets/${savedCasFilename}`)
            }
            if (savedCasFilename.endsWith(".css")) {
              cssFilesToProcess.push({
                path: targetPath,
                sourceUrl: item.url,
                isShared: true,
              })
            }
          } else {
            const filename = resolveDocAssetFilename(
              item.name || item.url,
              hash,
              ext,
              usedDocFilenames,
            )
            const targetPath = join(stagingAssetsDir, filename)
            await writeFile(targetPath, buffer)

            const relPath = `./assets/${filename}`
            assetMap.set(item.url, relPath)
            if (item.name) {
              assetMap.set(item.name, relPath)
            }
            if (filename.endsWith(".css")) {
              cssFilesToProcess.push({
                path: targetPath,
                sourceUrl: item.url,
                isShared: false,
              })
            }
          }
        }
      }

      // Secondary subresources in CSS & CSS AST rewriting (Copy-on-Write)
      const existingAssetsJson = await readAssetsJson(this.archiveDir)
      const processedCssPaths = new Set<string>()
      const hasArchivedCssFont = (url: string) =>
        Boolean(lookupAssetRelativePath(url, params.url, assetMap))

      const captureCssAsset = async (disc: DiscoveredCssAsset) => {
        if (
          disc.assetType
            ? hasArchivedCssFont(disc.resolvedUrl)
            : assetMap.has(disc.resolvedUrl) || assetMap.has(disc.rawUrl)
        ) {
          return
        }
        let casFilename =
          newAssetsJsonEntries[disc.resolvedUrl] || existingAssetsJson[disc.resolvedUrl] || null

        if (casFilename) {
          const sourcePath = join(getSharedAssetsDir(this.archiveDir), casFilename)
          try {
            const fileStat = await stat(sourcePath)
            if (fileStat.isFile()) {
              const targetPath = join(stagingSharedDir, casFilename)
              await linkOrCopyAsset(sourcePath, targetPath)
              assetMap.set(disc.resolvedUrl, `./shared_assets/${casFilename}`)
              if (!disc.assetType) assetMap.set(disc.rawUrl, `./shared_assets/${casFilename}`)
              if (casFilename.endsWith(".css")) {
                cssFilesToProcess.push({
                  path: targetPath,
                  sourceUrl: disc.resolvedUrl,
                  isShared: true,
                })
              }
            } else {
              casFilename = null
            }
          } catch {
            casFilename = null
          }
        }

        if (!casFilename && /^https?:\/\//i.test(disc.resolvedUrl)) {
          try {
            const resp = await fetch(disc.resolvedUrl, { signal: AbortSignal.timeout(15000) })
            if (resp.ok) {
              const mime = resp.headers.get("content-type") || undefined
              const maxBytes = resolveAssetMaxBytes(
                { assetType: disc.assetType, contentType: mime, urlOrName: disc.resolvedUrl },
                settings,
              )
              const buf = await readResponseWithLimit(resp, maxBytes)
              if (!buf) return
              const h = await computeHash16(buf)
              const ext = resolveAssetExtension(mime, buf, disc.resolvedUrl)
              const isShared = isSharedAsset({
                contentType: mime,
                extension: ext,
                size: buf.byteLength,
                urlOrName: disc.resolvedUrl,
              })

              if (isShared) {
                casFilename = await saveSharedAsset(this.archiveDir, h, ext, buf)
                const sourcePath = join(getSharedAssetsDir(this.archiveDir), casFilename)
                const targetPath = join(stagingSharedDir, casFilename)
                await linkOrCopyAsset(sourcePath, targetPath)
                newAssetsJsonEntries[disc.resolvedUrl] = casFilename
                assetMap.set(disc.resolvedUrl, `./shared_assets/${casFilename}`)
                if (!disc.assetType) assetMap.set(disc.rawUrl, `./shared_assets/${casFilename}`)
                if (casFilename.endsWith(".css")) {
                  cssFilesToProcess.push({
                    path: targetPath,
                    sourceUrl: disc.resolvedUrl,
                    isShared: true,
                  })
                }
              } else {
                const docFilename = resolveDocAssetFilename(
                  disc.resolvedUrl,
                  h,
                  ext,
                  usedDocFilenames,
                )
                const targetPath = join(stagingAssetsDir, docFilename)
                await writeFile(targetPath, buf)
                assetMap.set(disc.resolvedUrl, `./assets/${docFilename}`)
                if (!disc.assetType) assetMap.set(disc.rawUrl, `./assets/${docFilename}`)
                if (docFilename.endsWith(".css")) {
                  cssFilesToProcess.push({
                    path: targetPath,
                    sourceUrl: disc.resolvedUrl,
                    isShared: false,
                  })
                }
              }
            }
          } catch (err) {
            console.warn(
              `[htdr] Secondary CSS subresource fetch failed for ${disc.resolvedUrl}:`,
              err,
            )
          }
        }
      }

      const captureCssAssets = async (cssText: string, sourceUrl?: string, fontsOnly = false) => {
        const discovered = extractCssUrls(cssText, sourceUrl, { fontsOnly })
        for (const asset of discovered) await captureCssAsset(asset)

        // If the preferred font could not be archived, try the original fallbacks.
        if (
          discovered.some(
            (asset) => asset.assetType === "font" && !hasArchivedCssFont(asset.resolvedUrl),
          )
        ) {
          const attempted = new Set(discovered.map((asset) => asset.resolvedUrl))
          const candidates = extractCssUrls(cssText, sourceUrl, {
            fontsOnly: true,
            canUseWoff2: hasArchivedCssFont,
          })
          for (const candidate of candidates) {
            if (!attempted.has(candidate.resolvedUrl)) await captureCssAsset(candidate)
          }
        }
      }

      const inlineCss = getInlineStylesheets(params.html, params.url)
      for (const css of inlineCss.styles) await captureCssAssets(css, inlineCss.baseUrl, true)

      for (const cssEntry of cssFilesToProcess) {
        if (processedCssPaths.has(cssEntry.path)) continue
        processedCssPaths.add(cssEntry.path)

        try {
          const cssText = await readFile(cssEntry.path, "utf8")
          await captureCssAssets(cssText, cssEntry.sourceUrl)

          const rewriteRes = rewriteCss(cssText, {
            cssSourceUrl: cssEntry.sourceUrl,
            isInline: false,
            canUseWoff2: hasArchivedCssFont,
            resolveRelativePath: (resolvedUrl, rawUrl) => {
              const docRelPath =
                lookupAssetRelativePath(resolvedUrl, cssEntry.sourceUrl || params.url, assetMap) ||
                lookupAssetRelativePath(rawUrl, cssEntry.sourceUrl || params.url, assetMap)
              if (!docRelPath) return null
              const cssDir = cssEntry.isShared ? "shared_assets" : "assets"
              return computeCssRelativePath(docRelPath, cssDir)
            },
          })

          if (rewriteRes.modified) {
            // Copy-on-Write: remove hardlink first so master CAS file in shared_assets is not modified
            try {
              await rm(cssEntry.path)
            } catch {
              // ignore
            }
            await writeFile(cssEntry.path, rewriteRes.css, "utf8")
          }
        } catch (err) {
          console.warn(`[htdr] Could not rewrite CSS file ${cssEntry.path}:`, err)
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

      const rawCanonical =
        canonicalUrl ||
        extractCanonicalUrlFromHtml(params.html) ||
        (typeof clientMeta?.canonicalUrl === "string" ? clientMeta.canonicalUrl : undefined)
      const resolvedCanonical = rawCanonical ? stripUrlHash(rawCanonical) : undefined

      const mergedMeta = {
        ...autoMetadata,
        ...clientMeta,
      }
      const normalizedAuthors = normalizeAuthors(mergedMeta.authors)
      const normalizedDate =
        typeof mergedMeta.date === "string" && mergedMeta.date.trim()
          ? formatDate(mergedMeta.date)
          : undefined

      const htdrData: HtdrData = {
        metadata: {
          ...mergedMeta,
          authors: normalizedAuthors,
          date: normalizedDate || undefined,
          id: docId,
          canonicalUrl: resolvedCanonical || undefined,
          sourceUrl: params.url,
          capturedAt: new Date().toISOString(),
        },
        annotations: preservedAnnotations,
      }
      await writeFile(join(stagingDir, HTDR_DATA_JS_FILE), serializeHtdrData(htdrData), "utf8")

      // DOM Rewriting & synthetic provenance auditing
      const domResult = await rewriteDom(params.html, {
        pageUrl: params.url,
        canonicalUrl: resolvedCanonical || undefined,
        metadata: htdrData.metadata,
        assetMap,
        scriptWhitelist: settings.scriptWhitelist,
      })

      // Save any extracted large data: URIs to assets/
      for (const extracted of domResult.extractedDataUris) {
        await writeFile(join(stagingAssetsDir, extracted.filename), extracted.data)
      }

      await writeFile(join(stagingDir, INDEX_HTML_FILE), domResult.html, "utf8")

      // 6. Update assets.json atomically if new mappings exist
      if (Object.keys(newAssetsJsonEntries).length > 0) {
        await updateAssetsJson(this.archiveDir, newAssetsJsonEntries)
      }

      // 7. Atomic Swap into documents/<docId>/
      let targetExists = false
      try {
        const dirStat = await stat(targetDocDir)
        if (dirStat.isDirectory()) {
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
        await rename(targetDocDir, trashDir)
        await rename(stagingDir, targetDocDir)
        try {
          await rm(trashDir, { recursive: true, force: true })
        } catch {
          // ignore trash cleanup failure
        }
      } else {
        await rename(stagingDir, targetDocDir)
      }

      return {
        success: true,
        docId,
        readerUrl: `http://${this.host}:${this.port}/read/${docId}/`,
      }
    } catch (error) {
      // Auto-cleanup on error
      try {
        await rm(stagingDir, { recursive: true, force: true })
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
    const entries = await readdir(docsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        (entry.name.startsWith(".staging_") || entry.name.startsWith(".trash_"))
      ) {
        const fullPath = join(docsDir, entry.name)
        try {
          await rm(fullPath, { recursive: true, force: true })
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
