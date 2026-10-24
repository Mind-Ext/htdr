# htdr Frontend Architecture & Implementation Plan

## 1. Overview & Architectural Goals

The `htdr` frontend provides a compact, neutral, high-density reading and annotation workspace for
academic papers, alongside a global settings and library dashboard.

### Core Design Philosophy: High-Density Professional Reading

- **Neutral & Unobtrusive:** Pure utility for focused academic reading. Avoids oversized padding,
  rounded bubble bloat, or distracting animations.
- **High Information Density:** Compact typography (12–13px), tight 4px/8px gutters, clear metadata
  hierarchy, and fast keyboard navigation.
- **Configurable Visual Styles:** User-customizable highlight colors, underlines, and opacity.
- **Strict In-Page Isolation (Shadow DOM):** All UI components mount inside a **Shadow DOM**
  (`attachShadow({ mode: 'open' })`), guaranteeing 100% style immunity from paper stylesheets
  (MathJax, KaTeX, arXiv, IEEE).

---

## 2. Configurable Highlight & Annotation Styles

Researchers organize papers with different visual semantics. Visual styles are fully configurable
via settings and the in-text toolbar:

### Visual Style Variations

1. **Background Fills:**
   - Soft Yellow (`rgba(250, 204, 21, 0.3)`)
   - Sage Green (`rgba(34, 197, 94, 0.25)`)
   - Cyan / Sky (`rgba(14, 165, 233, 0.25)`)
   - Warm Amber / Coral (`rgba(249, 115, 22, 0.25)`)
   - Purple / Violet (`rgba(168, 85, 247, 0.25)`)
2. **Underline / Border Modes:**
   - **Solid Underline:** Clean 2px bottom border (minimalist, doesn't tint text).
   - **Wavy / Dashed Underline:** Useful for critical remarks or disagreements.
   - **Background + Underline:** Classic highlighter style.
3. **Configuration Storage & Synchronization:**
   - Stored in `~/htdr-library/settings.json` as the Single Source of Truth and synchronized
     bi-directionally across the reader and `/settings` page (see
     [`PLAN_settings.md`](./PLAN_settings.md)).
   - Recogito style callback dynamically injects the active CSS variables into the highlight render
     layer upon `BroadcastChannel` update signals.

---

## 3. Technology Stack: Preact + Signals

### Why Preact + Signals?

| Criteria                  | Preact + Signals                      | Svelte 5                               | Vanilla TS          |
| :------------------------ | :------------------------------------ | :------------------------------------- | :------------------ |
| **Runtime Overhead**      | **~3–4 KB**                           | ~15–25 KB                              | 0 KB                |
| **TypeScript / esbuild**  | **Native Zero-Config TSX**            | Requires external compiler/Vite plugin | Native TS           |
| **Reactivity Model**      | **Fine-grained Signals**              | Runes (`$state`)                       | Manual event bus    |
| **Shadow DOM Support**    | **Native `render(<App />, shadow)`**  | Custom Element wrappers                | Manual DOM creation |
| **Component Reusability** | **Shared across paper & `/settings`** | Shared across paper & `/settings`      | High boilerplate    |

Configuration in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "preact"
  }
}
```

---

## 4. Directory & Module Layout (`src/reader/`)

We adopt a balanced middle-ground structure separating the **Annotation Layer** from the **Sidebar
Layer**:

```
src/reader/
├── state.ts          # State & Data: Signals, W3C parser/serializer, REST sync, Style configs
├── annotator.tsx     # In-Text Annotation Layer: Selection Toolbar, Compact Note Card, Status Badge, Icons
├── sidebar.tsx       # Sidebar & Minimap Layer: Sticky Note Toggle, Side Strip Minimap, Retractable Drawer
├── banner.tsx        # Read-Only Archival Banner (SingleFile-style for file:/// offline mode)
├── index.tsx         # Glue: Mounts Shadow DOM, hooks Recogito events to state
└── build.ts          # Build script: bundles src/reader into dist/htdr-reader.js via esbuild
```

---

## 5. Component Deep Dive

### 1. In-Text Annotation Layer (`annotator.tsx`)

- **Selection Toolbar (Hypothesis Pill):**
  - Minimalist, high-density icon toolbar anchored to the text selection.
  - **Highlight (✏️ / Lucide `highlighter`):** Saves highlight with the configured color/underline.
  - **Annotate (💬 / Lucide `message-square`):** Expands directly into the note editor.
- **Inline Note Card:**
  - Compact textarea with `Ctrl+Enter` / `Cmd+Enter` save shortcut and `Escape` cancel shortcut.
  - Saves commentary to W3C `TextualBody` (`purpose: "commenting"`).
  - Clean, unbloated action buttons (Save ✓, Cancel ✕).
- **Existing Highlight Viewer / Card:**
  - Displays note text (if present) with **Edit Note (✏️ / Lucide `pencil`)** and **Delete (🗑️ /
    Lucide `trash-2`)** actions.
- **Status Badge:**
  - Subtle 11px status badge in the bottom-right corner (_Ready_, _Saving..._, _Synced_, _Offline_).

### 2. Sidebar & Minimap Layer (`sidebar.tsx`)

- **Floating Sticky Note Toggle Button:**
  - Compact button on the right edge of the viewport with a notebook icon and annotation count
    badge.
  - Clicking smoothly toggles the retractable sidebar drawer.
- **Side Strip Minimap:**
  - Ultra-slim vertical track along the right edge adjacent to the scrollbar (`width: 10px`,
    `z-index: 999998`).
  - Computes the vertical position of each highlight relative to total document height:
    $$\text{Top \%} = \frac{\text{annotationRect.top} + \text{scrollY}}{\text{document.documentElement.scrollHeight}} \times 100\%$$
  - Renders colored tick markers matching each highlight's color style.
  - **Interactions:**
    - Hovering a tick reveals a small text quote tooltip.
    - Clicking a tick smoothly scrolls the page to that exact annotation.
- **Retractable Sidebar Drawer:**
  - High-density slide-over panel on the right (~320–360px wide).
  - **Header:** Live search/filter box + total count + close button.
  - **Annotation Cards:**
    - Highlighted quote snippet with left color border indicator.
    - Note commentary text (if present).
    - Compact timestamp.
    - **Click to Jump:** Smoothly scrolls the paper to the highlight and triggers a brief pulse
      effect (`.htdr-pulse`).

### 3. Archival Banner & Read-Only Review Mode (`banner.tsx`)

- **Archival Top Banner:**
  - Automatically mounts when running in static/offline mode (`file:///` or external host without
    daemon).
  - High-density dark strip inside Shadow DOM:
    `🎓 htdr  Archived on Aug 22, 2026 · Source: arxiv.org/abs/2607.13639v1  (Read-only copy. Open with htdr to enable annotations) [↗ Open] [✕]`
  - Clicking `[✕]` collapses the banner into a subtle 11px corner badge.
  - "Open in htdr ↗" links directly to `http://127.0.0.1:23742/read/:docId/` for seamless jump to
    live editing.
