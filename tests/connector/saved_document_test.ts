// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://publisher.example/article"}
import { expect, test, vi } from "vitest"
import type { GMXmlHttpRequestOptions } from "../../src/shared/ports.ts"

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
}))

vi.mock("../../src/connector/pipeline.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/connector/pipeline.ts")>()),
  captureAndIngest: mocks.capture,
}))

test("connector opens an existing archive and keeps the menu command available for re-capture", async () => {
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete")
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  const debug = vi.spyOn(console, "debug").mockImplementation(() => {})
  document.head.innerHTML =
    '<meta name="citation_title" content="Example paper"><link rel="canonical" href="https://publisher.example/paper">'

  const readerPath = "/read/publisher.example_paper/"
  const lookupRequests: GMXmlHttpRequestOptions[] = []
  const healthRequests: GMXmlHttpRequestOptions[] = []
  let daemonPort = "23743"
  const gmXhr = vi.fn((request: GMXmlHttpRequestOptions) => {
    const url = new URL(request.url)
    if (url.pathname === "/api/documents/lookup") {
      lookupRequests.push(request)
    } else {
      if (url.pathname === "/api/health") healthRequests.push(request)
      request.onload?.({
        status: url.port === daemonPort ? 200 : 404,
        response: url.pathname === "/api/health" ? '{"service":"htdr"}' : { settings: {} },
      })
    }
  })
  const registerMenuCommand = vi.fn<(name: string, action: () => void) => void>()
  vi.stubGlobal("GM_xmlhttpRequest", gmXhr)
  vi.stubGlobal("GM_registerMenuCommand", registerMenuCommand)
  const attachShadow = vi.spyOn(HTMLElement.prototype, "attachShadow")
  try {
    const daemon = "http://127.0.0.1:23743"
    const { setCachedDaemonUrl } = await import("../../src/connector/pipeline.ts")
    setCachedDaemonUrl(daemon)
    await import("../../src/connector/userscript/index.ts")
    expect(window.location.href).toBe("https://publisher.example/article")
    expect(document.getElementById("htdr-connector-host")?.shadowRoot).toBeNull()
    const shadow = attachShadow.mock.results[0]?.value as ShadowRoot | undefined
    const saveButton = shadow?.querySelector("button")
    const openLink = shadow?.querySelector("a")

    await vi.waitFor(() => expect(lookupRequests).toHaveLength(1))
    expect(new URL(lookupRequests[0].url).searchParams.get("url")).toBe(
      "https://publisher.example/paper",
    )
    lookupRequests[0].onload?.({ status: 200, response: { readerPath } })
    await vi.waitFor(() => expect(openLink?.hidden).toBe(false))
    expect(openLink?.textContent).toBe("Open in htdr")
    expect(openLink?.href).toBe(daemon + readerPath)
    expect(saveButton?.hidden).toBe(true)
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(healthRequests).toHaveLength(0)

    window.dispatchEvent(new Event("pageshow"))
    expect(lookupRequests).toHaveLength(1)

    window.dispatchEvent(new Event("focus"))
    await vi.waitFor(() => expect(lookupRequests).toHaveLength(2))
    let finishSave!: (result: { readerUrl: string }) => void
    mocks.capture.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve
        }),
    )
    registerMenuCommand.mock.calls[0][1]()
    expect(saveButton?.textContent).toBe("Saving to htdr...")
    expect(openLink?.hidden).toBe(true)

    finishSave({ readerUrl: daemon + readerPath })
    await vi.waitFor(() => expect(openLink?.hidden).toBe(false))
    lookupRequests[1].onload?.({ status: 200, response: { readerPath: null } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(openLink?.hidden).toBe(false)

    window.history.pushState(null, "", "/another-article")
    expect(openLink?.dispatchEvent(new MouseEvent("click", { cancelable: true }))).toBe(false)
    expect(saveButton?.hidden).toBe(false)
    expect(saveButton?.textContent).toBe("Save to htdr")
    expect(new URL(lookupRequests[2].url).searchParams.get("url")).toBe(
      "https://publisher.example/another-article",
    )
    lookupRequests[2].onload?.({ status: 403, response: {} })
    await vi.waitFor(() => expect(debug).toHaveBeenCalledOnce())
    expect(healthRequests).toHaveLength(0)

    mocks.capture.mockResolvedValueOnce({ readerUrl: daemon + "/read/another-article/" })
    saveButton?.click()
    expect(mocks.capture).toHaveBeenLastCalledWith(expect.objectContaining({ omitCanonical: true }))
    await vi.waitFor(() => expect(openLink?.hidden).toBe(false))

    document.querySelector("link")!.href = "https://publisher.example/another-paper"
    await vi.waitFor(() => expect(lookupRequests).toHaveLength(4), { timeout: 2000 })
    expect(new URL(lookupRequests[3].url).searchParams.get("url")).toBe(
      "https://publisher.example/another-paper",
    )
    lookupRequests[3].onload?.({ status: 200, response: { readerPath: null } })
    await new Promise((resolve) => setTimeout(resolve, 0))

    daemonPort = "23744"
    window.dispatchEvent(new Event("focus"))
    await vi.waitFor(() => expect(lookupRequests).toHaveLength(5))
    lookupRequests[4].onerror?.(new Error("Connection refused"))
    await vi.waitFor(() => expect(lookupRequests).toHaveLength(6))
    expect(new URL(lookupRequests[5].url).port).toBe(daemonPort)
    lookupRequests[5].onload?.({ status: 200, response: { readerPath } })
    await vi.waitFor(() => expect(openLink?.href).toBe("http://127.0.0.1:23744" + readerPath))

    document.querySelector("link")!.setAttribute("href", "/legacy-relative-canonical")
    window.dispatchEvent(new Event("focus"))
    expect(new URL(lookupRequests[6].url).searchParams.get("url")).toBe(
      "https://publisher.example/another-article",
    )
    lookupRequests[6].onload?.({ status: 200, response: { readerPath: null } })
    expect(openLink?.hidden).toBe(true)
  } finally {
    window.dispatchEvent(new Event("pagehide"))
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})
