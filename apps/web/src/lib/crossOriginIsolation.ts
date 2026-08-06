/**
 * Cross-origin-isolation headers (SPEC §7.2 "accepted rough edge", M2-2).
 *
 * `packages/data`'s `opfsExec` (sqlocal → SQLite over OPFS) stores the library
 * DB in the Origin Private File System; sqlocal opens it through sqlite-wasm's
 * `OpfsDb` VFS, whose async→sync bridge needs `SharedArrayBuffer`, which the
 * browser exposes only when the page is cross-origin *isolated*. That state is
 * granted solely for this exact response-header pair (sqlocal's own README
 * requires the same two, and `opfsExec`'s docblock already commits to them):
 *
 *   Cross-Origin-Opener-Policy:  same-origin
 *   Cross-Origin-Embedder-Policy: require-corp
 *
 * COOP/COEP are *response headers*, not something a `<meta>` can carry — so
 * this is a separate concern from the `<meta>` CSP `vite.config.ts` injects and
 * from the strict per-document CSP the engine injects into book content (§5.2).
 * The three compose cleanly: CSP governs what a document may load, COOP/COEP
 * govern the agent-cluster isolation `SharedArrayBuffer` needs.
 *
 * Why `require-corp` does NOT regress the §5.2 blob: reader (verified under
 * Playwright with `crossOriginIsolated === true` — see M2-2 report /
 * apps/web/README.md): COEP only gates *cross-origin* subresources. Every byte
 * the reader loads is same-origin — the content iframe is a `blob:` URL (inner
 * origin = app origin), its images/fonts/styles are `blob:`/`data:`, and
 * pdf.js's worker is `blob:`/same-origin; all satisfy CORP implicitly. Remote
 * loads are already *refused* by the injected content CSP (§5.2), so COEP never
 * sees them. A blob: iframe inherits its embedder's COEP, so the sandboxed
 * content document stays isolated too — nothing here needs the looser
 * `credentialless`.
 *
 * Without these headers sqlocal does not error: it silently falls back to an
 * in-memory database, so writes succeed but never persist — a data-loss bug.
 *
 * Production parity: the nginx image (SPEC §11.1) must send the identical pair;
 * documented in `apps/web/README.md`.
 */
export const COOP_HEADER = "Cross-Origin-Opener-Policy";
export const COEP_HEADER = "Cross-Origin-Embedder-Policy";
export const COOP_VALUE = "same-origin";
export const COEP_VALUE = "require-corp";

/** Something we can set a response header on — the shared shape of Node's
 * `ServerResponse` and Connect's response used by Vite's dev/preview servers. */
export interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/** Apply the cross-origin-isolation header pair to one response. */
export function applyCrossOriginIsolation(res: HeaderSink): void {
  res.setHeader(COOP_HEADER, COOP_VALUE);
  res.setHeader(COEP_HEADER, COEP_VALUE);
}
