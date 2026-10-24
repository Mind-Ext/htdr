import { assertEquals, assertStringIncludes } from "@std/assert"
import { Window } from "happy-dom"
import { cloneAndPrepareDom, dataUrlToBytes } from "../../src/connector/dom.ts"

Deno.test("connector dom - dataUrlToBytes decodes base64 data URIs correctly", () => {
  const sampleText = "Hello htdr"
  const base64 = btoa(sampleText)
  const dataUrl = `data:text/plain;base64,${base64}`

  const { bytes, contentType } = dataUrlToBytes(dataUrl)
  assertEquals(contentType, "text/plain")
  assertEquals(new TextDecoder().decode(bytes), sampleText)
})

Deno.test("connector dom - synchronizes dynamic form, textarea, select, and details states", () => {
  const window = new Window()
  const doc = window.document

  doc.body.innerHTML = `
    <form>
      <input type="text" id="username">
      <input type="checkbox" id="agree">
      <input type="checkbox" id="newsletter">
      <textarea id="bio"></textarea>
      <select id="country">
        <option value="us">United States</option>
        <option value="de">Germany</option>
        <option value="jp">Japan</option>
      </select>
      <details id="details1"><summary>Info</summary><p>Secret text</p></details>
      <details id="details2" open><summary>More</summary><p>Visible text</p></details>
    </form>
  `

  // Simulate user input
  const usernameInput = doc.getElementById("username") as unknown as HTMLInputElement
  usernameInput.value = "alice_researcher"

  const agreeCheckbox = doc.getElementById("agree") as unknown as HTMLInputElement
  agreeCheckbox.checked = true

  const newsletterCheckbox = doc.getElementById("newsletter") as unknown as HTMLInputElement
  newsletterCheckbox.checked = false

  const bioTextarea = doc.getElementById("bio") as unknown as HTMLTextAreaElement
  bioTextarea.value = "AI alignment researcher"

  const countrySelect = doc.getElementById("country") as unknown as HTMLSelectElement
  countrySelect.selectedIndex = 1 // Germany

  const details1 = doc.getElementById("details1") as unknown as HTMLDetailsElement
  details1.open = true // Opened dynamically

  const details2 = doc.getElementById("details2") as unknown as HTMLDetailsElement
  details2.open = false // Closed dynamically

  const result = cloneAndPrepareDom(doc as unknown as Document)

  // Verify in serialized HTML
  assertStringIncludes(result.html, 'value="alice_researcher"')
  assertStringIncludes(result.html, 'checked=""')
  assertStringIncludes(result.html, "AI alignment researcher")

  // Verify cloned elements directly
  const clonedAgree = result.root.querySelector("#agree")
  assertEquals(clonedAgree?.hasAttribute("checked"), true)

  const clonedNewsletter = result.root.querySelector("#newsletter")
  assertEquals(clonedNewsletter?.hasAttribute("checked"), false)

  const clonedOptions = result.root.querySelectorAll("#country option")
  assertEquals(clonedOptions[0]?.hasAttribute("selected"), false)
  assertEquals(clonedOptions[1]?.hasAttribute("selected"), true)
  assertEquals(clonedOptions[2]?.hasAttribute("selected"), false)

  const clonedDetails1 = result.root.querySelector("#details1")
  assertEquals(clonedDetails1?.hasAttribute("open"), true)

  const clonedDetails2 = result.root.querySelector("#details2")
  assertEquals(clonedDetails2?.hasAttribute("open"), false)
})

Deno.test(
  "connector dom - structural DOM pruning cleanses cookie banners and publisher clutter",
  () => {
    const window = new Window()
    const doc = window.document

    doc.body.innerHTML = `
    <div class="cookie-banner"><p>We use cookies</p></div>
    <div id="onetrust-banner-sdk">Tracking banner</div>
    <article class="content">
      <h1>Paper Heading</h1>
      <p>Crucial paper text.</p>
    </article>
    <footer class="arxiv-footer">ArXiv footer with funder logos</footer>
    <div class="ds-funder-logo">Funder Logo</div>
    <div id="htdr-connector-host">Connector Floating Button</div>
  `

    const result = cloneAndPrepareDom(doc as unknown as Document, { hostname: "arxiv.org" })

    // Preserved content
    assertStringIncludes(result.html, "<h1>Paper Heading</h1>")
    assertStringIncludes(result.html, "Crucial paper text.")

    // Pruned content
    assertEquals(result.root.querySelector(".cookie-banner"), null)
    assertEquals(result.root.querySelector("#onetrust-banner-sdk"), null)
    assertEquals(result.root.querySelector("footer.arxiv-footer"), null)
    assertEquals(result.root.querySelector(".ds-funder-logo"), null)
    assertEquals(result.root.querySelector("#htdr-connector-host"), null)
  },
)

