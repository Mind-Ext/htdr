import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_PALETTE,
  isValidThemeMode,
  type HighlightColor,
  type HighlightMode,
  type ThemeMode,
} from "../ui/tokens.ts"

export const MAX_STYLESHEET_BYTES = 5 * 1024 * 1024 // 5 MB
export const MAX_FONT_BYTES = 15 * 1024 * 1024 // 15 MB
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024 // 25 MB
export const MAX_OTHER_ASSET_BYTES = 32 * 1024 * 1024 // 32 MB

export const STYLE_MODES: HighlightMode[] = ["fill", "underline", "fill-and-underline"]

export function getOrderedStyleKeys(settings?: Pick<Settings, "styles"> | null): HighlightColor[] {
  if (!settings?.styles || typeof settings.styles !== "object") {
    return [...HIGHLIGHT_COLORS]
  }
  const ordered: HighlightColor[] = []
  for (const key of Object.keys(settings.styles)) {
    if (
      HIGHLIGHT_COLORS.includes(key as HighlightColor) &&
      !ordered.includes(key as HighlightColor)
    ) {
      ordered.push(key as HighlightColor)
    }
  }
  for (const key of HIGHLIGHT_COLORS) {
    if (!ordered.includes(key)) {
      ordered.push(key)
    }
  }
  return ordered
}
export interface AnnotationStyle {
  label: string
  color: string
  opacity: number
  mode: HighlightMode
}
export interface ReaderShortcuts {
  highlightStyle1: string
  highlightStyle2: string
  highlightStyle3: string
  highlightStyle4: string
  highlightStyle5: string
  toggleAnnotationSidebar: string
  toggleOutlineSidebar: string
  toggleStyleOverride: string
}
export const SHORTCUT_KEYS = [
  "highlightStyle1",
  "highlightStyle2",
  "highlightStyle3",
  "highlightStyle4",
  "highlightStyle5",
  "toggleAnnotationSidebar",
  "toggleOutlineSidebar",
  "toggleStyleOverride",
] as const
export interface PruneRule {
  name: string
  host: string
  selectors: string[]
  enabled: boolean
  isDefault?: boolean
  styleCss?: string
  styleEnabled?: boolean
}

export const STYLE_OVERRIDE_MODES = ["never", "site-rules", "automatic-fallback"] as const
export type StyleOverrideMode = (typeof STYLE_OVERRIDE_MODES)[number]
export const READER_LAYOUT_SETTINGS_META = "htdr-layout-settings"
export type StyleOverrideRule = Pick<PruneRule, "host" | "isDefault" | "styleCss" | "styleEnabled">
export interface ReaderLayoutSettings {
  styleOverrideMode: StyleOverrideMode
  pruneRules: StyleOverrideRule[]
}

export const BIORXIV_MEDRXIV_HOSTS = "biorxiv.org, medrxiv.org"

export function splitRuleHosts(host: string): string[] {
  return host
    .toLowerCase()
    .split(",")
    .map((pattern) => pattern.trim())
}

const PRUNE_HOSTNAME = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)*[a-z\d](?:[a-z\d-]*[a-z\d])?$/i

