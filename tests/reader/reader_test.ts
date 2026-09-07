import { assertEquals } from "@std/assert"
import { initReader, READER_VERSION } from "../../src/reader/index.ts"

Deno.test("reader - exports version and init function", () => {
  assertEquals(READER_VERSION, "0.1.0")
  assertEquals(typeof initReader, "function")
})
