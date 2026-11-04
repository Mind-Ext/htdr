import { expect, test, vi } from "vitest"
import { sendDaemonPost } from "../../src/connector/pipeline.ts"
import type { GMXmlHttpRequestFunction } from "../../src/connector/types.ts"

test("capture uploads retain the fetch transport's unrestricted duration", async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => new Response('{"ok":true}'))
  await sendDaemonPost("http://127.0.0.1:23742/api/ingest", new FormData(), null, { fetchFn })
  expect(fetchFn.mock.calls[0][1]?.signal).toBeUndefined()
})

test("explicit settings timeout applies to fetch and userscript transports", async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => new Response('{"ok":true}'))
  await sendDaemonPost("http://127.0.0.1:23742/api/settings", "", null, {
    fetchFn,
    method: "GET",
    timeoutMs: 3000,
  })
  expect(fetchFn.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
  const gmXhr = vi.fn<GMXmlHttpRequestFunction>((options) => {
    options.onload?.({ status: 200, response: {} })
  })
  await sendDaemonPost("http://127.0.0.1:23742/api/settings", "", null, {
    gmXhr,
    method: "GET",
    timeoutMs: 3000,
  })
  expect(gmXhr.mock.calls[0][0]).toMatchObject({ method: "GET", timeout: 3000, data: undefined })
})
