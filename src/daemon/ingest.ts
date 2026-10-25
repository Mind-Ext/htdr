import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { INDEX_HTML_FILE } from "./config.ts"

export interface InjectOptions {
  docId?: string
  readerJsPath?: string
}

const HTDR_MARKER = 'data-htdr="true"'
const HTDR_INJECTED_MARKER = 'data-htdr-injected="true"'

/**
 * Injects the prebuilt htdr-reader.js bundle into document HTML if not already injected.
 */
export function injectAnnotationScript(html: string, options?: InjectOptions): string {
  if (
    html.includes(HTDR_MARKER) ||
    (html.includes(HTDR_INJECTED_MARKER) && html.includes("htdr-reader.js"))
  ) {
    return html
  }

  const readerJs = options?.readerJsPath ?? "/static/htdr-reader.js"
  const docId = options?.docId
  const metaTag = docId ? `  <meta name="htdr-doc-id" content="${docId}" ${HTDR_MARKER}>\n` : ""

  const jsTags = `
  <!-- htdr reader workspace -->
  <script src="${readerJs}" ${HTDR_MARKER}></script>
`

  let result = html

  // 1. Inject meta into <head>
  if (metaTag) {
    if (result.includes("</head>")) {
      result = result.replace("</head>", `${metaTag}</head>`)
    } else if (result.includes("<head>")) {
      result = result.replace("<head>", `<head>\n${metaTag}`)
    } else {
      result = `<head>\n${metaTag}</head>\n${result}`
    }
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
