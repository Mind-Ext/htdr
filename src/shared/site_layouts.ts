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
}

export function builtInStyleCss(host: string): string {
  if (!Object.hasOwn(HOST_LAYOUT_CSS, host)) return ""
  const css = HOST_LAYOUT_CSS[host]
  const indent = Math.min(...Array.from(css.matchAll(/^([ \t]*)\S/gm), (match) => match[1].length))
  return css
    .split("\n")
    .map((line) => line.slice(indent))
    .join("\n")
    .trim()
}