Deno.test("connector dom - promotes lazy images and resolves data-src", () => {
  const window = new Window()
  const doc = window.document

  doc.body.innerHTML = `
    <img id="img1" loading="lazy" src="https://example.com/real.png">
    <img id="img2" loading="lazy" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="https://example.com/lazy-loaded.jpg">
  `

  const result = cloneAndPrepareDom(doc as unknown as Document)

  const img1 = result.root.querySelector("#img1")
  assertEquals(img1?.getAttribute("loading"), "eager")
  assertEquals(img1?.getAttribute("src"), "https://example.com/real.png")

  const img2 = result.root.querySelector("#img2")
  assertEquals(img2?.getAttribute("loading"), "eager")
  assertEquals(img2?.getAttribute("src"), "https://example.com/lazy-loaded.jpg")
})

Deno.test("connector dom - rasterizes canvas elements and attaches data-htdr-canvas", () => {
  const window = new Window()
  const doc = window.document

  doc.body.innerHTML = `
    <div class="chart-container">
      <canvas id="plot"></canvas>
    </div>
  `

  const fakePngDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
  const canvasEl = doc.getElementById("plot") as unknown as HTMLCanvasElement
  canvasEl.toDataURL = () => fakePngDataUrl

  const result = cloneAndPrepareDom(doc as unknown as Document)

  assertEquals(result.canvasSnapshots.length, 1)
  assertEquals(result.canvasSnapshots[0].id, "canvas_0")
  assertEquals(result.canvasSnapshots[0].contentType, "image/png")
  assertEquals(result.canvasSnapshots[0].buffer.length > 0, true)

  const clonedCanvas = result.root.querySelector("#plot")
  assertEquals(clonedCanvas?.tagName, "IMG")
  assertEquals(clonedCanvas?.getAttribute("src"), "canvas://canvas_0")
  assertEquals(clonedCanvas?.getAttribute("data-htdr-canvas"), "canvas_0")
  assertEquals(clonedCanvas?.getAttribute("data-htdr-original-tag"), "canvas")
})

Deno.test(
  "connector dom - serializeShadowRoots attaches shadow template to exact element without index shift",
  () => {
    const window = new Window()
    const doc = window.document
    doc.body.innerHTML = `
    <div id="wrapper">
      <div id="first">First text</div>
      <div id="target">Target text</div>
      <div id="second">Second text</div>
    </div>
  `
    const targetEl = doc.getElementById("target") as unknown as HTMLElement
    const shadow = targetEl.attachShadow({ mode: "open" })
    shadow.innerHTML = "<p>Target shadow content</p>"

    const result = cloneAndPrepareDom(doc as unknown as Document)
    const firstClone = result.root.querySelector("#first")
    const targetClone = result.root.querySelector("#target")
    const secondClone = result.root.querySelector("#second")

    assertEquals(firstClone?.querySelector("template"), null)
    assertEquals(secondClone?.querySelector("template"), null)
    const template = targetClone?.querySelector("template[shadowrootmode='open']")
    assertEquals(template !== null, true)
    assertStringIncludes(template?.innerHTML || "", "Target shadow content")
  },
)

Deno.test(
  "connector dom - connector UI in live DOM does not leak shadow root into sibling nodes",
  () => {
    const window = new Window()
    const doc = window.document
    doc.body.innerHTML = `
    <div id="before">Before</div>
    <div id="htdr-connector-host" data-htdr-connector-ui="true"></div>
    <div id="after">After</div>
  `
    const host = doc.getElementById("htdr-connector-host") as unknown as HTMLElement
    const shadow = host.attachShadow({ mode: "open" })
    shadow.innerHTML = "<div class='htdr-pill'>Save to htdr</div>"

    const result = cloneAndPrepareDom(doc as unknown as Document)
    assertEquals(result.root.querySelector("#htdr-connector-host"), null)
    const afterClone = result.root.querySelector("#after")
    assertEquals(afterClone?.querySelector("template"), null)
    assertEquals(afterClone?.innerHTML, "After")
  },
)
