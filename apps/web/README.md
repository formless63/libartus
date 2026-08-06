# @endpaper/web

The web-core SPA (SPEC §8). Vite + React 19. Consumed as-is by the Capacitor
shells (`apps/mobile`, SPEC §9).

## Cross-origin isolation (OPFS SQLite) — required in production

The web DB driver `opfsExec` (`packages/data`, sqlocal → SQLite over OPFS,
SPEC §7.2) stores the library/annotations database in the Origin Private File
System. sqlocal opens it through sqlite-wasm's `OpfsDb` VFS, whose async→sync
bridge needs `SharedArrayBuffer`, which the browser only exposes when the page
is **cross-origin isolated**. That state requires this exact response-header
pair on the app's own document:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

**These are HTTP response headers — a `<meta>` tag cannot set them.** They are a
separate concern from the app's `<meta>` CSP (`vite.config.ts`,
`appContentSecurityPolicy`) and the strict per-document CSP the engine injects
into book content (`packages/engine`, SPEC §5.2); the two compose cleanly.

Without them sqlocal does **not** error — its processor silently falls back to
an in-memory database, so writes appear to succeed but never persist. Treat a
missing header as a data-loss bug, not a warning.

- **Dev / preview:** handled automatically — `vite.config.ts`'s
  `crossOriginIsolation` plugin sends both headers on every dev- and
  preview-server response.
- **Production (nginx):** the release image (SPEC §11.1, `nginx:alpine` serving
  `apps/web/dist`) must send the identical pair. Add to the `server`/`location`
  block that serves the SPA:

  ```nginx
  # Cross-origin isolation for OPFS SQLite (SPEC §7.2). Required, or the web
  # client silently loses persistence (falls back to an in-memory DB).
  add_header Cross-Origin-Opener-Policy  same-origin   always;
  add_header Cross-Origin-Embedder-Policy require-corp  always;
  ```

  `always` so the headers are also sent on error responses. Keep them on the
  document responses; static same-origin assets need no per-asset CORP because
  same-origin subresources satisfy `require-corp` implicitly.

### Why `require-corp` does not break the sandboxed book reader (SPEC §5.2)

COEP `require-corp` only gates **cross-origin** subresources. Every byte the
reader loads is same-origin: the content iframe is a `blob:` URL (inner origin =
app origin), its images/fonts/styles are `blob:`/`data:`, and pdf.js's worker is
`blob:`/same-origin — all satisfy CORP implicitly. Remote book resources are
already *refused* by the injected content CSP (§5.2), so COEP never sees them. A
`blob:` iframe inherits its embedder's COEP, so the `sandbox="allow-same-origin"`
content document stays isolated too. Verified under Playwright with
`crossOriginIsolated === true`: the sandboxed blob: iframe loads and stays
same-origin, a blob: subresource image loads, and a blob: worker boots — so
`require-corp` (the pair sqlocal documents) is used rather than the looser
`credentialless`; nothing here needs credentialless.

## Dev-only OPDS proxy (M2-10)

Browsing a cross-origin OPDS source (e.g. gutenberg.org) from the browser is
CORS-blocked — those hosts send no `Access-Control-Allow-Origin`. The real fix
is the authenticated sync-server proxy (SPEC §7.3, M5): the web client holds
zero credentials and browses through it.

Until M5, `vite.config.ts` defines a **dev-server-only** `server.proxy` route
so browse/download work end-to-end locally:

    /opds/gutenberg/*  →  https://www.gutenberg.org/*

The web `HttpClient` (`src/connectors/webHttpClient.ts`) rewrites known preset
origins onto that path in dev (`toRequestUrl`). Keep the two halves in sync: the
rewrite here and the proxy target there.

This is dev-only and weakens no security invariant: it is absent from the
production build (nginx serves static files, SPEC §11.1), the fetch stays
same-origin, and the web client stores no credentials. **Production cross-origin
browse depends on the M5 sync-server proxy.**
