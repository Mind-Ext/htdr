import { expect, test } from "vitest"
import { initReader, READER_VERSION } from "../../src/reader/index.ts"

test("reader - exports version and init function", () => {
  expect(READER_VERSION).toStrictEqual("0.1.0")
  expect(typeof initReader).toStrictEqual("function")
})