- **Read-Only Review Mode Constraints:**
  - Text selection toolbar is suppressed (enabling standard native text copy-paste).
  - All existing highlights render in full color fills & underlines.
  - Sidebar cards operate in Review Mode (search, jump-to-highlight, and "Copy as Markdown" enabled;
    Edit & Delete hidden).
  - Network sync (`PUT /api/annotations/:docId`) and `BroadcastChannel` are disabled.

---

## 6. Neutral High-Density Design Tokens

```css
:host {
  /* Neutral Dark Surfaces */
  --htdr-bg-overlay: rgba(24, 24, 27, 0.96);
  --htdr-bg-surface: #27272a;
  --htdr-bg-surface-hover: #3f3f46;
  --htdr-border: rgba(255, 255, 255, 0.12);

  /* Typography (Compact & High Contrast) */
  --htdr-font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --htdr-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --htdr-text-primary: #f4f4f5;
  --htdr-text-muted: #a1a1aa;
  --htdr-text-dim: #71717a;

  /* Configurable Highlight Palette */
  --htdr-color-yellow: #facc15;
  --htdr-color-green: #22c55e;
  --htdr-color-blue: #38bdf8;
  --htdr-color-orange: #fb923c;
  --htdr-color-purple: #c084fc;

  /* Active Highlight Style Tokens */
  --htdr-highlight-bg: rgba(250, 204, 21, 0.3);
  --htdr-highlight-border-bottom: 2px solid #facc15;

  /* Compact Spacing Scale (4px base) */
  --htdr-space-xs: 4px;
  --htdr-space-sm: 6px;
  --htdr-space-md: 10px;
  --htdr-space-lg: 14px;
  --htdr-radius: 6px;
}
```

---

## 7. Reactive State Management (Preact Signals)

