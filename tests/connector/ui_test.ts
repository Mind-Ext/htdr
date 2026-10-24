import { assertEquals } from "@std/assert"
import { Window } from "happy-dom"
import { isAcademicOrArticlePage, mountConnectorUi } from "../../src/connector/ui.ts"

Deno.test(
  "connector ui - isAcademicOrArticlePage correctly detects scholarly pages and ignores generic sites",
  () => {
    const window = new Window()
    const doc = window.document

    // 1. Domain match (arxiv.org)
    assertEquals(
      isAcademicOrArticlePage(doc as unknown as Document, "https://arxiv.org/html/2401.12345v1"),
      true,
    )
    assertEquals(
      isAcademicOrArticlePage(doc as unknown as Document, "https://openreview.net/forum?id=AbCdEf"),
      true,
    )
    assertEquals(
      isAcademicOrArticlePage(
        doc as unknown as Document,
        "https://www.nature.com/articles/s41586-023-06604-9",
      ),
      true,
    )

    // 2. Highwire Press meta tags on arbitrary domain
    doc.head.innerHTML = '<meta name="citation_title" content="A Study of Attention">'
    assertEquals(
      isAcademicOrArticlePage(doc as unknown as Document, "https://my-blog.com/post-1"),
      true,
    )

    // 3. OpenGraph article type
    doc.head.innerHTML = '<meta property="og:type" content="article">'
    assertEquals(
      isAcademicOrArticlePage(doc as unknown as Document, "https://tech-news.org/deep-dive"),
      true,
    )

    // 4. Generic non-paper website
    doc.head.innerHTML = "<title>General Shop Home</title>"
    assertEquals(
      isAcademicOrArticlePage(doc as unknown as Document, "https://shop.example.com/items"),
      false,
    )
  },
)

Deno.test(
  "connector ui - mountConnectorUi mounts isolated Shadow DOM and responds to status updates",
  async () => {
    const window = new Window()
    const doc = window.document

    let saved = false
    const ui = mountConnectorUi({
      doc: doc as unknown as Document,
      onSave: () => {
        saved = true
        return Promise.resolve()
      },
    })

    const host = doc.getElementById("htdr-connector-host")
    assertEquals(host !== null, true)
    assertEquals(host?.getAttribute("data-htdr-connector-ui"), "true")

    const shadow = host?.shadowRoot
    assertEquals(shadow !== null, true)

    const pill = shadow?.querySelector(".htdr-pill") as HTMLElement | null
    assertEquals(pill !== null, true)

    // Trigger click
    pill?.click()
    // Wait microtask
    await new Promise((r) => setTimeout(r, 10))
    assertEquals(saved, true)

    // Test status update
    ui.updateStatus("Saving assets (2/5)...")
    const textSpan = shadow?.querySelector(".htdr-text")
    assertEquals(textSpan?.textContent, "Saving assets (2/5)...")

    // Remove UI
    ui.remove()
    assertEquals(doc.getElementById("htdr-connector-host"), null)
  },
)
