import type { ServerResponse } from "node:http";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { applyCrossOriginIsolation } from "./src/lib/crossOriginIsolation.js";

/**
 * Sends COOP/COEP (`same-origin` + `require-corp`) on every dev- and
 * preview-server response so the SPA is cross-origin isolated and OPFS SQLite
 * (`opfsExec`, SPEC §7.2) works locally — the header pair, why it is required,
 * and why it does not regress the §5.2 blob: reader are documented on
 * `applyCrossOriginIsolation` and in `apps/web/README.md`.
 *
 * These are HTTP response headers, orthogonal to `appContentSecurityPolicy()`
 * below (a `<meta>` CSP); the two compose. Build output carries no headers
 * (that is nginx's job in production, SPEC §11.1); only the servers need this.
 */
function crossOriginIsolation(): Plugin {
  const middleware = (
    _req: unknown,
    res: ServerResponse,
    next: () => void,
  ): void => {
    applyCrossOriginIsolation(res);
    next();
  };
  return {
    name: "endpaper:cross-origin-isolation",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

/**
 * App-page CSP (SPEC §5.2/§10 follow-up, recorded in M1-2/M1-9 notes —
 * `docs/BACKLOG.md` M1-7): a `<meta>` CSP for `apps/web`'s own document,
 * distinct from the strict no-script policy the engine injects into every
 * *content* document (`packages/engine/src/sandbox/policy.ts`) — that one
 * protects book content from the app; this one is sane defaults for a Vite
 * SPA plus the two things the engine needs from its host page:
 *
 *  - `connect-src blob:` — `guardBookResources` (packages/engine/src/sandbox/
 *    resources.ts) re-publishes every section by `fetch()`ing foliate's
 *    `blob:` URL from *this* page's context before re-wrapping it with the
 *    content CSP; without this the fetch itself is blocked.
 *  - `worker-src 'self' blob:` — pdf.js's worker: a same-origin module
 *    worker normally (`'self'`), but pdf.js's fake-worker fallback path can
 *    also spin one up from a `blob:` URL.
 *  - `frame-src blob:` — the content iframe itself navigates to a `blob:`
 *    URL minted by the same guard; without this the iframe is refused before
 *    the sandboxed-content policy even gets a chance to apply (SPEC §5.2).
 *
 * `style-src` carries `'unsafe-inline'` in *both* modes — not just dev —
 * for the same reason the engine's own content CSP does (see that file's
 * docblock): the reader chrome positions the highlight-menu popover at
 * `SelectionInfo.rect` and paints theme vars (`applyThemeVars` in
 * `packages/ui`) via `element.style`, and Chromium enforces `style-src`
 * against script-driven inline-style writes too (confirmed empirically —
 * a strict `style-src 'self'` production build threw real
 * "Applying inline style violates..." console errors under Playwright for
 * exactly those writes). It buys nothing to block: nothing else in this
 * policy opens a fetch channel through CSS (`connect-src`/`img-src` stay
 * locked down), so CSS can't exfiltrate even with `unsafe-inline`.
 *
 * Dev-only relaxations, gated on `command === "serve"` so the production
 * build never carries them (verified against the real dev/build HTML —
 * see DECISIONS in the M1-7 report):
 *  - `script-src 'unsafe-inline'` — `@vitejs/plugin-react` injects an inline
 *    `<script type="module">` React-Refresh preamble into dev HTML; it
 *    carries no nonce (checked: not in its output), so Vite's `html.cspNonce`
 *    option can't cover it either. Gone entirely in the production bundle
 *    (single external `<script type="module" src=...>`, verified via
 *    `vite build`).
 *  - `connect-src` widened with `ws:`/`wss:` for the HMR socket, spelled out
 *    explicitly rather than relying on `'self'`'s implicit ws-upgrade match.
 */
function appContentSecurityPolicy(): Plugin {
  let isDev = false;
  return {
    name: "endpaper:app-csp",
    configResolved(config) {
      isDev = config.command === "serve";
    },
    transformIndexHtml() {
      const scriptSrc = isDev ? "'self' 'unsafe-inline'" : "'self'";
      const styleSrc = "'self' 'unsafe-inline'";
      const connectSrc = isDev ? "'self' blob: ws: wss:" : "'self' blob:";
      const policy = [
        "default-src 'self'",
        `script-src ${scriptSrc}`,
        `style-src ${styleSrc}`,
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        `connect-src ${connectSrc}`,
        "worker-src 'self' blob:",
        "frame-src blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; ");
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: policy },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    appContentSecurityPolicy(),
    crossOriginIsolation(),
  ],
  // ── DEV-ONLY OPDS proxy (M2-10) ───────────────────────────────────────────
  // A browser fetch to a cross-origin OPDS host (gutenberg.org) is CORS-blocked;
  // the real authenticated proxy is the M5 sync-server (SPEC §7.3). For a WORKING
  // M2 dev demo only, this same-origin route forwards to the Gutenberg OPDS host
  // so browse/download work end-to-end locally. The web `HttpClient` rewrites
  // preset origins onto this path (see `src/connectors/webHttpClient.ts`, which
  // MUST stay in sync with the route below). This weakens no security invariant:
  // it is dev-server only (absent from the production build — nginx serves static
  // files, SPEC §11.1), still a same-origin fetch, and the web client stores no
  // credentials. Production cross-origin browse depends on the M5 proxy.
  server: {
    proxy: {
      "/opds/gutenberg": {
        target: "https://www.gutenberg.org",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/opds\/gutenberg/, ""),
      },
    },
  },
  // sqlocal build requirements (M2-2 findings, SPEC §7.2): its OPFS driver runs
  // sqlite-wasm inside a Web Worker that is an ES module, so workers must be
  // bundled as ESM — the classic-worker default breaks its `import`s. And
  // sqlocal / @sqlite.org/sqlite-wasm ship the `.wasm` alongside pre-bundled ESM
  // that esbuild's dep-optimizer mangles; excluding them keeps Vite serving the
  // package's own module graph (and its wasm) untouched.
  worker: { format: "es" },
  optimizeDeps: { exclude: ["sqlocal", "@sqlite.org/sqlite-wasm"] },
});
