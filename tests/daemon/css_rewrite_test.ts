import { assertEquals, assertStringIncludes } from "@std/assert"
import {
  computeCssRelativePath,
  extractCssUrls,
  resolveCssUrl,
  rewriteCss,
} from "../../src/daemon/css_rewrite.ts"

Deno.test("css_rewrite - resolveCssUrl handles absolute, relative, and special URLs", () => {
  assertEquals(
    resolveCssUrl("../fonts/KaTeX_Math.woff2", "https://arxiv.org/browse/0.3.4/css/arxiv.css"),
    "https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2",
  )
  assertEquals(
    resolveCssUrl("https://example.com/font.woff2", "https://arxiv.org/style.css"),
    "https://example.com/font.woff2",
  )
  assertEquals(
    resolveCssUrl("data:font/woff2;base64,d41d8c...", "https://arxiv.org/style.css"),
    "data:font/woff2;base64,d41d8c...",
  )
  assertEquals(resolveCssUrl("#glyph", "https://arxiv.org/style.css"), "#glyph")
})

Deno.test(
  "css_rewrite - extractCssUrls discovers @import and url(...) declarations accurately",
  () => {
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
    assertEquals(extracted.length, 4)

    assertEquals(extracted[0], {
      rawUrl: "sub.css",
      resolvedUrl: "https://arxiv.org/browse/0.3.4/css/sub.css",
      type: "import",
    })
    assertEquals(extracted[1], {
      rawUrl: "other.css",
      resolvedUrl: "https://arxiv.org/browse/0.3.4/css/other.css",
      type: "url",
    })
    assertEquals(extracted[2], {
      rawUrl: "../fonts/KaTeX_Math.woff2",
      resolvedUrl: "https://arxiv.org/browse/0.3.4/fonts/KaTeX_Math.woff2",
      type: "url",
    })
    assertEquals(extracted[3], {
      rawUrl: "/img/banner.png",
      resolvedUrl: "https://arxiv.org/img/banner.png",
      type: "url",
    })
  },
)

Deno.test(
  "css_rewrite - rewriteCss replaces paths, inserts provenance comments, and preserves format",
  () => {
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

    assertEquals(result.modified, true)
    assertEquals(result.rewrittenCount, 3)

    // Header provenance comment
    assertStringIncludes(
      result.css,
      "/* [htdr-modified] original-source: https://arxiv.org/browse/0.3.4/css/arxiv.css */",
    )

    // Original comment preserved
    assertStringIncludes(result.css, "/* Comment preserved */")

    // @import rewritten with comment
    assertStringIncludes(
      result.css,
      `url("./shared_assets/sub_1234.css") /* htdr-original: sub.css */`,
    )

    // @font-face rewritten with comment
    assertStringIncludes(
      result.css,
      `url("./shared_assets/d41d8cd98f00b204.woff2") /* htdr-original: ../fonts/KaTeX_Math.woff2 */`,
    )

    // .hero background rewritten with comment
    assertStringIncludes(
      result.css,
      `url("./assets/banner.png") /* htdr-original: /img/banner.png */`,
    )
  },
)

Deno.test("css_rewrite - rewriteCss with isInline: true omits header comment", () => {
  const css = `.hero { background: url("/img/banner.png"); }`
  const result = rewriteCss(css, {
    cssSourceUrl: "https://example.com/page",
    isInline: true,
    resolveRelativePath: () => "./assets/banner.png",
  })

  assertEquals(result.modified, true)
  assertEquals(result.css.includes("[htdr-modified] original-source:"), false)
  assertStringIncludes(
    result.css,
    `url("./assets/banner.png") /* htdr-original: /img/banner.png */`,
  )
})

Deno.test("css_rewrite - rewriteCss returns unmodified when no paths match", () => {
  const css = `body { color: red; }`
  const result = rewriteCss(css, {
    cssSourceUrl: "https://example.com/style.css",
    resolveRelativePath: () => null,
  })

  assertEquals(result.modified, false)
  assertEquals(result.rewrittenCount, 0)
  assertEquals(result.css, css)
})

Deno.test(
  "css_rewrite - computeCssRelativePath computes accurate relative paths from CSS directory",
  () => {
    // 1. From shared_assets to another shared_asset (same directory)
    assertEquals(
      computeCssRelativePath("./shared_assets/font.woff2", "shared_assets"),
      "./font.woff2",
    )

    // 2. From shared_assets to a document asset (sibling directory)
    assertEquals(
      computeCssRelativePath("./assets/banner.png", "shared_assets"),
      "../assets/banner.png",
    )

    // 3. From assets to another doc asset (same directory)
    assertEquals(computeCssRelativePath("./assets/banner.png", "assets"), "./banner.png")

    // 4. From assets to a shared_asset (sibling directory)
    assertEquals(
      computeCssRelativePath("./shared_assets/font.woff2", "assets"),
      "../shared_assets/font.woff2",
    )

    // 5. From document root (inline style in index.html)
    assertEquals(
      computeCssRelativePath("./shared_assets/font.woff2", ""),
      "./shared_assets/font.woff2",
    )
    assertEquals(computeCssRelativePath("./assets/banner.png", "."), "./assets/banner.png")
  },
)
