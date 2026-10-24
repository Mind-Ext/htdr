import { expect, test } from "vitest"
import { normalizeDocId } from "../../src/daemon/normalize.ts"

test("normalizeDocId - invariant capture examples from PLAN_ingestion.md", async () => {
  // 1. arXiv paper with tracking query parameter stripped
  expect(
    await normalizeDocId("https://arxiv.org/html/2607.13639v1?utm_source=twitter"),
  ).toStrictEqual("arxiv.org_html_2607.13639v1")

  // 2. OpenReview with functional query parameter 'id' retained
  expect(
    await normalizeDocId("https://openreview.net/forum?utm_campaign=share&id=AbCdEf"),
  ).toStrictEqual("openreview.net_forum_id=AbCdEf")

  // 3. Blog post with trailing slash stripped
  expect(
    await normalizeDocId(
      "https://lilianweng.github.io/posts/2023-01-27-the-transformer-family-v2/",
    ),
  ).toStrictEqual("lilianweng.github.io_posts_2023-01-27-the-transformer-family-v2")

  // 4. Nature article path
  expect(await normalizeDocId("https://nature.com/articles/s41586-023-06604-9")).toStrictEqual(
    "nature.com_articles_s41586-023-06604-9",
  )

  // 5. Root domain with trailing slash -> _index
  expect(await normalizeDocId("https://danwang.co/")).toStrictEqual("danwang.co_index")
})

test("normalizeDocId - canonical URL takes precedence", async () => {
  const pageUrl = "https://feedly.com/i/entry/12345"
  const canonicalUrl = "https://arxiv.org/html/2607.13639v1?utm_source=feedly"
  expect(await normalizeDocId(pageUrl, canonicalUrl)).toStrictEqual("arxiv.org_html_2607.13639v1")
})

test("normalizeDocId - ports, index suffixes, and functional query sorting", async () => {
  // Non-standard port
  expect(await normalizeDocId("http://localhost:3000/docs/index.html")).toStrictEqual(
    "localhost_3000_docs",
  )

  // Standard ports ignored
  expect(await normalizeDocId("https://example.com:443/paper/index.php")).toStrictEqual(
    "example.com_paper",
  )

  // Multiple query params sorted alphabetically with non-functional params stripped
  // and slashes in query values (like DOI) sanitized to underscore
  const doiDocId = await normalizeDocId(
    "https://example.com/view?utm_medium=email&v=2&id=abc&doi=10.1234/567",
  )
  expect(doiDocId).toStrictEqual("example.com_view_doi=10.1234_567_id=abc_v=2")
  expect(doiDocId.includes("/")).toStrictEqual(false)
})

test("normalizeDocId - unsafe chars and Windows DOS names", async () => {
  // Unsafe chars (: * ? " < > | \) replaced with _
  expect(await normalizeDocId("https://example.com/test:file*name?test=1")).toStrictEqual(
    "example.com_test_file_name",
  )

  // DOS device name
  const dosDocId = await normalizeDocId("https://nul/")
  expect(dosDocId.startsWith("_")).toStrictEqual(true)
})

test("normalizeDocId - length cap at 200 characters with SHA-256 suffix", async () => {
  const longSegment = "a".repeat(250)
  const docId = await normalizeDocId(`https://example.com/${longSegment}`)
  expect(docId.length <= 200).toStrictEqual(true)
  // Has 6-hex hash suffix preceded by underscore
  expect(/_[0-9a-f]{6}$/.test(docId)).toStrictEqual(true)
})
