/**
 * pdf.js loading and configuration.
 *
 * Two builds ship in `pdfjs-dist`: the modern one, which touches `DOMMatrix`
 * and friends at module scope, and the `legacy` one, which does not. Which is
 * correct depends on where the engine is running, so the choice is made once
 * here rather than at every call site — and lazily, so a reader that never
 * opens a PDF never pays for parsing pdf.js.
 */

import type { DocumentInitParameters } from "pdfjs-dist/types/src/display/api.js";

/** The slice of pdf.js the engine uses. */
export type PdfjsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let modulePromise: Promise<PdfjsModule> | null = null;

/**
 * Load pdf.js, picking the build that can run here.
 *
 * `DOMMatrix` is the marker: the modern build dereferences it while evaluating
 * its canvas module, so its absence (Node, jsdom, some worker contexts) means
 * the legacy build is the only one that will even import.
 */
export function loadPdfjs(): Promise<PdfjsModule> {
  modulePromise ??=
    typeof globalThis.DOMMatrix === "undefined"
      ? import("pdfjs-dist/legacy/build/pdf.mjs")
      : (import("pdfjs-dist") as unknown as Promise<PdfjsModule>);
  return modulePromise;
}

/**
 * `getDocument` parameters that hold the SPEC §10.1 line for PDFs.
 *
 * A PDF is untrusted input just like an EPUB. pdf.js ≥6 no longer compiles any
 * document-derived data with `new Function`, so the old `isEvalSupported`
 * switch is gone and there is nothing left to turn off on that front; what
 * remains to lock down is scripting surface and network reach:
 *  - `enableXfa: false` — XFA forms are a scripting surface; refuse them.
 *  - no `cMapUrl` / `standardFontDataUrl` / `docBaseUrl`, plus
 *    `useWorkerFetch: false` and `useSystemFonts: false` — every one of those
 *    is a way for a document to cause a fetch or reach outside the sandbox, and
 *    remote loads are off by default. Pages using exotic encodings degrade
 *    visually instead of phoning home.
 *  - `stopAtErrors: true` — a malformed page rejects rather than rendering a
 *    partial result the caller cannot tell apart from a good one.
 */
export const SAFE_DOCUMENT_PARAMETERS = {
  enableXfa: false,
  useWorkerFetch: false,
  useSystemFonts: false,
  disableAutoFetch: true,
  stopAtErrors: true,
} as const satisfies Partial<DocumentInitParameters>;
