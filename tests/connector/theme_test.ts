// @vitest-environment happy-dom
import { expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  discover: vi.fn(async () => null),
  request: vi.fn(async () => {
    throw new Error("HTTP 404")
  }),
  clearCache: vi.fn(),
}))
vi.mock("../../src/shared/ports.ts", () => ({ discoverActiveDaemon: mocks.discover }))
vi.mock("../../src/connector/pipeline.ts", () => ({
  captureAndIngest: vi.fn(),
  getCachedDaemonUrl: () => "http://127.0.0.1:23742",
  setCachedDaemonUrl: mocks.clearCache,
  sendDaemonPost: mocks.request,
}))
vi.mock("../../src/connector/userscript/ui.ts", () => ({
  isAcademicOrArticlePage: () => true,
  mountConnectorUi: () => ({
    save: vi.fn(),
    updateStatus: vi.fn(),
    setReaderUrl: vi.fn(),
    remove: vi.fn(),
  }),
}))

test("connector cosmetic failures retain the daemon cache and back off across polling and focus", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete")
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  try {
    await import("../../src/connector/userscript/index.ts")
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.request).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event("focus"))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30000)
    expect(mocks.request).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(30000)
    window.dispatchEvent(new Event("focus"))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.request).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(30000)
    expect(mocks.request).toHaveBeenCalledTimes(3)
    expect(mocks.clearCache).not.toHaveBeenCalled()
    expect(mocks.discover).not.toHaveBeenCalled()
  } finally {
    window.dispatchEvent(new Event("pagehide"))
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})
