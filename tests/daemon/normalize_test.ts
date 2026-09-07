import { assertEquals } from "@std/assert"
import { normalizeDocId } from "../../src/daemon/normalize.ts"

Deno.test("normalizeDocId - invariant capture examples from PLAN_ingestion.md", async () => {
  // 1. arXiv paper with tracking query parameter stripped
  assertEquals(
    await normalizeDocId("https://arxiv.org/html/2607.13639v1?utm_source=twitter"),
    "arxiv.org_html_2607.13639v1",
  )

  // 2. OpenReview with functional query parameter 'id' retained
  assertEquals(
    await normalizeDocId("https://openreview.net/forum?utm_campaign=share&id=AbCdEf"),
    "openreview.net_forum_id=AbCdEf",
  )

  // 3. Blog post with trailing slash stripped
  assertEquals(
    await normalizeDocId(
      "https://lilianweng.github.io/posts/2023-01-27-the-transformer-family-v2/",
    ),
    "lilianweng.github.io_posts_2023-01-27-the-transformer-family-v2",
  )

  // 4. Nature article path
  assertEquals(
    await normalizeDocId("https://nature.com/articles/s41586-023-06604-9"),
    "nature.com_articles_s41586-023-06604-9",
  )

  // 5. Root domain with trailing slash -> _index
  assertEquals(
    await normalizeDocId("https://danwang.co/"),
    "danwang.co_index",
  )
})

Deno.test("normalizeDocId - canonical URL takes precedence", async () => {
  const pageUrl = "https://feedly.com/i/entry/12345"
  const canonicalUrl = "https://arxiv.org/html/2607.13639v1?utm_source=feedly"
  assertEquals(
    await normalizeDocId(pageUrl, canonicalUrl),
    "arxiv.org_html_2607.13639v1",
  )
})

Deno.test("normalizeDocId - ports, index suffixes, and functional query sorting", async () => {
  // Non-standard port
  assertEquals(
    await normalizeDocId("http://localhost:3000/docs/index.html"),
    "localhost_3000_docs",
  )

  // Standard ports ignored
  assertEquals(
    await normalizeDocId("https://example.com:443/paper/index.php"),
    "example.com_paper",
  )

  // Multiple query params sorted alphabetically with non-functional params stripped
  // and slashes in query values (like DOI) sanitized to underscore
  const doiDocId = await normalizeDocId(
    "https://example.com/view?utm_medium=email&v=2&id=abc&doi=10.1234/567",
  )
  assertEquals(
    doiDocId,
    "example.com_view_doi=10.1234_567_id=abc_v=2",
  )
  assertEquals(doiDocId.includes("/"), false)
})

Deno.test("normalizeDocId - unsafe chars and Windows DOS names", async () => {
  // Unsafe chars (: * ? " < > | \) replaced with _
  assertEquals(
    await normalizeDocId("https://example.com/test:file*name?test=1"),
    "example.com_test_file_name",
  )

  // DOS device name
  const dosDocId = await normalizeDocId("https://nul/")
  assertEquals(dosDocId.startsWith("_"), true)
})

Deno.test("normalizeDocId - length cap at 200 characters with SHA-256 suffix", async () => {
  const longSegment = "a".repeat(250)
  const docId = await normalizeDocId(`https://example.com/${longSegment}`)
  assertEquals(docId.length <= 200, true)
  // Has 6-hex hash suffix preceded by underscore
  assertEquals(/_[0-9a-f]{6}$/.test(docId), true)
})
