import { walk, type CssNode, type Url } from "css-tree"

interface FontSource {
  start: number
  end: number
  url?: Url
  format?: string
  hasTech: boolean
}

interface FontSourceList {
  sources: FontSource[]
  skipped: Set<FontSource>
  start: number
  end: number
  removeDeclaration: boolean
}

function getSource(nodes: CssNode[]): FontSource | undefined {
  const first = nodes[0]
  const last = nodes.at(-1)
  if (!first?.loc || !last?.loc) return

  const url = first.type === "Url" ? first : undefined
  let format: string | undefined
  let hasTech = false
  for (const node of nodes.slice(1)) {
    if (node.type !== "Function") continue
    if (node.name.toLowerCase() === "tech") hasTech = true
    if (node.name.toLowerCase() === "format") {
      // Use the first hint in older format() lists.
      const hint = node.children.first
      if (hint?.type === "String") format = hint.value.toLowerCase()
      if (hint?.type === "Identifier") format = hint.name.toLowerCase()
    }
  }
  format ??= url?.value
    .split(/[?#]/, 1)[0]
    .match(/\.(woff2?|ttf|otf|eot)$/i)?.[1]
    .toLowerCase()
  return { start: first.loc.start.offset, end: last.loc.end.offset, url, format, hasTech }
}

export function getFontSourceLists(
  ast: CssNode,
  canUseWoff2: (url: string) => boolean,
): FontSourceList[] {
  const lists: FontSourceList[] = []
  walk(ast, {
    visit: "Atrule",
    enter(rule) {
      if (rule.name.toLowerCase() !== "font-face" || !rule.block) return
      const ruleLists: FontSourceList[] = []
      let lastHasPreferred = false
      for (const declaration of rule.block.children) {
        if (
          declaration.type !== "Declaration" ||
          declaration.property.toLowerCase() !== "src" ||
          declaration.value.type !== "Value" ||
          !declaration.loc
        ) {
          continue
        }

        const sources: FontSource[] = []
        let nodes: CssNode[] = []
        for (const node of declaration.value.children) {
          if (node.type === "Operator" && node.value === ",") {
            const source = getSource(nodes)
            if (source) sources.push(source)
            nodes = []
          } else {
            nodes.push(node)
          }
        }
        const source = getSource(nodes)
        if (source) sources.push(source)
        // Keep tech()-qualified sources, but require an unconditional WOFF2 to drop legacy sources.
        lastHasPreferred = sources.some(
          (source) =>
            source.url &&
            (source.format === "woff2" || source.format === "woff2-variations") &&
            !source.hasTech &&
            canUseWoff2(source.url.value),
        )
        ruleLists.push({
          sources,
          skipped: new Set(lastHasPreferred ? sources.filter(isLegacyFont) : []),
          start: declaration.loc.start.offset,
          end: declaration.loc.end.offset,
          removeDeclaration: false,
        })
      }
      // Older stylesheets put a separate EOT declaration before the main source list.
      if (lastHasPreferred) {
        for (const list of ruleLists.slice(0, -1)) {
          if (list.sources.length > 0 && list.sources.every(isLegacyFont)) {
            list.skipped = new Set(list.sources)
            list.removeDeclaration = true
          }
        }
      }
      lists.push(...ruleLists)
    },
  })
  return lists
}

const LEGACY_FONT_FORMATS = new Set([
  "woff",
  "woff-variations",
  "ttf",
  "otf",
  "eot",
  "truetype",
  "truetype-variations",
  "opentype",
  "opentype-variations",
  "embedded-opentype",
])

function isLegacyFont(source: FontSource): boolean {
  return Boolean(source.url && source.format && LEGACY_FONT_FORMATS.has(source.format))
}
