import { basename, dirname, join } from "@std/path"
import { INDEX_HTML_FILE } from "../config.ts"

export interface InjectOptions {
  paperId?: string
  recogitoJsPath?: string
  recogitoCssPath?: string
  annotatorJsPath?: string
}

const HTDR_MARKER = 'data-htdr="true"'

/**
 * Injects RecogitoJS and HTDR annotation script into paper HTML.
 */
export function injectAnnotationScript(html: string, options?: InjectOptions): string {
  if (html.includes(HTDR_MARKER)) {
    return html
  }

  const recogitoCss = options?.recogitoCssPath ?? "/static/recogito/text-annotator.css"
  const recogitoJs = options?.recogitoJsPath ?? "/static/recogito/text-annotator.umd.js"
  const annotatorJs = options?.annotatorJsPath ?? "/static/htdr-annotator.js"

  const metaTag = options?.paperId
    ? `  <meta name="htdr-paper-id" content="${options.paperId}" ${HTDR_MARKER}>\n`
    : ""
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
export async function injectPaperFile(
  pathOnDisk: string,
  explicitPaperId?: string,
): Promise<{ success: boolean; filePath: string; paperId: string }> {
  const stat = await Deno.stat(pathOnDisk)
  let targetFile = pathOnDisk
  let paperId = explicitPaperId

  if (stat.isDirectory) {
    if (!paperId) {
      paperId = basename(pathOnDisk)
    }

    const defaultIndex = join(pathOnDisk, INDEX_HTML_FILE)
    let foundHtml: string | null = null

    try {
      await Deno.stat(defaultIndex)
      targetFile = defaultIndex
    } catch {
      for await (const entry of Deno.readDir(pathOnDisk)) {
        if (entry.isFile && entry.name.endsWith(".html")) {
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
    if (!paperId) {
      paperId = basename(dirname(pathOnDisk))
    }
  }

  const rawHtml = await Deno.readTextFile(targetFile)
  const injected = injectAnnotationScript(rawHtml, { paperId })

  if (injected !== rawHtml) {
    await Deno.writeTextFile(targetFile, injected)
  }

  // If we injected a non-index HTML file inside a paper directory and index.html doesn't exist, create index.html
  if (stat.isDirectory && basename(targetFile) !== INDEX_HTML_FILE) {
    const indexPath = join(pathOnDisk, INDEX_HTML_FILE)
    try {
      await Deno.stat(indexPath)
    } catch {
      await Deno.writeTextFile(indexPath, injected)
    }
  }

  return {
    success: true,
    filePath: targetFile,
    paperId: paperId || "unknown",
  }
}