export const DEFAULT_PRUNE_RULES: PruneRule[] = [
  {
    name: "Global",
    host: "*",
    selectors: [
      ".cookie-banner", // generic cookie banner
      ".cookie-consent", // generic cookie consent bar
      "#onetrust-banner-sdk", // OneTrust cookie banner
      "#onetrust-consent-sdk", // OneTrust cookie overlay/dialog
      ".modal-backdrop", // modal backdrop overlay
      ".feedback-modal", // feedback modal dialog
      "[id*='cookie-consent']", // cookie consent containers (e.g. PLOS)
      "[class*='cookie-banner']", // cookie banner variants
      ".osano-cm-window", // Osano cookie consent widget (Wiley, Science)
      "dialog.cc-banner", // Springer Nature cookie dialog (Nature, Springer)
      "#sliding-popup", // Drupal EU cookie compliance bar (bioRxiv, JNeurosci)
      "#gs-casa-c", // Google Scholar CASA floating "PDF Help" badge
      "#addtoany", // AddToAny share modal/overlay
      "#crossmark-widget", // CrossMark popup overlay
      "[id^='div-gpt-ad']", // Google Publisher Tag ad slots
      "#trendmd-suggestions", // TrendMD recommended articles widget
      ".wi-crossmark-button", // Silverchair "Check for updates" CrossMark icon
      "[id^='hs-web-interactives-']", // HubSpot interactive overlays/chat
      "#transcend-consent-manager", // Transcend Airgap cookie/consent popup
      "link[rel='manifest']", // web app manifest link
      "script[src*='__vite-plugin-monkey']", // dev userscript loader
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "arXiv",
    host: "arxiv.org",
    selectors: [
      ".ds-skip-link",
      ".ds-funder-logo",
      ".ds-announcement",
      "header.ds-site-header",
      "span.arxiv-html-header",
      "nav.ltx_page_navbar",
      "footer.arxiv-html-footer",
      "footer.ds-site-footer",
      "footer.arxiv-footer",
      "dialog#modal-form",
      "#fixed-buttons-container",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Nature",
    host: "nature.com",
    selectors: [
      "a.c-skip-link", // skip-to-content link
      ".c-grade-c-banner", // legacy browser notice banner
      "aside.c-ad", // top leaderboard ad banner
      "header#header.c-header", // site header and navigation
      "nav[aria-label='breadcrumbs']", // breadcrumb bar
      "#sidebar", // right reading companion, TOC, PDF button, and ad
      ".c-context-bar", // sticky top reading bar
      ".c-pdf-button__container", // mobile "Download PDF" button
      ".app-masthead-save-research", // "Save article" button
      ".c-article-metrics-bar__wrapper", // accesses/citations/altmetric strip
      ".c-article-share-box", // "Share this article" box
      "a[data-test='author-name'] svg", // mail icon referencing sprite inside pruned footer
      "section.c-article-recommendations", // "Similar content being viewed by others"
      "section.app-explore-related-subjects", // "Explore related subjects" chips
      "footer.composite-layer", // site footer and legal links
      ".c-site-messages", // Nature Briefing newsletter popup
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "ScienceDirect",
    host: "sciencedirect.com",
    selectors: [
      "a.anchor.skip", // skip-to-content / skip-to-article links
      "header#gh-cnt", // top global header and search bar
      "#reading-assistant-container", // collapsed LeapSpace AI reading assistant
      "#reading-assistant-container-expanded", // expanded AI reading assistant drawer
      "#reading-assistant-main-body-section", // AI assistant body placeholder
      "nav.navigation-bar", // sticky "Article | Recommended | Cited by | Metrics" bar
      ".outline-area", // left Outline/Figures/Tables sidebar
      ".content-details-actions", // "View PDF | Download full issue | Cite | Share" bar
      ".related-content-area", // recommended articles, cited-by, and PlumX metrics
      "footer.els-footer", // Elsevier footer
      "[id^='_pendo-badge']", // floating Pendo "Feedback" badge
      "[id^='pendo-']", // Pendo answer rating widgets
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "bioRxiv & medRxiv",
    host: BIORXIV_MEDRXIV_HOSTS,
    selectors: [
      "#skip-link", // skip-to-content link
      "header#section-header", // site header, nav menu, and search bar
      ".sidebar-right-wrapper", // right sidebar (prev/next, PDF, share, related)
      "aside.csh_panelc", // floating "Reviews and Context" drawer
      ".pane-highwire-panel-tabs", // "Abstract | Full Text | Info/History | Metrics | PDF" tabs
      ".pane-highwire-back-to-top", // "Back to top" link
      "#follow-button", // "Follow this preprint" button
      "#follow-form", // "Follow this preprint" sign-in popup
      "hypothesis-notebook", // Hypothes.is annotation sidebar
      "hypothesis-profile", // Hypothes.is profile widget
      "hypothesis-adder", // Hypothes.is selection adder popup
      "hypothesis-highlight-cluster-toolbar", // Hypothes.is highlight toolbar
      ".ui-dialog", // hidden email/citation modal dialogs
      "#colorbox", // Colorbox lightbox modal
      "#cboxOverlay", // Colorbox modal backdrop
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "PNAS",
    host: "pnas.org",
    selectors: [
      "header.main-header", // site header, nav bar, and search drawer
      ".st-header", // sticky "NOW READING" top bar
      ".core-nav-wrapper", // floating section/collateral icon rail
      ".core-collateral", // off-canvas info/metrics/figures/references drawer
      ".meta-panel__share", // inline "Share on" social buttons
      ".core-crossmark-badge", // "Check for updates" CrossMark badge
      ".info-panel", // article views/citations metrics and alert bell row
      ".signup-alert-ad", // inline "Sign up for PNAS alerts" banner
      ".after-credits", // bottom "View full text | Download PDF" bar
      ".article-further-reading", // "Further reading in this issue" grid
      ".multi-search--grid", // "Trending" articles grid
      ".show-recommended", // floating recommended articles panel
      "section.signup-ad", // "PNAS Highlights" newsletter signup banner
      "footer.footer", // site footer
      "aside.cookie-policy", // bottom cookie policy bar
      ".references-popup-wrapper", // inline citation tooltip popup
      ".modal", // login/registration/username modals
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "JNeurosci",
    host: "jneurosci.org",
    selectors: [
      "#skip-link", // skip-to-content link
      "header#section-header", // top ad banner, login, search, and site nav
      ".pane-highwire-node-pager", // "Previous | Next" article pager
      ".pane-highwire-article-crossmark", // "Check for updates" CrossMark icon
      ".pane-highwire-panel-tabs", // "Article | Figures & Data | Info & Metrics | PDF" tabs
      ".sidebar-right-wrapper", // right sidebar ("In this issue", RHS ad, eLetters, tools)
      ".pane-highwire-back-to-top", // "Back to top" link
      "footer#section-footer", // site footer and bottom ad slot
      ".ui-dialog", // hidden share/citation modal dialogs
      "#colorbox", // Colorbox lightbox modal
      "#cboxOverlay", // Colorbox modal backdrop
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "PLOS",
    host: "journals.plos.org",
    selectors: [
      "body > header", // top ad slot, account bar, and journal nav (keeps article header.title-block)
      "#floatTitleTop", // sticky floating title bar
      "ul#almSignposts", // "Save | Citation | View | Share" metric badges
      "ul.article-tabs", // "Article | Authors | Metrics | Comments | Peer Review" tabs
      "#nav-article", // left section navigation and Accessible Data sidebar
      "aside.article-aside", // right sidebar (Download PDF, Print, Share, ad, Subject Areas)
      "footer#pageftr", // site footer
      "[id^='hs-web-interactives']", // HubSpot interactive popup anchors
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Cell / Lancet",
    host: "cell.com, thelancet.com",
    selectors: [
      "div.skip", // skip-to-content / skip-to-menu links
      "header.header", // top "Submit | Log in | Register" bar
      "#mega-menu-nav", // journal/Cell Press top navigation bar
      ".widget.literatumAd", // Literatum ad slots
      ".core-header-aside", // journal cover image beside title
      ".download-full-issue", // "Download Full Issue" button and alert
      "[data-core-nav='header']", // sticky "Download PDF | Cite | Share | Set Alert" bar
      ".core-sections-menu-outer", // left "Show Outline" vertical tab
      ".core-collateral-aside", // right sidebar (Figures, metrics, supplemental, related)
      "article > aside", // right-edge ad rail
      "div.footer", // Cell Press footer
      "footer.footer", // The Lancet footer
      ".popup.top-drawer", // password reset drawer
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Wiley",
    host: "onlinelibrary.wiley.com",
    selectors: [
      "nav.skip-links", // skip-to-content links
      ".pageHeader", // Wiley Online Library header and quick search
      ".banner-wrapper", // top leaderboard ad wrapper
      ".fixedCoolBar", // sticky "SECTIONS | PDF | CITE | TOOLS | SHARE" toolbar
      ".coolBar__download", // mobile PDF download toolbar
      ".article-row-right", // right column (cover, ad rail, Figures/Related/Info tabs)
      "div.w-slide", // full-viewport slide-over mobile drawer
      "#ai-chat-button-control", // floating "Have questions about this article?" AI chat widget
      ".pageFooter", // Wiley footer
      ".popup", // login/registration/password drawers
      ".ux-modal-container", // metrics/QR/citation modal containers
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Science",
    host: "science.org",
    selectors: [
      "#skip-to-main-btn", // skip-to-main-content link
      ".header-ads", // sticky top advertisement bar
      "header.main-header", // AAAS/Science top navigation header
      ".main-header__secondary", // sticky journal sub-navigation bar
      ".header-sidebar", // slide-out navigation drawer
      ".st-header", // sticky article reading header
      "nav.breadcrumbs", // top "HOME > SCIENCE ADVANCES > ..." breadcrumb bar
      ".core-nav-wrapper", // floating article collateral icon rail
      ".core-collateral", // off-canvas info/metrics/figures/references drawer
      ".meta-panel__share", // inline "Share on" social buttons
      ".info-panel", // downloads/citations metrics row
      "article > aside", // right sidebar (Current Issue, ads, Latest News)
      ".after-credits", // bottom "View full text | Download PDF" bar
      "section#elettersSection", // bottom eLetters forum and TrendMD recommendations
      ".alert-donation", // fixed bottom ScienceAdviser newsletter banner
      "footer.footer", // site footer
      ".references-popup-wrapper", // inline citation tooltip popup
      "#eletterModalResponse", // eLetter response modal
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Springer",
    host: "link.springer.com",
    selectors: [
      "a.c-skip-link", // skip-to-content link
      "aside.u-lazy-ad-wrapper", // top leaderboard ad banner
      "header.eds-c-header", // Springer Nature Link header and site nav
      "#eds-c-header-popup-search", // header search expander
      "#eds-c-header-nav", // header navigation expander
      "nav[aria-label='breadcrumbs']", // "Home > Journal > Article" breadcrumbs
      ".app-masthead-save-research", // "Save article" button
      "ul.app-article-metrics-bar", // accesses/citations/altmetric bar
      "#sidebar", // right reading companion, TOC, and MPU ad
      ".c-context-bar", // sticky top reading bar
      ".c-article-share-box", // "Share this article" box
      "section.app-explore-related-subjects", // "Explore related subjects" chips
      "div.app-elements", // site footer wrapper
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "PubMed Central",
    host: "pmc.ncbi.nlm.nih.gov",
    selectors: [
      "a.usa-skipnav",
      "section.usa-banner",
      ".ncbi-alerts",
      ".usa-overlay",
      "header.usa-header",
      "section.pmc-header",
      ".pmc-actions-bar",
      ".pmc-sidenav", // article actions and on-page outline
      ".pmc-layout__disclaimer", // NLM site disclaimer above the paper
      ".citation-dialog-overlay",
      ".collections-dialog-overlay",
      "button.back-to-top",
      ".QSIFeedbackButton",
      "footer.ncbi-footer",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "eLife",
    host: "elifesciences.org",
    selectors: [
      "#siteHeader",
      "#mainMenuOverlay",
      "#overlayMainMenu",
      "aside.content-aside",
      "nav.tabbed-navigation",
      ".wrapper--content-with-header-and-aside > .modal", // article share and citation overlays
      ".jump-menu__wrapper", // sticky table of contents
      "#CybotCookiebotDialog",
      "iframe.CybotCookiebotHiddenIframe",
      "iframe.CybotCookiebotOffscreenIframe",
      ".email-cta",
      ".investor-logos",
      "footer.site-footer",
      "hypothesis-sidebar",
      "hypothesis-notebook",
      "hypothesis-profile",
      "hypothesis-adder",
      "hypothesis-highlight-cluster-toolbar",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Oxford Academic",
    host: "academic.oup.com",
    selectors: [
      "section.vt-site-page-header",
      "#InfoColumn",
      "#Sidebar.page-column--right",
      ".js-sticky-toolbar",
      ".article-browse-mobile-nav",
      ".mobile-mask",
      "#prestitialModal",
      "section.vt-site-footer",
      "#ContentColumn .toolbar-wrap.js-toolbar-wrap", // PDF, split view, cite, permissions, and share
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Sage Journals",
    host: "journals.sagepub.com",
    selectors: [
      "a.sr-only-focusable",
      ".top-info-banner-container",
      ".top-leaderboard-container",
      "header.header",
      ".banner-widget--article-page",
      "main.content > article > div:has(> .core-nav-wrapper)", // sticky article controls
      ".core-collateral", // off-canvas article controls and duplicate media
      "main.content > article > aside",
      ".ux-modal-container",
      "main.content > .w-slide",
      "section.more-sage-products__container",
      "footer.footer",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "MIT Press",
    host: "direct.mit.edu",
    selectors: [
      "nav:has(> a.skipnav)",
      ".ad-banner",
      "section.vt-site-header",
      "#InfoColumn",
      "#Sidebar.page-column--right",
      ".article-browse-mobile-nav",
      ".mobile-mask",
      ".widget-GdprCookieBanner",
      ".widget-SiteWideModals",
      "section.vt-site-footer",
      "#ContentColumn .toolbar-wrap.vt-toolbar-wrap", // article controls that pin on scroll
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Taylor & Francis",
    host: "tandfonline.com",
    selectors: [
      ".widget.pageHeader",
      ".widget.pageFooter",
      ".widget.literatumAd",
      ".article-sectionsNavigation",
      ".widget.general-bookmark-share",
      ".widget.related-research",
      "#read-speaker-container",
      "#ref-overlay",
      ".publication-tabs .tabs-widget .scroll-content", // article navigation that pins on scroll
      ".widget.gql-content-navigation", // previous article, issue contents, and next article
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Cambridge Core",
    host: "cambridge.org",
    selectors: [
      "body > header",
      "#platform-header",
      "#platform-header-wc",
      "#platform-footer",
      "#platform-footer-wc",
      ".breadcrumbs-wrapper",
      ".column__left",
      ".column__main__right",
      "#toc-mobile",
      "#app-tabs-wrapper", // article tabs that pin on scroll
      "#article-tab > .action-bar", // save PDF, share, cite, and rights
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Frontiers",
    host: "frontiersin.org",
    selectors: [
      "nav.Ibar",
      ".ArticleDetailsV4__asideLeft",
      ".ArticleDetailsV4__asideRight",
      ".ArticleDetailsV4__main > .ArticleMetrics",
      ".InfoDrawer",
      ".SnackbarWrapper",
      "footer.Footer",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Annual Reviews",
    host: "annualreviews.org",
    selectors: [
      "#ar-mobile-nav",
      "header#header",
      "nav[aria-label='breadcrumbs']",
      "#sidebar_right",
      "#mm-blocker",
      "dialog#messageBox",
      "ins.adsbygoogle",
      "footer.cookie-bar-host",
      "#main-content-container > nav.article-navigation-bar", // article action bar
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "APS Journals",
    host: "journals.aps.org",
    selectors: [
      "body > header > #skip",
      ".global-header2",
      ".journal-sub",
      "#article-body > .title-wrapper > .right", // PDF and share controls beside the title
      "#sidebar-wrapper",
      "#mobile-nav-wrapper",
      "#metrics",
      "#login-dialog",
      "#article-filter-dialog",
      "#accepted-papers-filter-dialog",
      "#article-lookup-dialog",
      "footer.footer",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "eNeuro",
    host: "eneuro.org",
    selectors: [
      "#skip-link",
      "header#section-header",
      ".pane-highwire-node-pager",
      ".pane-highwire-article-crossmark",
      ".pane-highwire-panel-tabs",
      ".sidebar-right-wrapper",
      ".pane-highwire-back-to-top",
      "footer#section-footer",
      ".ui-dialog",
      "#colorbox",
      "#cboxOverlay",
      "#gs-casa-r",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Silverchair (Royal Society / AIP / RUP / Biologists / ACS / RSC)",
    host: "royalsocietypublishing.org, pubs.aip.org, rupress.org, journals.biologists.com, pubs.acs.org, pubs.rsc.org",
    selectors: [
      ".skipnav",
      ".ad-banner",
      "section.vt-site-header",
      "#InfoColumn",
      "#Sidebar.page-column--right",
      ".article-browse-mobile-nav",
      "#ContentColumn .toolbar-wrap.vt-toolbar-wrap",
      "h1 [data-resource-id-access]",
      ".mobile-mask",
      "section.vt-site-footer",
      ".widget-SiteWideModals",
      "#gs-casa-r",
      "#designstudio-button",
      "figshare-overlay",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "APS Physiology",
    host: "journals.physiology.org",
    selectors: [
      "header.pageHeader",
      ".header--second-row",
      "main.content > div:not(:has(h1))",
      ".st-header",
      ".meta-panel__share",
      ".info-panel",
      "main.content > article > div:has(> .core-nav-wrapper)",
      ".core-collateral",
      "main.content > article > aside",
      "#pb-page-content > div > footer",
      ".ux-modal-container",
      "main.content > .w-slide",
      "#gs-casa-r",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "JAMA Network",
    host: "jamanetwork.com",
    selectors: [
      "a.accessible",
      "section.master-header",
      "section#secFooterControl.master-footer",
      ".js-ad-slot",
      ".ad-riser-wrap",
      "nav.content-scroll-bar-wrap",
      ".widget-ArticleTabMenu",
      "aside.article-columns-2026__rail",
      "aside.article-columns-2026__rail-bottom",
      ".bcToaster",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "ACM Digital Library",
    host: "dl.acm.org",
    selectors: ["banner.headerBanner", "#MathJax_Message"],
    enabled: true,
    isDefault: true,
  },
  {
    name: "IEEE Xplore",
    host: "ieeexplore.ieee.org",
    selectors: [
      ".skipMain",
      "#global-notification",
      "#global-alert-message",
      "xpl-root > header",
      "xpl-root > footer",
      "section.document-main-leaderboard-ad",
      ".document-banner",
      "ul.doc-actions",
      ".document-main-left-trail",
      ".document-sidebar",
      ".document-disqus-container",
      "xpl-reference-panel",
      "#popup_overlay",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "MDPI",
    host: "mdpi.com",
    selectors: [
      "header.navbar",
      "button.scroll-to-top",
      "#article-layout aside",
      "#article-layout div.sticky",
      "div.bg-content-sunken.py-md",
      "div.translate-y-0.duration-navbar",
      "#article-layout .gap-sm.flex",
      "footer",
      "us-button",
      ".html-fig_show.mfp-hide",
      ".html-table_show.mfp-hide",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "Copernicus",
    host: "copernicus.org",
    selectors: [
      "header#has-banner",
      "header#printheader",
      "div.row.no-gutters.header-block",
      "#page_colum_left_container",
      ".w-sidebar",
      "footer.d-print-none",
      "#MathJax_Message",
    ],
    enabled: true,
    isDefault: true,
  },
  {
    name: "PeerJ",
    host: "peerj.com",
    selectors: [
      "a.SkipToMainContent",
      "header#header-skeleton",
      ".item-top-navbar",
      "#alerts",
      ".vuetify-iso",
      "#nav-pad",
      ".article-sidebar",
      "#annotations-sidebar",
      ".row.publication-jsondata > .span3.offset1",
      ".article-section-breadcrumb",
      "#article-tweets-container",
      "#related-research",
      "#article-item-middle > ul.nav.nav-tabs",
      ".annotation-tab-content",
      "#mobile-featured-jobs",
      ".modal.hide",
      "#flagModal",
      "#MathJax_Message",
    ],
    enabled: true,
    isDefault: true,
  },
]

export function derivePruneSelectors(rules: PruneRule[]): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  for (const rule of rules) {
    if (!rule.enabled || rule.selectors.length === 0) continue
    for (const host of splitRuleHosts(rule.host)) {
      if (!Object.hasOwn(result, host)) {
        result[host] = []
      }
      for (const selector of rule.selectors) {
        if (!result[host].includes(selector)) {
          result[host].push(selector)
        }
      }
    }
  }
  return result
}

export function synthesizePruneRules(pruneSelectors: Record<string, string[]>): PruneRule[] {
  const defaultRules = structuredClone(DEFAULT_PRUNE_RULES)
  const customRules: PruneRule[] = []
  const handledHosts = new Set<string>()

  const normalizedSelectors: Record<string, string[]> = {}
  for (const [key, selectors] of Object.entries(pruneSelectors)) {
    normalizedSelectors[key.toLowerCase()] = selectors
  }

  for (const defaultRule of defaultRules) {
    const hosts = splitRuleHosts(defaultRule.host)
    defaultRule.enabled = hosts.every((host) => {
      const selectors = normalizedSelectors[host]
      return Array.isArray(selectors) && defaultRule.selectors.every((s) => selectors.includes(s))
    })
    for (const host of hosts) {
      handledHosts.add(host)
      const hostSelectors = normalizedSelectors[host]
      if (Array.isArray(hostSelectors)) {
        const remaining = defaultRule.enabled
          ? hostSelectors.filter((s) => !defaultRule.selectors.includes(s))
          : hostSelectors
        if (remaining.length === 0) continue
        customRules.push({
          name: host === "*" ? "Global" : host,
          host,
          selectors: [...remaining],
          enabled: true,
        })
      }
    }
  }

  for (const [host, selectors] of Object.entries(normalizedSelectors)) {
    if (!handledHosts.has(host) && selectors.length > 0) {
      customRules.push({
        name: host,
        host,
        selectors: [...selectors],
        enabled: true,
      })
    }
  }

  return [...defaultRules, ...customRules]
}

export interface Settings {
  settingsVersion: 1
  theme: ThemeMode
  styles: Record<HighlightColor, AnnotationStyle>
  shortcuts: ReaderShortcuts
  defaultHighlightStyle: HighlightColor
  defaultAnnotationStyle: HighlightColor
  minimapVisible: boolean
  styleOverrideMode: StyleOverrideMode
  maxVideoSizeMb: number
  maxAudioSizeMb: number
  scriptWhitelist: string[]
  pruneRules: PruneRule[]
  pruneSelectors: Record<string, string[]>
  [key: string]: unknown
}
export const DEFAULT_SETTINGS: Settings = {
  settingsVersion: 1,
  theme: "system",
  styles: Object.fromEntries(
    HIGHLIGHT_COLORS.map((key) => [
      key,
      {
        label: HIGHLIGHT_PALETTE[key].label,
        color: HIGHLIGHT_PALETTE[key].fill,
        opacity: HIGHLIGHT_PALETTE[key].fillOpacity,
        mode: "fill",
      },
    ]),
  ) as Settings["styles"],
  shortcuts: {
    highlightStyle1: "1",
    highlightStyle2: "2",
    highlightStyle3: "3",
    highlightStyle4: "4",
    highlightStyle5: "5",
    toggleAnnotationSidebar: "a",
    toggleOutlineSidebar: "s",
    toggleStyleOverride: "d",
  },
  defaultHighlightStyle: "yellow",
  defaultAnnotationStyle: "blue",
  minimapVisible: true,
  styleOverrideMode: "automatic-fallback",
  maxVideoSizeMb: 0,
  maxAudioSizeMb: 0,
  scriptWhitelist: [],
  pruneRules: structuredClone(DEFAULT_PRUNE_RULES),
  pruneSelectors: derivePruneSelectors(DEFAULT_PRUNE_RULES),
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// Older libraries wrote the daemon's shorter defaults before the connector read them.
// Only migrate that exact legacy set; preserve custom rules and explicit empty maps.
const LEGACY_PRUNE_SELECTORS: Record<string, string[]> = {
  "*": [".cookie-banner", "#onetrust-banner-sdk", ".modal-backdrop", ".feedback-modal"],
  "arxiv.org": [".ds-funder-logo", "footer.arxiv-footer", ".modal-header", ".modal-footer"],
}
function hasLegacyPruning(value: unknown): boolean {
  return (
    record(value) &&
    Object.keys(value).length === Object.keys(LEGACY_PRUNE_SELECTORS).length &&
    Object.entries(LEGACY_PRUNE_SELECTORS).every(([host, selectors]) => {
      const existing = value[host]
      return (
        Array.isArray(existing) &&
        existing.length === selectors.length &&
        selectors.every((selector) => existing.includes(selector))
      )
    })
  )
}

export function parseSettings(value: unknown): Settings {
  if (!record(value)) throw new Error("Settings must be a JSON object.")
  const result = { ...structuredClone(DEFAULT_SETTINGS), ...value }
  if (result.settingsVersion !== 1) throw new Error("Unsupported settings version.")
  if (value.settingsVersion === undefined && hasLegacyPruning(value.pruneSelectors)) {
    result.pruneSelectors = structuredClone(DEFAULT_SETTINGS.pruneSelectors)
  }
  if (!isValidThemeMode(result.theme)) throw new Error("Choose system, light, or dark theme.")
  if (typeof result.minimapVisible !== "boolean")
    throw new Error("Minimap visibility must be a boolean.")
  if (!STYLE_OVERRIDE_MODES.includes(result.styleOverrideMode))
    throw new Error("Choose a valid style override mode.")
  if (
    typeof result.maxVideoSizeMb !== "number" ||
    !Number.isFinite(result.maxVideoSizeMb) ||
    result.maxVideoSizeMb < 0 ||
    result.maxVideoSizeMb > 1024
  )
    throw new Error("Video size limit must be between 0 and 1024 MB.")
  if (
    typeof result.maxAudioSizeMb !== "number" ||
    !Number.isFinite(result.maxAudioSizeMb) ||
    result.maxAudioSizeMb < 0 ||
    result.maxAudioSizeMb > 1024
  )
    throw new Error("Audio size limit must be between 0 and 1024 MB.")
  for (const field of ["defaultHighlightStyle", "defaultAnnotationStyle"] as const) {
    if (!HIGHLIGHT_COLORS.includes(result[field])) throw new Error(`Invalid ${field}.`)
  }
  if (
    !record(result.styles) ||
    Object.keys(result.styles).some((key) => !HIGHLIGHT_COLORS.includes(key as HighlightColor))
  )
    throw new Error("Use the five supported styles.")
  const rawStyles = record(value.styles) ? value.styles : {}
  const orderedKeys = [
    ...Object.keys(rawStyles).filter((k): k is HighlightColor =>
      HIGHLIGHT_COLORS.includes(k as HighlightColor),
    ),
    ...HIGHLIGHT_COLORS.filter((k) => !Object.prototype.hasOwnProperty.call(rawStyles, k)),
  ]
  const mergedStyles = {} as Settings["styles"]
  for (const key of orderedKeys) {
    const merged = {
      ...structuredClone(DEFAULT_SETTINGS.styles[key]),
      ...(record(result.styles) && record(result.styles[key]) ? result.styles[key] : {}),
    }
    delete (merged as Record<string, unknown>).shortcut
    mergedStyles[key] = merged
  }
  result.styles = mergedStyles
  for (const key of HIGHLIGHT_COLORS) {
    const style = result.styles[key]
    if (
      !record(style) ||
      typeof style.label !== "string" ||
      !style.label.trim() ||
      style.label.length > 80
    )
      throw new Error(`Enter a label for ${key} (up to 80 characters).`)
    if (typeof style.color !== "string" || !/^#[\da-f]{6}$/i.test(style.color))
      throw new Error(`Use a six-digit hex color for ${key}.`)
    if (
      typeof style.opacity !== "number" ||
      !Number.isFinite(style.opacity) ||
      style.opacity < 0 ||
      style.opacity > 1
    )
      throw new Error(`Opacity for ${key} must be between 0 and 1.`)
    if (!STYLE_MODES.includes(style.mode)) throw new Error(`Invalid rendering mode for ${key}.`)
  }
  if (value.shortcuts !== undefined) {
    if (!record(value.shortcuts)) {
      throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
    }
    for (const key of Object.keys(value.shortcuts)) {
      if (!SHORTCUT_KEYS.includes(key as (typeof SHORTCUT_KEYS)[number])) {
        throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
      }
    }
  }
  const rawShortcuts = record(value.shortcuts) ? value.shortcuts : {}
  const mergedShortcuts = {
    ...structuredClone(DEFAULT_SETTINGS.shortcuts),
    ...rawShortcuts,
  }
  // Preserve older custom bindings that already use the new shortcut's default.
  if (
    !Object.hasOwn(rawShortcuts, "toggleStyleOverride") &&
    Object.values(rawShortcuts).some(
      (key) =>
        typeof key === "string" &&
        key.toLowerCase() === DEFAULT_SETTINGS.shortcuts.toggleStyleOverride,
    )
  ) {
    mergedShortcuts.toggleStyleOverride = ""
  }
  const shortcutSet = new Set<string>()
  for (const key of SHORTCUT_KEYS) {
    const val = mergedShortcuts[key]
    if (typeof val !== "string" || (val !== "" && !/^\S$/.test(val))) {
      throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
    }
    const normalized = val.toLowerCase()
    mergedShortcuts[key] = normalized
    if (normalized !== "") {
      if (shortcutSet.has(normalized)) {
        throw new Error("Shortcuts must be unique single keys without modifiers, or empty.")
      }
      shortcutSet.add(normalized)
    }
  }
  result.shortcuts = mergedShortcuts
  if (
    !Array.isArray(result.scriptWhitelist) ||
    result.scriptWhitelist.some((p) => typeof p !== "string" || !p.trim() || p.length > 1000)
  )
    throw new Error("Script rules must be nonempty regex strings (up to 1000 characters).")
  for (const pattern of result.scriptWhitelist) {
    try {
      new RegExp(pattern, "i")
    } catch {
      throw new Error(`Invalid script regex: ${pattern}`)
    }
  }
  const rawPruneRules = Array.isArray(value.pruneRules)
    ? (value.pruneRules as Record<string, unknown>[])
    : undefined
  const hasPruneRules = value.pruneRules !== undefined
  const hasPruneSelectors = value.pruneSelectors !== undefined
  const pruneSelectorsOverridden =
    hasPruneRules &&
    hasPruneSelectors &&
    rawPruneRules !== undefined &&
    JSON.stringify(rawPruneRules) === JSON.stringify(DEFAULT_SETTINGS.pruneRules) &&
    JSON.stringify(value.pruneSelectors) !==
      JSON.stringify(derivePruneSelectors(rawPruneRules as unknown as PruneRule[]))

  if (hasPruneRules && !pruneSelectorsOverridden) {
    if (rawPruneRules === undefined) {
      throw new Error("Pruning rules must be an array.")
    }
    for (const rule of rawPruneRules) {
      if (!record(rule)) {
        throw new Error("Each pruning rule must be an object.")
      }
    }

    const lockedDefaults = DEFAULT_PRUNE_RULES.map((defaultRule) => {
      const match = rawPruneRules.find(
        (rule) => rule.isDefault === true && rule.name === defaultRule.name,
      )
      let enabled = true
      if (match) {
        if (typeof match.enabled === "boolean") {
          enabled = match.enabled
        } else if (match.enabled !== undefined) {
          throw new Error("Pruning rule enabled flag must be a boolean.")
        }
        if (match.styleEnabled !== undefined && typeof match.styleEnabled !== "boolean") {
          throw new Error("Style override enabled flag must be a boolean.")
        }
      }
      return {
        ...structuredClone(defaultRule),
        enabled,
        ...(defaultRule.host !== "*" && match?.styleEnabled === false
          ? { styleEnabled: false }
          : {}),
      }
    })

    const validatedCustomRules: PruneRule[] = []
    for (const rule of rawPruneRules) {
      if (rule.isDefault === true) continue
      if (typeof rule.name !== "string" || !rule.name.trim() || rule.name.length > 80) {
        throw new Error("Enter a name for each pruning rule (up to 80 characters).")
      }
      if (typeof rule.host !== "string") {
        throw new Error(`Invalid pruning host: ${String(rule.host)}`)
      }
      const hosts = splitRuleHosts(rule.host)
      const global = hosts.length === 1 && hosts[0] === "*"
      if (!global && hosts.some((host) => !PRUNE_HOSTNAME.test(host))) {
        throw new Error(`Invalid pruning host: ${rule.host}`)
      }
      if (
        !Array.isArray(rule.selectors) ||
        rule.selectors.some((s: unknown) => typeof s !== "string" || !s.trim())
      ) {
        throw new Error(`Enter nonempty CSS selectors for ${rule.host}.`)
      }
      if (typeof rule.enabled !== "boolean") {
        throw new Error("Pruning rule enabled flag must be a boolean.")
      }
      if (rule.styleCss !== undefined && typeof rule.styleCss !== "string") {
        throw new Error("Style override CSS must be text.")
      }
      if (rule.styleEnabled !== undefined && typeof rule.styleEnabled !== "boolean") {
        throw new Error("Style override enabled flag must be a boolean.")
      }
      const selectors = rule.selectors as string[]
      const styleCss = typeof rule.styleCss === "string" ? rule.styleCss.trim() : ""
      if (styleCss && global) {
        throw new Error("Style overrides need a site hostname.")
      }
      if (selectors.length === 0 && !styleCss) {
        throw new Error(`Enter CSS selectors or a style override for ${rule.host}.`)
      }
      validatedCustomRules.push({
        name: rule.name.trim(),
        host: [...new Set(hosts)].join(", "),
        selectors: selectors.map((s) => s.trim()),
        enabled: rule.enabled,
        ...(styleCss ? { styleCss, styleEnabled: rule.styleEnabled ?? true } : {}),
        ...(!styleCss && !global && rule.styleEnabled === false ? { styleEnabled: false } : {}),
      })
    }

    result.pruneRules = [...lockedDefaults, ...validatedCustomRules]
    result.pruneSelectors = derivePruneSelectors(result.pruneRules)
  } else if (hasPruneSelectors || pruneSelectorsOverridden) {
    if (!record(result.pruneSelectors))
      throw new Error("Pruning rules must map hosts to selector lists.")
    for (const [host, selectors] of Object.entries(result.pruneSelectors)) {
      if (host !== "*" && !PRUNE_HOSTNAME.test(host))
        throw new Error(`Invalid pruning host: ${host}`)
      if (!Array.isArray(selectors) || selectors.some((s) => typeof s !== "string" || !s.trim()))
        throw new Error(`Enter nonempty CSS selectors for ${host}.`)
    }
    const hosts = Object.keys(result.pruneSelectors).map((host) => host.toLowerCase())
    if (new Set(hosts).size !== hosts.length)
      throw new Error("Pruning hosts must be unique regardless of case.")
    result.pruneSelectors = Object.fromEntries(
      Object.entries(result.pruneSelectors).map(([host, selectors]) => [
        host.toLowerCase(),
        selectors,
      ]),
    )
    result.pruneRules = synthesizePruneRules(result.pruneSelectors)
  }
  return result
}
export interface SettingsSnapshot {
  settings: Settings
  revision: string
  warning: string | null
  path: string
}
