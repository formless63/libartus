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
 * Where pdf.js's worker lives, or `null` when this environment has no workers.
 *
 * pdf.js will not open anything until it knows: in Node it detects the platform
 * and parses on the main thread, but in a browser `getDocument()` throws
 * `No "GlobalWorkerOptions.workerSrc" specified` — and a browser is every
 * environment the app actually ships to (SPEC §2). Node-only tests never see
 * this, which is exactly why `test/browser/pdf.browser.test.ts` exists.
 *
 * `new URL(specifier, import.meta.url)` is the form bundlers recognise and
 * rewrite to the emitted worker chunk, so there is no build-time path string
 * here to get wrong and nothing framework-specific in the source. pdf.js
 * constructs a fresh module worker per document from it — `workerPort` would
 * hand every document the same port instead.
 */
function resolveWorkerSrc(): string | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new URL("pdfjs-dist/build/pdf.worker.mjs", import.meta.url).href;
  } catch {
    // No bundler rewrote it and the specifier is not a valid relative URL.
    return null;
  }
}

/**
 * Load pdf.js, picking the build that can run here and pointing it at its
 * worker.
 *
 * `DOMMatrix` is the marker for the build: the modern one dereferences it while
 * evaluating its canvas module, so its absence (Node, jsdom, some worker
 * contexts) means the legacy build is the only one that will even import.
 */
export function loadPdfjs(): Promise<PdfjsModule> {
  modulePromise ??= (
    typeof globalThis.DOMMatrix === "undefined"
      ? import("pdfjs-dist/legacy/build/pdf.mjs")
      : (import("pdfjs-dist") as unknown as Promise<PdfjsModule>)
  ).then((module) => {
    // Never clobber a caller's own choice, nor the path pdf.js sets for itself
    // under Node (where it disables the worker outright).
    if (!module.GlobalWorkerOptions.workerSrc) {
      const src = resolveWorkerSrc();
      if (src) module.GlobalWorkerOptions.workerSrc = src;
    }
    return module;
  });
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
