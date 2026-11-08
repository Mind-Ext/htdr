import { expect, test } from "vitest"
import { Window } from "happy-dom"
import { cloneAndPrepareDom, dataUrlToBytes } from "../../src/connector/dom.ts"

test("connector dom - dataUrlToBytes decodes base64 data URIs correctly", () => {
  const sampleText = "Hello htdr"
  const base64 = btoa(sampleText)
  const dataUrl = `data:text/plain;base64,${base64}`

  const { bytes, contentType } = dataUrlToBytes(dataUrl)
  expect(contentType).toStrictEqual("text/plain")
  expect(new TextDecoder().decode(bytes)).toStrictEqual(sampleText)
})

test("connector dom - synchronizes dynamic form, textarea, select, and details states", () => {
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
  expect(result.html).toContain('value="alice_researcher"')
  expect(result.html).toContain('checked=""')
  expect(result.html).toContain("AI alignment researcher")

  // Verify cloned elements directly
  const clonedAgree = result.root.querySelector("#agree")
  expect(clonedAgree?.hasAttribute("checked")).toStrictEqual(true)

  const clonedNewsletter = result.root.querySelector("#newsletter")
  expect(clonedNewsletter?.hasAttribute("checked")).toStrictEqual(false)

  const clonedOptions = result.root.querySelectorAll("#country option")
  expect(clonedOptions[0]?.hasAttribute("selected")).toStrictEqual(false)
  expect(clonedOptions[1]?.hasAttribute("selected")).toStrictEqual(true)
  expect(clonedOptions[2]?.hasAttribute("selected")).toStrictEqual(false)

  const clonedDetails1 = result.root.querySelector("#details1")
  expect(clonedDetails1?.hasAttribute("open")).toStrictEqual(true)

  const clonedDetails2 = result.root.querySelector("#details2")
  expect(clonedDetails2?.hasAttribute("open")).toStrictEqual(false)
})

test("connector dom - structural DOM pruning cleanses cookie banners and publisher clutter", () => {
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
  expect(result.html).toContain("<h1>Paper Heading</h1>")
  expect(result.html).toContain("Crucial paper text.")

  // Pruned content
  expect(result.root.querySelector(".cookie-banner")).toStrictEqual(null)
  expect(result.root.querySelector("#onetrust-banner-sdk")).toStrictEqual(null)
  expect(result.root.querySelector("footer.arxiv-footer")).toStrictEqual(null)
  expect(result.root.querySelector(".ds-funder-logo")).toStrictEqual(null)
  expect(result.root.querySelector("#htdr-connector-host")).toStrictEqual(null)
})

test("connector dom - promotes lazy images and resolves data-src", () => {
  const window = new Window()
  const doc = window.document

  doc.body.innerHTML = `
    <img id="img1" loading="lazy" src="https://example.com/real.png">
    <img id="img2" loading="lazy" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="https://example.com/lazy-loaded.jpg">
  `

  const result = cloneAndPrepareDom(doc as unknown as Document)

  const img1 = result.root.querySelector("#img1")
  expect(img1?.getAttribute("loading")).toStrictEqual("eager")
  expect(img1?.getAttribute("src")).toStrictEqual("https://example.com/real.png")

  const img2 = result.root.querySelector("#img2")
  expect(img2?.getAttribute("loading")).toStrictEqual("eager")
  expect(img2?.getAttribute("src")).toStrictEqual("https://example.com/lazy-loaded.jpg")
})

test("connector dom - rasterizes canvas elements and attaches data-htdr-canvas", () => {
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

  expect(result.canvasSnapshots.length).toStrictEqual(1)
  expect(result.canvasSnapshots[0].id).toStrictEqual("canvas_0")
  expect(result.canvasSnapshots[0].contentType).toStrictEqual("image/png")
  expect(result.canvasSnapshots[0].buffer.length > 0).toStrictEqual(true)

  const clonedCanvas = result.root.querySelector("#plot")
  expect(clonedCanvas?.tagName).toStrictEqual("IMG")
  expect(clonedCanvas?.getAttribute("src")).toStrictEqual("canvas://canvas_0")
  expect(clonedCanvas?.getAttribute("data-htdr-canvas")).toStrictEqual("canvas_0")
  expect(clonedCanvas?.getAttribute("data-htdr-original-tag")).toStrictEqual("canvas")
})

