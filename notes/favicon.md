# ht:dr Dynamic Favicon Badging Strategy

## 1. Problem & Objective

When reading papers, researchers frequently have two tabs open simultaneously:

1. **Remote Web Page:** `https://arxiv.org/html/2607.13639v1` (Static publisher page).
2. **Local ht:dr Workspace:** `http://127.0.0.1:23742/read/arxiv_2607.13639v1/` (Active annotation
   session).

Without visual differentiation, the tab bar becomes cluttered with duplicate publisher logos (e.g.,
identical arXiv smileys or Nature icons).

**Objective:** Dynamically overlay a subtle, non-intrusive **Bookmark Ribbon** on top of the
original publisher favicon to instantly distinguish the local annotated copy at a glance.

---

## 2. Visual Design: The Swallowtail Bookmark Ribbon

### Specifications:

- **Shape:** Classic book ribbon with an inverted "V" swallowtail notch at the bottom.
- **Placement:** Anchored to the **top-right** of the icon.
- **Dimensions (32×32 Retina Grid):**
  - Width: `8px` (~12% of total icon width).
  - Length: `14px` (hangs down halfway).
  - Notch Depth: `3px`.
- **Color Palette:**
  - **Ribbon Fill:** Rich Carmine Red (`#E11D48`) or Warm Amber (`#F59E0B`).
  - **Halo Border:** `1.5px` solid white (`#FFFFFF`).
  - **Drop Shadow:** `rgba(0, 0, 0, 0.4)` with 1px offset.

### Universal Contrast Guarantee:

Publisher favicons vary wildly in color (arXiv is red, Nature is dark navy, Hugging Face is yellow,
IEEE is blue). The **1.5px white outline + drop shadow** guarantees that:

- On red favicons (arXiv): The white border lifts the ribbon in crisp 3D relief.
- On dark favicons (Nature): The bright ribbon pops vividly.
- On light/white favicons: The ribbon and shadow provide crisp definition.
- **85%+ of the original publisher logo remains visible and recognizable.**

---

## 3. Favicon Format Capture & Normalization

The ingestion userscript extracts the highest quality available icon using the following priority:

1. **`link[rel*='icon'][type='image/svg+xml']`** — Best: Resolution-independent vector graphic.
2. **`link[rel*='icon'][type='image/png']`** — Standard: 32×32 or 64×64 PNG.
3. **`link[rel='apple-touch-icon']`** — High-res: 180×180 PNG.
4. **`/favicon.ico`** — Fallback: Legacy multi-bitmap container (decoded via `new Image()` into PNG
   data URI).

---

## 4. In-Memory Client Composite Implementation

Instead of requiring backend image manipulation libraries or generating extra image files on disk,
the badge is composited dynamically in-memory on document load via a lightweight Canvas/Data-URL
pipeline:

```ts
export function applyFaviconBadge(): void {
  const originalLink = document.querySelector<HTMLLinkElement>("link[rel*='icon']")
  const faviconUrl = originalLink?.href || "/favicon.ico"

  const img = new Image()
  img.crossOrigin = "anonymous"
  img.onload = () => {
    const canvas = document.createElement("canvas")
    canvas.width = 32
    canvas.height = 32
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    // 1. Draw original publisher icon
    ctx.drawImage(img, 0, 0, 32, 32)

    // 2. Draw Bookmark Ribbon with high-contrast halo
    const x = 20
    const w = 8
    const h = 14
    const notch = 3

    ctx.save()
    ctx.shadowColor = "rgba(0, 0, 0, 0.4)"
    ctx.shadowBlur = 2
    ctx.shadowOffsetY = 1

    ctx.strokeStyle = "#FFFFFF"
    ctx.lineWidth = 1.5
    ctx.lineJoin = "round"

    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x + w, 0)
    ctx.lineTo(x + w, h)
    ctx.lineTo(x + w / 2, h - notch) // Inverted V center
    ctx.lineTo(x, h)
    ctx.closePath()

    ctx.fillStyle = "#E11D48" // Carmine red ribbon
    ctx.fill()
    ctx.stroke()
    ctx.restore()

    // 3. Set badged icon in DOM
    const link = originalLink || document.createElement("link")
    link.rel = "icon"
    link.type = "image/png"
    link.href = canvas.toDataURL("image/png")
    if (!originalLink) document.head.appendChild(link)
  }

  img.src = faviconUrl
}
```