```typescript
import { computed, signal } from "@preact/signals"

export const annotations = signal<W3CAnnotation[]>([])
export const activeSelection = signal<SelectionState | null>(null)
export const isSidebarOpen = signal<boolean>(false)
export const searchQuery = signal<string>("")
export const syncStatus = signal({ text: "ready", color: "#10b981" })
export const highlightStyleConfig = signal({
  color: "yellow",
  mode: "fill-and-underline", // "fill", "underline", "fill-and-underline"
})

// Computed filtered annotations for sidebar search
export const filteredAnnotations = computed(() => {
  const query = searchQuery.value.toLowerCase().trim()
  if (!query) return annotations.value
  return annotations.value.filter((a) => {
    const text = extractQuoteText(a).toLowerCase()
    const note = extractNoteText(a).toLowerCase()
    return text.includes(query) || note.includes(query)
  })
})
```

---

## 8. Build & Dependency Strategy (No Manual Vendoring)

### 1. Direct npm Dependency Management

With `esbuild` in place, we **eliminate manual vendoring** of Recogito in `src/static/recogito/`.

- Managed directly as standard npm packages in `package.json`:
  ```json
  "dependencies": {
    "@recogito/text-annotator": "^4.3.0",
    "preact": "^10.26.4",
    "@preact/signals": "^2.0.1"
  }
  ```
- Standard typed ES imports in source files:
  ```typescript
  import {
    createTextAnnotator,
    parseW3CTextAnnotation,
    serializeW3CTextAnnotation,
  } from "@recogito/text-annotator"
  ```
- **Benefits:**
  - Upgrades and security patches are handled cleanly via semantic versioning and `pnpm-lock.yaml`.
  - Zero global `window.RecogitoJS` pollution.
  - Tree-shaking and automated dead-code elimination.

### 2. Prebuilt Reader Bundle (`dist/htdr-reader.js` via `esbuild`):

- Built at build time via `pnpm build:reader` (~15ms), so `esbuild` remains a dev-only dependency.
- Packages `src/reader/index.tsx` + Preact + Recogito + Shadow DOM CSS into
  `dist/htdr-reader.js`.
- **Portable Offline-First Ingestion:** During paper ingestion, `htdr-reader.js` is copied from `dist/htdr-reader.js` into
  `.shared_assets/htdr-reader.js` and hardlinked into `documents/<docId>/shared_assets/htdr-reader.js`.
  `index.html` permanently bakes:
  ```html
  <script src="./htdr-data.js" data-htdr-injected="true"></script>
  <script src="./shared_assets/htdr-reader.js" data-htdr-injected="true"></script>
  ```
  This guarantees 100% offline portability when opened directly via `file:///` or uploaded to a static host.
- **Live Serving & Disk Updates:** On startup / update, the daemon ensures the latest compiled `dist/htdr-reader.js` is written to
  `.shared_assets/htdr-reader.js` on disk. Because individual document folders hardlink to this master file,
  all documents are updated on disk simultaneously. The daemon simply serves `index.html` and its assets as
  standard static files without any virtual route interception or dynamic script injection.
- **Backward Compatibility via Optional Fields:** `htdr-reader.js` maintains seamless backward and forward
  compatibility without explicit schema versioning. Annotations strictly adhere to the W3C Web Annotation
  standard and are handled as-is, while metadata and any future properties (e.g. tags, reading progress) are
  treated as optional (`data.field ?? default`). Using a canonical filename (`htdr-reader.js`) ensures daemon
  updates propagate across the library without modifying existing `index.html` files.

### 3. Self-Contained `dist/` Distribution:

- In production (`pnpm build`), `dist/htdr-reader.js` sits alongside `dist/daemon.mjs` and `dist/htdr-connector.user.js`, resolved relative to `import.meta.url` with zero `node_modules` required at runtime.

---

## 9. Step-by-Step Implementation Roadmap

1. **Step 1:** Configure `package.json` and `tsconfig.json` with Preact JSX settings and dependencies (`preact`,
   `@preact/signals`, `@recogito/text-annotator`, `esbuild`). *(Done)*
2. **Step 2:** Implement `src/reader/state.ts` (W3C types from `src/shared/types.ts`, Signals store, REST sync, configurable
   style settings).
3. **Step 3:** Implement `src/reader/annotator.tsx` (Compact Icons, Selection Toolbar, Note
   Editor/Viewer Card, Status Badge).
4. **Step 4:** Implement `src/reader/sidebar.tsx` (Floating Sticky Note Toggle, Side Strip
   Minimap, High-Density Sidebar Drawer) and `src/reader/banner.tsx` (Archival Banner).
5. **Step 5:** Implement `src/reader/index.tsx` (Shadow DOM root & Recogito ES import bridge) and
   `scripts/build_reader.ts` (esbuild bundler targeting `dist/htdr-reader.js`).
6. **Step 6:** Remove legacy vendor scripts and update `src/daemon/server.ts` to
   serve `dist/htdr-reader.js`. *(Done)*
7. **Step 7:** Verify live with demo paper and run test suite.