test("connector dom - serializeShadowRoots attaches shadow template to exact element without index shift", () => {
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

  expect(firstClone?.querySelector("template")).toStrictEqual(null)
  expect(secondClone?.querySelector("template")).toStrictEqual(null)
  const template = targetClone?.querySelector("template[shadowrootmode='open']")
  expect(template !== null).toStrictEqual(true)
  expect(template?.innerHTML || "").toContain("Target shadow content")
})

test("connector dom - connector UI in live DOM does not leak shadow root into sibling nodes", () => {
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
  expect(result.root.querySelector("#htdr-connector-host")).toStrictEqual(null)
  const afterClone = result.root.querySelector("#after")
  expect(afterClone?.querySelector("template")).toStrictEqual(null)
  expect(afterClone?.innerHTML).toStrictEqual("After")
})

test("connector dom - configured pruning replaces defaults and supports disabling pruning", () => {
  const window = new Window()
  const doc = window.document
  doc.body.innerHTML = '<div class="cookie-banner">Keep</div><aside class="custom">Remove</aside>'
  const configured = cloneAndPrepareDom(doc as unknown as Document, {
    hostname: "sub.example.org",
    pruneSelectors: { "example.org": [".custom"] },
  })
  expect(configured.html).toContain("cookie-banner")
  expect(configured.html).not.toContain('class="custom"')
  const disabled = cloneAndPrepareDom(doc as unknown as Document, { pruneSelectors: {} })
  expect(disabled.html).toContain("cookie-banner")
  expect(disabled.html).toContain('class="custom"')
})

test("connector dom - ensures controls, neutralizes autoplay, sets preload=metadata, and strips blob: media URLs", () => {
  const window = new Window()
  const doc = window.document
  doc.body.innerHTML = `
    <video id="v1" src="https://example.com/demo.mp4" autoplay></video>
    <video id="v2" src="blob:https://example.com/uuid-1234" autoplay preload="auto">
      <source id="s1" src="blob:https://example.com/uuid-5678" type="video/mp4">
      <source id="s2" src="https://example.com/fallback.mp4" type="video/mp4">
    </video>
    <audio id="a1" src="blob:https://example.com/audio-uuid" autoplay></audio>
  `

  const result = cloneAndPrepareDom(doc as unknown as Document)

  const v1 = result.root.querySelector("#v1")
  expect(v1?.hasAttribute("controls")).toStrictEqual(true)
  expect(v1?.hasAttribute("autoplay")).toStrictEqual(false)
  expect(v1?.getAttribute("preload")).toStrictEqual("metadata")
  expect(v1?.getAttribute("src")).toStrictEqual("https://example.com/demo.mp4")

  const v2 = result.root.querySelector("#v2")
  expect(v2?.hasAttribute("controls")).toStrictEqual(true)
  expect(v2?.hasAttribute("autoplay")).toStrictEqual(false)
  expect(v2?.getAttribute("preload")).toStrictEqual("metadata")
  expect(v2?.hasAttribute("src")).toStrictEqual(false)
  expect(v2?.getAttribute("data-htdr-original-src")).toStrictEqual(
    "blob:https://example.com/uuid-1234",
  )
  expect(v2?.getAttribute("data-htdr-blob-skipped")).toStrictEqual("true")

  const s1 = result.root.querySelector("#s1")
  expect(s1?.hasAttribute("src")).toStrictEqual(false)
  expect(s1?.getAttribute("data-htdr-original-src")).toStrictEqual(
    "blob:https://example.com/uuid-5678",
  )
  expect(s1?.getAttribute("data-htdr-blob-skipped")).toStrictEqual("true")

  const s2 = result.root.querySelector("#s2")
  expect(s2?.getAttribute("src")).toStrictEqual("https://example.com/fallback.mp4")
  expect(s2?.hasAttribute("data-htdr-blob-skipped")).toStrictEqual(false)

  const a1 = result.root.querySelector("#a1")
  expect(a1?.hasAttribute("controls")).toStrictEqual(true)
  expect(a1?.hasAttribute("autoplay")).toStrictEqual(false)
  expect(a1?.getAttribute("preload")).toStrictEqual("metadata")
  expect(a1?.hasAttribute("src")).toStrictEqual(false)
  expect(a1?.getAttribute("data-htdr-blob-skipped")).toStrictEqual("true")
})
