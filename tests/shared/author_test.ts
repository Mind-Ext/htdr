import { expect, test } from "vitest"
import { formatAuthorName, normalizeAuthors } from "../../src/shared/author.ts"

test("formatAuthorName flips Last, First names and initials into First Last", () => {
  expect(formatAuthorName("Doe, Jane")).toBe("Jane Doe")
  expect(formatAuthorName("He, Kaiming")).toBe("Kaiming He")
  expect(formatAuthorName("van der Waals, Johannes")).toBe("Johannes van der Waals")
  expect(formatAuthorName("de la Cruz, Maria E.")).toBe("Maria E. de la Cruz")
  expect(formatAuthorName("Garcia Marquez, Gabriel")).toBe("Gabriel Garcia Marquez")
  expect(formatAuthorName("Wang, Y.")).toBe("Y. Wang")
  expect(formatAuthorName("Smith, J.D.")).toBe("J.D. Smith")
  expect(formatAuthorName("Lee, M.S.")).toBe("M.S. Lee")
  expect(formatAuthorName("Kim, S.A.")).toBe("S.A. Kim")
  expect(formatAuthorName("Park, B.S.")).toBe("B.S. Park")
  expect(formatAuthorName("Smith, V")).toBe("V Smith")
  expect(formatAuthorName("Ai, Weiwei")).toBe("Weiwei Ai")
  expect(formatAuthorName("O'Connor, Sean")).toBe("Sean O'Connor")
  expect(formatAuthorName("Smith-Jones, Anna")).toBe("Anna Smith-Jones")
  expect(formatAuthorName("  Li ,   Wei  ")).toBe("Wei Li")
})

test("formatAuthorName preserves First Last, suffixes, credentials, multi-author strings, and institutions", () => {
  expect(formatAuthorName("Jane Doe")).toBe("Jane Doe")
  expect(formatAuthorName("Ada")).toBe("Ada")
  expect(formatAuthorName("John Smith, Jr.")).toBe("John Smith, Jr.")
  expect(formatAuthorName("Robert Martin, III")).toBe("Robert Martin, III")
  expect(formatAuthorName("Jane Doe, PhD")).toBe("Jane Doe, PhD")
  expect(formatAuthorName("Alice Chen, M.D.")).toBe("Alice Chen, M.D.")
  expect(formatAuthorName("OpenAI, Inc.")).toBe("OpenAI, Inc.")
  expect(formatAuthorName("Jane Doe, John Smith")).toBe("Jane Doe, John Smith")
  expect(formatAuthorName("Google Research, Zurich")).toBe("Google Research, Zurich")
  expect(formatAuthorName("Department of Computer Science, Stanford University")).toBe(
    "Department of Computer Science, Stanford University",
  )
})

test("formatAuthorName handles two-comma suffix forms and edge cases", () => {
  expect(formatAuthorName("Smith, Jr., John")).toBe("John Smith, Jr.")
  expect(formatAuthorName("Martin, III, Robert C.")).toBe("Robert C. Martin, III")
  expect(formatAuthorName("Smith, John, Jr.")).toBe("John Smith, Jr.")
  expect(formatAuthorName("Google, DeepMind, London")).toBe("Google, DeepMind, London")
  expect(formatAuthorName("Doe, Jane,")).toBe("Jane Doe")
  expect(formatAuthorName("Alice,")).toBe("Alice")
  expect(formatAuthorName(", Alice")).toBe("Alice")
  expect(formatAuthorName(",,,")).toBe("")
  expect(formatAuthorName("   ")).toBe("")
})

test("normalizeAuthors formats, deduplicates, and filters empty values", () => {
  expect(normalizeAuthors(["Doe, Jane", "Jane Doe", "He, Kaiming", "  "])).toStrictEqual([
    "Jane Doe",
    "Kaiming He",
  ])
  expect(normalizeAuthors([])).toBeUndefined()
  expect(normalizeAuthors(["  "])).toBeUndefined()
  expect(normalizeAuthors(undefined)).toBeUndefined()
})
