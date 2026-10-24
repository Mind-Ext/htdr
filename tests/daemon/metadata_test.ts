import { expect, test } from "vitest"
import {
  extractArxivId,
  extractArxivLatexmlMetadata,
  extractCanonicalUrlFromHtml,
  extractDocumentMetadata,
  extractDoi,
  extractGeneralMetaTags,
  extractHighwireMetadata,
} from "../../src/daemon/metadata.ts"

test("metadata - extractArxivId and extractDoi regex matching", () => {
  expect(extractArxivId("https://arxiv.org/html/2401.00001v1")).toStrictEqual("2401.00001v1")
  expect(extractArxivId("https://arxiv.org/abs/2301.12345")).toStrictEqual("2301.12345")
  expect(extractArxivId("arXiv:2305.98765v2")).toStrictEqual("2305.98765v2")
  expect(extractArxivId("https://arxiv.org/abs/math.PR/0306233")).toStrictEqual("math.PR/0306233")
  expect(extractArxivId("https://example.com/not-arxiv")).toStrictEqual(undefined)

  expect(extractDoi("https://doi.org/10.1038/s41586-023-06604-9")).toStrictEqual(
    "10.1038/s41586-023-06604-9",
  )
  expect(extractDoi("doi:10.1145/3377811.3380321")).toStrictEqual("10.1145/3377811.3380321")
  expect(extractDoi("https://example.com/no-doi")).toStrictEqual(undefined)
})

test("metadata - extractHighwireMetadata extracts standard publisher citation tags", () => {
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta name="citation_title" content="Quantum Error Mitigation in Practice">
      <meta name="citation_author" content="Alice Smith">
      <meta name="citation_author" content="Bob Jones">
      <meta name="citation_publication_date" content="2024/03/15">
      <meta name="citation_doi" content="10.1038/s41586-024-00001">
      <meta name="citation_abstract" content="We demonstrate real-time quantum error suppression.">
    </head>
    <body></body>
    </html>
  `

  const meta = extractHighwireMetadata(html)
  expect(meta.title).toStrictEqual("Quantum Error Mitigation in Practice")
  expect(meta.authors).toStrictEqual(["Alice Smith", "Bob Jones"])
  expect(meta.date).toStrictEqual("2024/03/15")
  expect(meta.doi).toStrictEqual("10.1038/s41586-024-00001")
  expect(meta.abstract).toStrictEqual("We demonstrate real-time quantum error suppression.")
})

test("metadata - extractArxivLatexmlMetadata extracts DOM structures from arXiv HTML papers", () => {
  const latexmlHtml = `
    <article class="ltx_document">
      <h1 class="ltx_title ltx_title_document">Sector Rotation by Factor Model</h1>
      <div class="ltx_authors">
        <span class="ltx_creator ltx_role_author">
          <span class="ltx_personname">Runjia Yang</span>
          <span class="ltx_author_notes">UC Davis</span>
        </span>
        <span class="ltx_creator ltx_role_author">
          <span class="ltx_personname">Beining Shi</span>
        </span>
      </div>
      <div class="ltx_dates">Sept 2023</div>
      <section id="Sx1" class="ltx_section">
        <h2 class="ltx_title ltx_title_section">Abstract</h2>
        <div class="ltx_para">
          <p class="ltx_p">This study presents an analytical approach to sector rotation.</p>
        </div>
      </section>
    </article>
  `

  const meta = extractArxivLatexmlMetadata(latexmlHtml)
  expect(meta.title).toStrictEqual("Sector Rotation by Factor Model")
  expect(meta.authors).toStrictEqual(["Runjia Yang", "Beining Shi"])
  expect(meta.date).toStrictEqual("Sept 2023")
  expect(meta.abstract).toStrictEqual(
    "This study presents an analytical approach to sector rotation.",
  )
})

test("metadata - extractGeneralMetaTags handles OpenGraph and canonical links", () => {
  const html = `
    <html>
    <head>
      <title>[2401.00001] Test Paper Title | arXiv</title>
      <meta property="og:title" content="OG Paper Title">
      <meta property="og:description" content="OG Paper summary.">
      <link rel="canonical" href="https://arxiv.org/html/2401.00001">
    </head>
    <body></body>
    </html>
  `

  const meta = extractGeneralMetaTags(html)
  expect(meta.title).toStrictEqual("OG Paper Title")
  expect(meta.abstract).toStrictEqual("OG Paper summary.")
  expect(extractCanonicalUrlFromHtml(html)).toStrictEqual("https://arxiv.org/html/2401.00001")
})

test("metadata - extractDocumentMetadata end-to-end integration without network", async () => {
  const arxivHtml = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Paper Title</title>
    </head>
    <body>
      <article class="ltx_document">
        <h1 class="ltx_title ltx_title_document">Offline arXiv Paper</h1>
        <div class="ltx_authors">
          <span class="ltx_personname">John Doe</span>
        </div>
        <div class="ltx_dates">Nov 2023</div>
        <div class="ltx_abstract">
          <p class="ltx_p">Abstract text offline.</p>
        </div>
      </article>
    </body>
    </html>
  `

  const meta = await extractDocumentMetadata(arxivHtml, "https://arxiv.org/html/2401.12345v1", {
    enableNetworkEnrichment: false, // test offline resilience
  })

  expect(meta.title).toStrictEqual("Offline arXiv Paper")
  expect(meta.authors).toStrictEqual(["John Doe"])
  expect(meta.date).toStrictEqual("Nov 2023")
  expect(meta.arxivId).toStrictEqual("2401.12345v1")
  expect(meta.abstract).toStrictEqual("Abstract text offline.")
})
