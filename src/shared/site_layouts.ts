import { splitRuleHosts } from "./settings.ts"

export const DEFAULT_LAYOUT_WIDTH = "820px"

export const HOST_LAYOUT_CSS: Record<string, string> = {
  "nature.com": `
    .c-article-main { justify-content: center !important; }
    main.js-main-column {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "link.springer.com": `
    .c-article-main { justify-content: center !important; }
    main.js-main-column, .app-article-masthead {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "sciencedirect.com": `
    .inner-grid, #mathjax-container.main-content { display: block !important; }
    main#main, .body-area, .publication-details-area, .content-details-area {
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    main#main {
      box-sizing: border-box !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
    }
  `,
  "biorxiv.org": `
    .jcore-2col-layout {
      width: auto !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .main-content-wrapper {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "jneurosci.org": `
    .jcore-2col-layout {
      width: auto !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .main-content-wrapper, .top-wrapper {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "pnas.org": `
    .core-container {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "journals.plos.org": `
    main#main-content, .set-grid, header.title-block, section.article-body, div.article-content {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    @media (max-width: 768px) {
      main#main-content {
        padding-left: 16px !important;
        padding-right: 16px !important;
      }
      header.title-block .classifications,
      header.title-block .article-title-etc,
      header.title-block .title-authors,
      header.title-block #artTitle,
      header.title-block #author-list,
      header.title-block .date-doi,
      .article-content figshare-widget,
      .article-content .article-text {
        width: auto !important;
        max-width: 100% !important;
      }
      .carousel-wrapper, .slider {
        max-width: 100% !important;
        overflow-x: hidden !important;
      }
    }
  `,
  "cell.com": `
    .widget.axelPublicationContent article, .widget.axelPublicationContent article > div {
      display: block !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .widget.axelPublicationContent article .core-container, .core-content-inner {
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    @media (max-width: 768px) {
      .display-formula, .display-formula .inner {
        max-width: 100% !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
      }
    }
  `,
  "onlinelibrary.wiley.com": `
    .row.article-row { justify-content: center !important; }
    #article__content {
      float: none !important;
      flex: 0 1 var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "science.org": `
    main#main .article-container > article {
      box-sizing: border-box !important;
      display: block !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
    }
    main#main .article-container > article > header,
    main#main .article-container > article > div,
    main#main .article-container > article .core-container {
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      width: 100% !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "pmc.ncbi.nlm.nih.gov": `
    .pmc-article-section > .grid-container {
      max-width: none !important;
      padding-inline: 16px !important;
    }
    #article-container {
      display: block !important;
      margin-inline: auto !important;
    }
    #article-container > .pmc-layout__content {
      box-sizing: border-box;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
    .pmc-layout__content .pmc-wm {
      margin-inline: 0 !important;
      padding-inline: 0 !important;
      background-image: none !important;
    }
  `,
  "elifesciences.org": `
    main#maincontent .wrapper--content-with-header-and-aside {
      box-sizing: border-box;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      padding-inline: 16px !important;
      margin-inline: auto !important;
    }
    .wrapper--content-with-header-and-aside > .content-header,
    .wrapper--content-with-header-and-aside > #content,
    .wrapper--content-with-header-and-aside .main-content-grid,
    .wrapper--content-with-header-and-aside .content-container-block {
      float: none !important;
      width: 100% !important;
      max-width: none !important;
      margin-inline: 0 !important;
    }
    .wrapper--content-with-header-and-aside .content-container-grid {
      display: block !important;
    }
  `,
  "academic.oup.com": `
    .page-column-wrap:has(> #ContentColumn) {
      display: block !important;
      float: none !important;
      padding-inline: 16px !important;
    }
    .page-column-wrap > #ContentColumn {
      box-sizing: border-box;
      display: block !important;
      float: none !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
  `,
  "journals.sagepub.com": `
    main.content > article {
      box-sizing: border-box;
      display: block !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    main.content > article > div:has(> #bodymatter),
    main.content > article .core-container {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      max-width: none !important;
      margin-inline: auto !important;
    }
  `,
  "direct.mit.edu": `
    .page-column-wrap.article-browse_content:has(> #ContentColumn) {
      display: block !important;
      padding-inline: 16px !important;
    }
    .page-column-wrap.article-browse_content > #ContentColumn {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
  `,
  "tandfonline.com": `
    .publicationContentHeader,
    .publicationContentBody {
      box-sizing: border-box;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    .publicationContentHeader .row:has(h1),
    .publicationContentBody .row:has(> .col-md-7-12) {
      display: block !important;
      margin-inline: 0 !important;
    }
    .publicationContentHeader .row > .col-md-2-3,
    .publicationContentBody .row > .col-md-7-12 {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      max-width: none !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
    .publicationContentHeader .row:has(h1) > .col-md-1-6,
    .publicationContentBody .row:has(> .col-md-7-12) > :is(.col-md-1-6, .col-md-1-4) {
      display: none !important;
    }
  `,
  "cambridge.org": `
    .article-wrapper .container__modified {
      box-sizing: border-box;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
    .article-wrapper .container__modified > .row,
    .article-wrapper .column__main > .row {
      display: block !important;
      margin-inline: 0 !important;
    }
    .article-wrapper .column__main,
    .article-wrapper .column__main__left {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      max-width: none !important;
      padding-inline: 0 !important;
    }
    .article-wrapper .column__main__left {
      border-inline-start: 0 !important;
    }

    /* The tab bar is pruned. Keep the supplementary file link accessible. */
    #app-tabs > .tab-content > #supplementary-materials-tab {
      display: block !important;
    }
  `,
  "frontiersin.org": `
    .ArticleDetailsV4 {
      display: block !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    .ArticleDetailsV4 > main.ArticleDetailsV4__main {
      box-sizing: border-box;
      width: 100% !important;
      max-width: none !important;
      min-width: 0 !important;
      margin-inline: auto !important;
    }
  `,
  "annualreviews.org": `
    #bellowheadercontainer:has(> main#main-content-container) {
      box-sizing: border-box;
      display: block !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    #bellowheadercontainer > main#main-content-container {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      max-width: none !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
    /* The full reference list also appears in the sidebar. Keep the article copy visible. */
    #main-content-container #referenceContainer {
      display: block !important;
    }
  `,
  "journals.aps.org": `
    #article-page-wrapper {
      display: block !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    #article-page-wrapper > #article-body {
      box-sizing: border-box;
      width: 100% !important;
      max-width: none !important;
      min-width: 0 !important;
      margin-inline: auto !important;
    }

    /* Osano can reinsert this widget after the initial preview prune. */
    .osano-cm-window {
      display: none !important;
    }
  `,
  "arxiv.org": `
    body:has(.ltx_page_main) {
      display: block !important;
    }
    .ltx_page_main {
      box-sizing: border-box;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
  `,
  "eneuro.org": `
    .jcore-2col-layout {
      width: auto !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    .main-content-wrapper, .top-wrapper {
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `,
  "royalsocietypublishing.org": `
    .page-column-wrap:has(> #ContentColumn) {
      display: block !important;
      float: none !important;
      padding-inline: 16px !important;
    }
    .page-column-wrap > #ContentColumn {
      box-sizing: border-box;
      display: block !important;
      float: none !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      padding-inline: 0 !important;
    }
  `,
  "journals.physiology.org": `
    main.content > article {
      box-sizing: border-box;
      display: block !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    main.content > article > div:has(> #bodymatter),
    main.content > article .core-container {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      max-width: none !important;
      margin-inline: auto !important;
    }
  `,
  "jamanetwork.com": `
    section.master-main {
      margin-top: 0 !important;
    }
    .article-columns-2026 {
      display: block !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
    .article-columns-2026__top,
    .article-columns-2026__body {
      width: 100% !important;
      max-width: none !important;
    }
  `,
  "dl.acm.org": `
    main {
      box-sizing: border-box;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
  `,
  "ieeexplore.ieee.org": `
    .document-main,
    .document-main-content-container {
      box-sizing: border-box;
      float: none !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
      flex: none !important;
    }
    .document-main-body {
      display: block !important;
    }
  `,
  "mdpi.com": `
    #article-layout .grid {
      display: block !important;
    }
    #article-layout .m-container,
    #article-layout .max-w-content {
      display: block !important;
      width: 100% !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
  `,
  "copernicus.org": `
    main.one-column {
      box-sizing: border-box;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
  `,
  "peerj.com": `
    #MainContent.container {
      width: 100% !important;
      max-width: none !important;
    }
    #article-item-middle {
      box-sizing: border-box;
      float: none !important;
      width: calc(100% - 32px) !important;
      max-width: var(--htdr-col-width, ${DEFAULT_LAYOUT_WIDTH}) !important;
      margin-inline: auto !important;
    }
  `,
}

export function builtInStyleCss(ruleHosts: string): string {
  const host = splitRuleHosts(ruleHosts).find((pattern) => Object.hasOwn(HOST_LAYOUT_CSS, pattern))
  if (!host) return ""
  const css = HOST_LAYOUT_CSS[host]
  const indent = Math.min(...Array.from(css.matchAll(/^([ \t]*)\S/gm), (match) => match[1].length))
  return css
    .split("\n")
    .map((line) => line.slice(indent))
    .join("\n")
    .trim()
}
