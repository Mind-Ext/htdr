import { expect, test } from "vitest"
import {
  computeCssRelativePath,
  extractCssUrls,
  resolveCssUrl,
  rewriteCss,
} from "../../src/daemon/css_rewrite.ts"

test("css_rewrite - font selection keeps unrelated URLs, local sources, and conditional fallbacks", () => {
  const css = `
    @media screen {
      @font-face {
        src: url(old.eot), local("My, Font"), url(legacy) format(opentype),
             url(modern?v=1) format("WOFF2"), url(old.ttf#font);
      }
      @font-face { src: url(color.woff2) tech(color-COLRv1), url(color.woff); }
    }
    a { background: url(old.eot); }
  `
  const urls = extractCssUrls(css).map((asset) => asset.rawUrl)
  expect(urls).toEqual(["modern?v=1", "color.woff2", "color.woff", "old.eot"])

  const unavailable = rewriteCss(css, { resolveRelativePath: () => null })
  expect(unavailable.css).toBe(css)
  const rewritten = rewriteCss(css, {
    resolveRelativePath: (url) => (url === "modern?v=1" ? "./cached.woff2" : null),
  })
  expect(rewritten.css).toContain('local("My, Font"), url("./cached.woff2")')
  expect(rewritten.css).toContain("url(color.woff2) tech(color-COLRv1), url(color.woff)")
  expect(rewritten.css).toContain("background: url(old.eot)")
  expect(rewritten.css).not.toContain("url(legacy)")
  expect(rewritten.css).not.toContain("url(old.ttf#font)")
})

test("css_rewrite - an embedded WOFF2 replaces earlier legacy-only sources in the same rule", () => {
  const css = `
    @font-face {
      src: url(old.eot);
      src: url("data:font/woff2;base64,d09GMg==") format("woff2"), url(old.woff);
      font-display: swap;
    }
    @font-face { src: url(separate.eot); }
  `
  expect(extractCssUrls(css).map((asset) => asset.rawUrl)).toEqual(["separate.eot"])
  const result = rewriteCss(css, { resolveRelativePath: () => null })
  expect(result.css).toContain('src: url("data:font/woff2;base64,d09GMg==") format("woff2");')
  expect(result.css).toContain("font-display: swap;")
  expect(result.css).toContain("src: url(separate.eot);")
  expect(result.css).not.toContain("url(old.")
})

test("css_rewrite - a font reference upgrades an existing URL entry", () => {
  const css = `
    a { background: url(dual-use.woff2); }
    @font-face { src: url(dual-use.woff2); }
  `
  expect(extractCssUrls(css)).toEqual([
    { rawUrl: "dual-use.woff2", resolvedUrl: "dual-use.woff2", type: "url", assetType: "font" },
  ])
})

test("css_rewrite - resolveCssUrl handles absolute, relative, and special URLs", () => {
  expect(
    resolveCssUrl("../fonts/KaTeX_Math.woff2", "https://arxiv.org/browse/0.3.4/css/arxiv.css"),
  ).toStrictEqual("https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2")
  expect(
    resolveCssUrl("https://example.com/font.woff2", "https://arxiv.org/style.css"),
  ).toStrictEqual("https://example.com/font.woff2")
  expect(
    resolveCssUrl("data:font/woff2;base64,d41d8c...", "https://arxiv.org/style.css"),
  ).toStrictEqual("data:font/woff2;base64,d41d8c...")
  expect(resolveCssUrl("#glyph", "https://arxiv.org/style.css")).toStrictEqual("#glyph")
})

test("css_rewrite - extractCssUrls discovers @import and url(...) declarations accurately", () => {
  const css = `
    /* Author comment */
    @import "sub.css";
    @import url("other.css") screen;
    @font-face {
      font-family: 'KaTeX_Math';
      src: url("../fonts/KaTeX_Math.woff2") format("woff2");
    }
    .hero {
      background-image: url("/img/banner.png");
    }
    .inline-data {
      background: url("data:image/png;base64,abc");
    }
  `

  const extracted = extractCssUrls(css, "https://arxiv.org/browse/0.3.4/css/arxiv.css")
  expect(extracted.length).toStrictEqual(4)

  expect(extracted[0]).toStrictEqual({
    rawUrl: "sub.css",
    resolvedUrl: "https://arxiv.org/browse/0.3.4/css/sub.css",
    type: "import",
  })
  expect(extracted[1]).toStrictEqual({
    rawUrl: "other.css",
    resolvedUrl: "https://arxiv.org/browse/0.3.4/css/other.css",
    type: "url",
  })
  expect(extracted[2]).toStrictEqual({
    rawUrl: "../fonts/KaTeX_Math.woff2",
    resolvedUrl: "https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2",
    type: "url",
    assetType: "font",
  })
  expect(extracted[3]).toStrictEqual({
    rawUrl: "/img/banner.png",
    resolvedUrl: "https://arxiv.org/img/banner.png",
    type: "url",
  })
})

