// @vitest-environment happy-dom
import { h, render } from "preact"
import { afterEach, expect, test, vi } from "vitest"
import { SettingsApp } from "../../src/settings/index.tsx"
import { DEFAULT_SETTINGS, type SettingsSnapshot } from "../../src/shared/settings.ts"

let listener: (snapshot: SettingsSnapshot) => void
vi.mock("../../src/shared/settings_client.ts", () => ({
  connectSettings: (callback: typeof listener) => {
    listener = callback
    return () => {}
  },
}))
const initial = (): SettingsSnapshot => ({
  settings: structuredClone(DEFAULT_SETTINGS),
  revision: "original",
  warning: null,
  path: "/library/settings.json",
})
let root: HTMLDivElement
async function mount() {
  const previous = listener
  root = document.createElement("div")
  document.body.append(root)
  render(h(SettingsApp, {}), root)
  await vi.waitFor(() => {
    expect(listener).toBeTypeOf("function")
    expect(listener).not.toBe(previous)
  })
  listener(initial())
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Settings"))
}
const button = (text: string) =>
  Array.from(root.querySelectorAll("button")).find((b) => b.textContent?.trim() === text)!
afterEach(() => {
  render(null, root)
  root.remove()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute("data-theme")
})

test("theme previews remain local until Save; Discard restores the saved theme", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  await mount()
  root.querySelector<HTMLButtonElement>('[aria-label="Dark theme"]')!.click()
  await vi.waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"))
  expect(fetch).not.toHaveBeenCalled()
  expect(button("Save changes").disabled).toBe(false)
  button("Discard changes").click()
  await vi.waitFor(() => expect(document.documentElement.hasAttribute("data-theme")).toBe(false))
  expect(button("Save changes").disabled).toBe(true)
})

test("Save sends a revision and separate annotation default, then clears the draft", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: string; headers: Record<string, string> }) =>
      new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved",
          settings: JSON.parse(options.body) as SettingsSnapshot["settings"],
        }),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()
  const select = root.querySelector<HTMLSelectElement>(".defaults label:nth-child(2) select")!
  select.value = "green"
  select.dispatchEvent(new Event("change", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(false))
  button("Save changes").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  const options = fetch.mock.calls[0][1]
  expect(options.headers).toMatchObject({ "If-Match": "original" })
  expect(JSON.parse(options.body) as SettingsSnapshot["settings"]).toMatchObject({
    defaultHighlightStyle: "yellow",
    defaultAnnotationStyle: "green",
  })
  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(true))
})

test("external edits preserve a dirty draft and disable saving until reload", async () => {
  await mount()
  const input = root.querySelector<HTMLInputElement>('[aria-label="Style 1 label"]')!
  input.value = "My draft"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(false))
  listener({ ...initial(), revision: "external" })
  await vi.waitFor(() => expect(root.textContent).toContain("Your draft is preserved"))
  expect(input.value).toBe("My draft")
  expect(button("Save changes").disabled).toBe(true)
})

test("Media archival card updates maxVideoSizeMb and maxAudioSizeMb", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: string; headers: Record<string, string> }) =>
      new Response(
        JSON.stringify({
          ...initial(),
          revision: "saved",
          settings: JSON.parse(options.body) as SettingsSnapshot["settings"],
        }),
      ),
  )
  vi.stubGlobal("fetch", fetch)
  await mount()
  const videoInput = root.querySelector<HTMLInputElement>('[aria-label="Video limit (MB)"]')!
  const audioInput = root.querySelector<HTMLInputElement>('[aria-label="Audio limit (MB)"]')!
  expect(videoInput.value).toBe("0")
  expect(audioInput.value).toBe("0")

  videoInput.value = "25"
  videoInput.dispatchEvent(new Event("input", { bubbles: true }))
  audioInput.value = "10"
  audioInput.dispatchEvent(new Event("input", { bubbles: true }))

  await vi.waitFor(() => expect(button("Save changes").disabled).toBe(false))
  button("Save changes").click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  const saved = JSON.parse(fetch.mock.calls[0][1].body) as SettingsSnapshot["settings"]
  expect(saved.maxVideoSizeMb).toBe(25)
  expect(saved.maxAudioSizeMb).toBe(10)
})
