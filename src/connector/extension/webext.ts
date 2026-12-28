/**
 * Minimal cross-browser WebExtension (Chrome / Firefox MV3) API surface.
 * Avoids external @types/chrome dependencies while keeping strict TypeScript safety.
 */

export interface WebExtTab {
  id?: number
  url?: string
  active?: boolean
}

export interface WebExtMessageSender {
  tab?: WebExtTab
  id?: string
  url?: string
}

export interface WebExtAlarm {
  name: string
}

export interface WebExtPort {
  name: string
  sender?: WebExtMessageSender
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(cb: (message: unknown) => void): void }
  onDisconnect: { addListener(cb: () => void): void }
}

export interface WebExtStorageChange {
  oldValue?: unknown
  newValue?: unknown
}

export interface WebExtStorageArea {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

export interface WebExtApi {
  runtime: {
    id?: string
    lastError?: { message?: string }
    getURL?(path: string): string
    openOptionsPage?(): Promise<void> | void
    onInstalled?: { addListener(cb: () => void): void }
    onStartup?: { addListener(cb: () => void): void }
    onMessage: {
      addListener(
        cb: (
          message: unknown,
          sender: WebExtMessageSender,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void
    }
    sendMessage<T = unknown>(message: unknown): Promise<T>
    connect?(connectInfo?: { name?: string }): WebExtPort
    onConnect?: { addListener(cb: (port: WebExtPort) => void): void }
  }
  storage?: {
    local: WebExtStorageArea
    onChanged?: {
      addListener(
        cb: (changes: Record<string, WebExtStorageChange>, areaName: string) => void,
      ): void
    }
  }
  action: {
    onClicked: { addListener(cb: (tab: WebExtTab) => void): void }
    setIcon(details: { path: Record<string, string>; tabId?: number }): Promise<void> | void
    setTitle(details: { title: string; tabId?: number }): Promise<void> | void
    setBadgeText(details: { text: string; tabId?: number }): Promise<void> | void
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void> | void
  }
  tabs: {
    sendMessage<T = unknown>(tabId: number, message: unknown): Promise<T>
    create?(createProperties: { url: string }): Promise<WebExtTab> | void
    onActivated?: { addListener(cb: (activeInfo: { tabId: number }) => void): void }
  }
  contextMenus?: {
    create(createProperties: { id: string; title: string; contexts: string[] }): void
    update?(
      id: string | number,
      updateProperties: { title?: string; enabled?: boolean },
    ): Promise<void> | void
    removeAll?(): Promise<void> | void
    onClicked: {
      addListener(cb: (info: { menuItemId: string | number }, tab?: WebExtTab) => void): void
    }
  }
  scripting: {
    executeScript(details: { target: { tabId: number }; files: string[] }): Promise<unknown>
  }
  alarms?: {
    get?(name: string): Promise<WebExtAlarm | undefined>
    create(name: string, alarmInfo: { periodInMinutes: number }): void
    onAlarm: { addListener(cb: (alarm: WebExtAlarm) => void): void }
  }
  permissions?: {
    contains(permissions: { origins?: string[]; permissions?: string[] }): Promise<boolean>
    request(permissions: { origins?: string[]; permissions?: string[] }): Promise<boolean>
  }
  windows?: {
    WINDOW_ID_NONE: number
    onFocusChanged: { addListener(cb: (windowId: number) => void): void }
  }
}

declare global {
  var browser: WebExtApi | undefined
  var chrome: WebExtApi | undefined
}

/**
 * Returns the active WebExtension API namespace (`browser` on Firefox, `chrome` on Chromium).
 */
export function getWebExtApi(): WebExtApi | undefined {
  if (typeof globalThis === "undefined") return undefined
  return globalThis.browser ?? globalThis.chrome
}