test("css_rewrite - rewriteCss replaces paths, inserts provenance comments, and preserves format", () => {
  const css = `/* Comment preserved */
@import "sub.css";
@font-face {
  font-family: 'KaTeX_Math';
  src: url("../fonts/KaTeX_Math.woff2") format("woff2");
}
.hero { background: url("/img/banner.png") no-repeat; }`

  const sourceUrl = "https://arxiv.org/browse/0.3.4/css/arxiv.css"

  const mapping: Record<string, string> = {
    "https://arxiv.org/browse/0.3.4/css/sub.css": "./shared_assets/sub_1234.css",
    "https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2":
      "./shared_assets/d41d8cd98f00b204.woff2",
    "https://arxiv.org/img/banner.png": "./assets/banner.png",
  }

  const result = rewriteCss(css, {
    cssSourceUrl: sourceUrl,
    resolveRelativePath: (resolvedUrl) => mapping[resolvedUrl] ?? null,
  })

  expect(result.modified).toStrictEqual(true)
  expect(result.rewrittenCount).toStrictEqual(3)

  // Header provenance comment
  expect(result.css).toContain(
    "/* [htdr-modified] original-source: https://arxiv.org/browse/0.3.4/css/arxiv.css */",
  )

  // Original comment preserved
  expect(result.css).toContain("/* Comment preserved */")

  // @import rewritten with comment
  expect(result.css).toContain(`url("./shared_assets/sub_1234.css") /* htdr-original: sub.css */`)

  // @font-face rewritten with comment
  expect(result.css).toContain(
    `url("./shared_assets/d41d8cd98f00b204.woff2") /* htdr-original: ../fonts/KaTeX_Math.woff2 */`,
  )

  // .hero background rewritten with comment
  expect(result.css).toContain(`url("./assets/banner.png") /* htdr-original: /img/banner.png */`)
})

test("css_rewrite - rewriteCss with isInline: true omits header comment", () => {
  const css = `.hero { background: url("/img/banner.png"); }`
  const result = rewriteCss(css, {
    cssSourceUrl: "https://example.com/page",
    isInline: true,
    resolveRelativePath: () => "./assets/banner.png",
  })

  expect(result.modified).toStrictEqual(true)
  expect(result.css.includes("[htdr-modified] original-source:")).toStrictEqual(false)
  expect(result.css).toContain(`url("./assets/banner.png") /* htdr-original: /img/banner.png */`)
})

test("css_rewrite - rewriteCss returns unmodified when no paths match", () => {
  const css = `body { color: red; }`
  const result = rewriteCss(css, {
    cssSourceUrl: "https://example.com/style.css",
    resolveRelativePath: () => null,
  })

  expect(result.modified).toStrictEqual(false)
  expect(result.rewrittenCount).toStrictEqual(0)
  expect(result.css).toStrictEqual(css)
})

test("css_rewrite - computeCssRelativePath computes accurate relative paths from CSS directory", () => {
  // 1. From shared_assets to another shared_asset (same directory)
  expect(computeCssRelativePath("./shared_assets/font.woff2", "shared_assets")).toStrictEqual(
    "./font.woff2",
  )

  // 2. From shared_assets to a document asset (sibling directory)
  expect(computeCssRelativePath("./assets/banner.png", "shared_assets")).toStrictEqual(
    "../assets/banner.png",
  )

  // 3. From assets to another doc asset (same directory)
  expect(computeCssRelativePath("./assets/banner.png", "assets")).toStrictEqual("./banner.png")

  // 4. From assets to a shared_asset (sibling directory)
  expect(computeCssRelativePath("./shared_assets/font.woff2", "assets")).toStrictEqual(
    "../shared_assets/font.woff2",
  )

  // 5. From document root (inline style in index.html)
  expect(computeCssRelativePath("./shared_assets/font.woff2", "")).toStrictEqual(
    "./shared_assets/font.woff2",
  )
  expect(computeCssRelativePath("./assets/banner.png", ".")).toStrictEqual("./assets/banner.png")
})

test("css_rewrite - handles CSS Cascade Layers @import ... layer(...) syntax", () => {
  const css = `@import "/static/browse/0.3.4/css/ar5iv.0.9.1.min.css" layer(ar5iv);
@import "/static/browse/0.3.4/css/arxiv-html-papers-theme-20260807.css" layer(arxiv-theme);
@layer ar5iv, arxiv-theme;`

  const sourceUrl = "https://arxiv.org/static/browse/0.3.4/css/arxiv-html-papers-20260823.css"
  const extracted = extractCssUrls(css, sourceUrl)
  expect(extracted).toStrictEqual([
    {
      rawUrl: "/static/browse/0.3.4/css/ar5iv.0.9.1.min.css",
      resolvedUrl: "https://arxiv.org/static/browse/0.3.4/css/ar5iv.0.9.1.min.css",
      type: "import",
    },
    {
      rawUrl: "/static/browse/0.3.4/css/arxiv-html-papers-theme-20260807.css",
      resolvedUrl: "https://arxiv.org/static/browse/0.3.4/css/arxiv-html-papers-theme-20260807.css",
      type: "import",
    },
  ])

  const rewritten = rewriteCss(css, {
    cssSourceUrl: sourceUrl,
    resolveRelativePath: (resolvedUrl) =>
      resolvedUrl.includes("ar5iv") ? "./ar5iv_hash.css" : "./theme_hash.css",
  })

  expect(rewritten.modified).toStrictEqual(true)
  expect(rewritten.rewrittenCount).toStrictEqual(2)
  expect(rewritten.css).toContain(
    '@import url("./ar5iv_hash.css") /* htdr-original: /static/browse/0.3.4/css/ar5iv.0.9.1.min.css */ layer(ar5iv);',
  )
  expect(rewritten.css).toContain(
    '@import url("./theme_hash.css") /* htdr-original: /static/browse/0.3.4/css/arxiv-html-papers-theme-20260807.css */ layer(arxiv-theme);',
  )
})
