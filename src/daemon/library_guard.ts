import type { MiddlewareHandler } from "hono"
import { isLibraryInitialized } from "./init.ts"

/** Check the active library for each request, including after a setup-driven switch. */
export function requireInitializedLibrary(
  getArchiveDir: () => string,
  isPublicRoute?: (path: string) => boolean,
): MiddlewareHandler {
  return async (c, next) => {
    if (isPublicRoute?.(c.req.path)) {
      await next()
      return
    }
    if (!(await isLibraryInitialized(getArchiveDir()))) {
      return c.json(
        {
          ok: false,
          code: "LIBRARY_NOT_INITIALIZED",
          error: "Initialize the library from Setup before using this endpoint.",
          setupUrl: "/init",
        },
        409,
      )
    }
    await next()
  }
}
