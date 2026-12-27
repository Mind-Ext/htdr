/**
 * On-demand page capture script injected into the active tab when the user clicks
 * the htdr toolbar icon. Runs once per injection and responds to `htdr:start-capture`.
 */

import type { SettingsSnapshot } from "../../shared/settings.ts"
import { applyThemeToElement } from "../../ui/tokens.ts"
import { captureAndIngest, sendDaemonPost } from "../pipeline.ts"
import {
  createExtensionGmXhr,
  type CaptureProgressMessage,
  type HttpProxyRequestMessage,
  type HttpProxyResponseMessage,
  type StartCaptureMessage,
  type StartCaptureResponse,
} from "./protocol.ts"
import { mountCaptureToast } from "./toast.ts"
import { getWebExtApi, type WebExtApi } from "./webext.ts"

const CAPTURE_LISTENER_FLAG = "__htdrExtensionCaptureRegistered"

function isStartCaptureMessage(msg: unknown): msg is StartCaptureMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    (msg as { type?: unknown }).type === "htdr:start-capture"
  )
}

export function isAlreadyArchivedReaderPage(doc: Document): boolean {
  return Boolean(doc.querySelector('[data-htdr-injected="true"], meta[name="htdr-doc-id"]'))
}

export interface RegisterCaptureListenerOptions {
  captureFn?: typeof captureAndIngest
}

export function registerCaptureListener(
  api: WebExtApi,
  doc: Document = document,
  options?: RegisterCaptureListenerOptions,
): void {
  const captureFn = options?.captureFn ?? captureAndIngest
  const connect = api.runtime.connect
    ? (info: { name: string }) => api.runtime.connect!(info)
    : undefined
  const gmXhr = createExtensionGmXhr(
    (req: HttpProxyRequestMessage) => api.runtime.sendMessage<HttpProxyResponseMessage>(req),
    { connect },
  )

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isStartCaptureMessage(message)) return false

    void (async (): Promise<void> => {
      const toast = mountCaptureToast(doc, "Saving to htdr...")
      // Best-effort theme sync with daemon settings so the toast matches user preference.
      void sendDaemonPost<SettingsSnapshot>(`${message.daemonUrl}/api/settings`, "", null, {
        gmXhr,
        method: "GET",
        timeoutMs: 1500,
      })
        .then((snapshot) => {
          applyThemeToElement(toast.host, snapshot?.settings?.theme)
        })
        .catch(() => {})

      try {
        if (isAlreadyArchivedReaderPage(doc)) {
          const error = "Already an htdr reader page"
          toast.showError(error)
          const resp: StartCaptureResponse = {
            ok: false,
            error,
          }
          sendResponse(resp)
          return
        }

        const saved = await captureFn({
          doc,
          daemonUrl: message.daemonUrl,
          gmXhr,
          onProgress: (status, percent) => {
            toast.update(status, percent)
            const progressMsg: CaptureProgressMessage = {
              type: "htdr:capture-progress",
              status,
              percent,
            }
            void api.runtime.sendMessage(progressMsg).catch(() => {})
          },
        })

        toast.showSuccess("Saved to htdr! Redirecting...")
        const resp: StartCaptureResponse = {
          ok: true,
          readerUrl: saved.readerUrl,
        }
        sendResponse(resp)
      } catch (error) {
        const messageText = error instanceof Error ? error.message : String(error)
        toast.showError(messageText)
        const resp: StartCaptureResponse = {
          ok: false,
          error: messageText,
        }
        sendResponse(resp)
      }
    })()

    return true
  })
}

const runtimeApi = getWebExtApi()
const globalRecord = globalThis as Record<string, unknown>
if (
  runtimeApi?.runtime?.id &&
  typeof document !== "undefined" &&
  !globalRecord[CAPTURE_LISTENER_FLAG]
) {
  globalRecord[CAPTURE_LISTENER_FLAG] = true
  registerCaptureListener(runtimeApi, document)
}
