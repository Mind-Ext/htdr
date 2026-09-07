/**
 * htdr Connector Entry Point
 *
 * Runs in browser via Tampermonkey / Violentmonkey (compiled to dist/htdr-connector.user.js).
 * Captures live DOM, rasterizes canvas elements, extracts metadata,
 * performs preflight CAS deduplication, and submits to local daemon.
 */

export const CONNECTOR_VERSION = "0.1.0"

export function initConnector(): void {
  // Placeholder: Ingestion capture pipeline in Step 2
}
