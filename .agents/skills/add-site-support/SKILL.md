---
name: add-site-support
description: >-
  Workflow and guidelines for inspecting academic publisher/preprint websites in a headed Chrome /
  Chromium debugging session, deriving clean DOM prune selectors and desktop/mobile reader layout
  CSS overrides, verifying them side-by-side, and adding them to htdr's default rules. Use when
  adding or updating site support for DOM pruning or layout normalization.
---

# Add Site Support (Prune Rules & Layout Overrides)

Use this workflow when adding or updating publisher/preprint site support in `htdr`.

## Core Guidelines

### 1. DOM Pruning vs. `display: none` / CSS Overrides
- **Prune (`.remove()`)** unambiguous non-article clutter at capture time (`src/shared/settings.ts` -> `DEFAULT_PRUNE_RULES`, run by `cloneAndPrepareDom` in `src/connector/dom.ts` *before* `discoverAssets` and HTML serialization):
  - Site headers, nav bars, breadcrumbs, skip links, footers
  - Sidebars, off-canvas outline/collateral drawers, sticky/floating toolbars
  - Ads, cookie/consent dialogs, newsletter/alert banners, login/share/citation modals
  - Share/social buttons, metrics/altmetric bars, "related/similar/recommended/trending" article grids, comment/eLetter sections
- **Do NOT prune:**
  - Paper title (`h1`), authors/affiliations, abstract, main body sections, figures, tables, acknowledgments, references
  - Inline citation/reference/figure download links unless explicitly requested
  - Bare `header` or `footer` tags if `<article>` or `<main>` uses `header`/`footer` internally (e.g., Nature, PNAS, PLOS, Science, Springer, Figshare embeds). Target site chrome specifically (`header#header.c-header`, `body > header`, `header.main-header`, `footer#pageftr`).
- **Use CSS overrides** (`src/reader/layout_override.ts` -> `HOST_LAYOUT_CSS` + `MOBILE_OVERFLOW_CSS`) instead of pruning for:
  - Centering the main article column and normalizing width (`max-width: var(--htdr-col-width, 820px)`)
  - Collapsing leftover 2-column flex/grid/float wrappers (`display: block !important`, `float: none !important`, `justify-content: center !important`)
  - Mobile overflow handling (`@media (max-width: 768px)` scrollable tables/MathJax, wrapping long URLs/DOIs, missing `<meta name="viewport">`)
  - Preserving elements when hiding is optional or structurally coupled to sibling selectors (`:nth-child`, `+`, `~`).

