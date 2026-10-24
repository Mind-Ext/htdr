import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { INDEX_HTML_FILE } from "./config.ts"

export interface InjectOptions {
  docId?: string
  recogitoJsPath?: string
  recogitoCssPath?: string
  annotatorJsPath?: string
}

const HTDR_MARKER = 'data-htdr="true"'

/**
 * Injects RecogitoJS and HTDR annotation script into document HTML.
 */
export function injectAnnotationScript(html: string, options?: InjectOptions): string {
  if (html.includes(HTDR_MARKER)) {
    return html
  }

  const recogitoCss = options?.recogitoCssPath ?? "/static/recogito/text-annotator.css"
  const recogitoJs = options?.recogitoJsPath ?? "/static/recogito/text-annotator.umd.js"
  const annotatorJs = options?.annotatorJsPath ?? "/static/htdr-annotator.js"

  const docId = options?.docId
  const metaTag = docId ? `  <meta name="htdr-doc-id" content="${docId}" ${HTDR_MARKER}>\n` : ""
  const cssTag = `  <link rel="stylesheet" href="${recogitoCss}" ${HTDR_MARKER}>\n`

  const jsTags = `
  <!-- htdr annotation layer -->
  <script src="${recogitoJs}" ${HTDR_MARKER}></script>
  <script src="${annotatorJs}" ${HTDR_MARKER}></script>
`

  let result = html

  // 1. Inject meta and CSS into <head>
  if (result.includes("</head>")) {
    result = result.replace("</head>", `${metaTag}${cssTag}</head>`)
  } else if (result.includes("<head>")) {
    result = result.replace("<head>", `<head>\n${metaTag}${cssTag}`)
  } else {
    result = `<head>\n${metaTag}${cssTag}</head>\n${result}`
  }

  // 2. Inject JS before </body>
  if (result.includes("</body>")) {
    result = result.replace("</body>", `${jsTags}</body>`)
  } else {
    result = `${result}${jsTags}`
  }

  return result
}

/**
 * Injects annotation scripts into an index.html file on disk.
 */
export async function injectDocumentFile(
  pathOnDisk: string,
  explicitDocId?: string,
): Promise<{ success: boolean; filePath: string; docId: string }> {
  const fileStat = await stat(pathOnDisk)
  let targetFile = pathOnDisk
  let docId = explicitDocId

  if (fileStat.isDirectory()) {
    if (!docId) {
      docId = basename(pathOnDisk)
    }

    const defaultIndex = join(pathOnDisk, INDEX_HTML_FILE)
    let foundHtml: string | null = null

    try {
      await stat(defaultIndex)
      targetFile = defaultIndex
    } catch {
      const entries = await readdir(pathOnDisk, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith(".html")) {
          foundHtml = join(pathOnDisk, entry.name)
          break
        }
      }

      if (foundHtml) {
        targetFile = foundHtml
      } else {
        throw new Error(`No HTML file found in directory ${pathOnDisk}`)
      }
    }
  } else {
    if (!docId) {
      docId = basename(dirname(pathOnDisk))
    }
  }

  const rawHtml = await readFile(targetFile, "utf8")
  const injected = injectAnnotationScript(rawHtml, { docId })

  if (injected !== rawHtml) {
    await writeFile(targetFile, injected, "utf8")
  }

  // If we injected a non-index HTML file inside a document directory and index.html doesn't exist, create index.html
  if (fileStat.isDirectory() && basename(targetFile) !== INDEX_HTML_FILE) {
    const indexPath = join(pathOnDisk, INDEX_HTML_FILE)
    try {
      await stat(indexPath)
    } catch {
      await writeFile(indexPath, injected, "utf8")
    }
  }

  return {
    success: true,
    filePath: targetFile,
    docId: docId || "unknown",
  }
}