### 2. Selector Hygiene
- **Avoid nested-only selectors:** If selector B only matches descendants of selector A, drop B and keep only the outer parent A.
- **Deduplicate against `Global (default)` (`host: "*"`):** Check `DEFAULT_PRUNE_RULES[0]` in `src/shared/settings.ts`. Do not repeat global selectors (`.osano-cm-window`, `dialog.cc-banner`, `#sliding-popup`, `#gs-casa-c`, `#addtoany`, `#crossmark-widget`, `[id^='div-gpt-ad']`, `#trendmd-suggestions`, `#onetrust-consent-sdk`, `[id*='cookie-consent']`, etc.) inside per-host rules. If a new third-party widget appears across multiple publishers, promote it to `Global (default)`.
- **Check SVG `<symbol>` sprites:** After pruning, verify `<svg><use href="#..."></use></svg>` elements inside the article still resolve. If a site embeds its SVG sprite inside a pruned footer (e.g., Nature's `footer.composite-layer > .u-visually-hidden`), either preserve the hidden sprite or prune orphaned `<svg>` icons (e.g., `a[data-test='author-name'] svg`) so they don't leave blank boxes.
- **Keep selectors `css-tree`-valid:** Daemon validation parses every selector with `css-tree` (`selectorList` context in `src/daemon/settings.ts`).

---

## Step-by-Step Procedure

1. **Pick representative open-access URLs**
   - Use an open-access article or preprint full-text URL (e.g., `.full` on bioRxiv) so full article HTML loads without paywall truncation.
   - Determine the minimal host pattern matching `hostname === host || hostname.endsWith("." + host)` (e.g., `nature.com`, `journals.plos.org`).

2. **Start headed Chrome / Chromium debugging session**
   - Use Chrome DevTools MCP or CLI if available, otherwise drive the debugging session directly over CDP (`http://127.0.0.1:9223`, e.g., with Node's built-in `WebSocket` and `fetch`) rather than the agent's built-in webview browser so Cloudflare/Turnstile and real browser rendering work cleanly.
   - Never bypass/click CAPTCHAs or bot gates; if a page stays blocked on a manual challenge, stop and report it.

3. **Inspect the live DOM (Tab A)**
   - Open the target URL in Tab A and wait for `document.readyState === "complete"` and full article text (check `h1` and text length; allow ~1.5–2s settle for async cookie/chat widgets like Osano or TrendMD).
   - Inspect top-level `body` children, `<header>`, `<nav>`, `<aside>`, `<footer>`, fixed/sticky elements, and children inside `<main>`/`<article>`.
   - Verify none of the candidate selectors match `h1` or its ancestors.

4. **Mark Tab A and open a `[PRUNED]` comparison tab (Tab B) next to it**
   - On Tab A, outline every matched element with a red border (`outline: 3px solid red !important; outline-offset: -3px !important; box-shadow: inset 0 0 0 3px red !important;`).
   - Open Tab B to the same URL, wait for full load + async widgets, remove matched elements (`el.remove()`), and inject candidate layout normalization CSS (`max-width: 820px; margin: 0 auto; float: none`, collapsing leftover flex/grid tracks).
   - Verify on Tab B:
     - `h1`, abstract, body, figures, tables, and references remain intact.
     - No leftover fixed/sticky overlays or `overflow: hidden` scroll locks.
     - Check `document.querySelectorAll("svg use")` for broken `#id` targets.
     - Check `rect.left`, `clientWidth - rect.right`, and `scrollWidth <= clientWidth` (centered, `overflowX: false`).
     - Check for nested-only selectors among the site's list on Tab A and remove redundant inner selectors.

5. **Optional: Verify mobile layout & capture side-by-side screenshots**
   - Emulate a mobile viewport (`390×844`, touch/mobile enabled via Chrome DevTools MCP/CLI or CDP `Emulation.setDeviceMetricsOverride`): check `document.documentElement.scrollWidth <= document.documentElement.clientWidth`, inspect tables/MathJax/long URLs for horizontal overflow, and confirm `<meta name="viewport">` is present (injected automatically by `applyLayoutOverride` if missing).
   - If visual review artifacts are helpful, capture side-by-side screenshots (Tab A red-outlined Original vs. Tab B `[PRUNED]` with `HOST_LAYOUT_CSS` + `MOBILE_OVERFLOW_CSS`) into `archive/<batch>/` (gitignored):
     - **Keep tall images bounded (3-screen stitch):** If `docHeight > 3 * viewportHeight`, stitch **3 screens** (`1× viewportHeight` each) separated by separator bars indicating omitted pixel gaps:
       1. **Top `1×` screen** (`y = 0`): verifies header pruning and title/abstract layout.
       2. **First figure `1×` screen:** locate the first visible article figure inside `<main>`/`<article>` (excluding tiny icons), scroll/capture a `1×` screen showing it cleanly (falling back to a middle slice if no figure exists) to verify figures, captions, and body layout.
       3. **Bottom `1×` screen** (`y = docHeight - viewportHeight`): verifies references, recommendation grids, and footer pruning.
     - **Desktop (`<site>.png`):** Capture at desktop width (e.g., `~1489px`, scaled as needed) to verify chrome removal and column centering.
     - **Mobile (`<site>_mobile.png`):** Capture with `width: 390, height: 844, mobile: true`, clamping capture width to `390` (so unpruned overflow on Tab A doesn't zoom out the comparison width) and confirming `overflowX=False` on Tab B.

6. **Add to codebase and verify**
   - Add or update the rule in `DEFAULT_PRUNE_RULES` in `src/shared/settings.ts` (note: `"Global (default)"` selectors also apply to existing libraries on load via `parseSettings`).
   - Add per-host layout CSS (and any host-specific mobile rules) to `HOST_LAYOUT_CSS` in `src/reader/layout_override.ts`.
   - Update/add unit tests in `tests/daemon/settings_api_test.ts`, `tests/settings/settings_page_test.ts`, and `tests/reader/layout_override_test.ts`.
   - Run the full check suite:
     ```bash
     pnpm fmt:check && pnpm lint && pnpm check && pnpm test && pnpm build
     ```
