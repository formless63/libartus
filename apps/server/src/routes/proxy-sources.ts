/**
 * Proxy-source registration/management API (SPEC §7.3, §10.3, §10.4).
 *
 * Lets the authenticated web "connect via sync server" flow (M5-5) register a
 * book-server credential SERVER-SIDE, so `ALL /proxy/:sourceId/*` can inject it
 * and the web client holds none (D1, SPEC §10.2). Every route is bearer-authed
 * with the same per-device token as the native sync surface (constant-time
 * compare in {@link ServerStore.verifyToken}); auth is applied by the caller.
 *
 * The injected credential headers are a WRITE-ONLY secret: accepted on POST,
 * stored server-side only, and NEVER returned by any GET — list/get responses
 * expose only `baseUrl`, `id`, `allowPrivate`, and a boolean `hasCredentials`.
 *
 * Registration is held to the SAME SSRF host rules the proxy enforces per hop
 * (SPEC §10.4): {@link assertHostAllowed} runs here too, so this endpoint can
 * never persist a source pointing at a link-local / metadata / loopback /
 * private target a public source may not reach. Registration is not a bypass.
 * Plain-http base URLs additionally require the explicit `allowPrivate` opt-in
 * (SPEC §10.3 — no silent transport downgrade).
 */

import { Hono } from "hono";
import type { AppEnv } from "../app.js";
import { assertHostAllowed, type ResolveHost, SsrfError } from "../ssrf.js";
import type { ProxySource, ServerStore } from "../store.js";

export interface ProxySourcesDeps {
  readonly store: ServerStore;
  readonly resolveHost: ResolveHost;
}

/** Public, secret-free projection of a source. `injectHeaders` is never here. */
interface ProxySourceView {
  id: string;
  baseUrl: string;
  allowPrivate: boolean;
  hasCredentials: boolean;
}

function toView(src: ProxySource): ProxySourceView {
  return {
    id: src.id,
    baseUrl: src.baseUrl,
    allowPrivate: src.allowPrivate,
    hasCredentials: Object.keys(src.injectHeaders).length > 0,
  };
}

/** Source ids become a path segment in `/proxy/:sourceId` — keep them safe. */
const ID_RE = /^[A-Za-z0-9._-]+$/;
/** RFC 7230 header field-name token. */
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
/** CR/LF in a header value would enable response/header splitting. */
const CTL_RE = /[\r\n]/;

export function proxySourcesRoutes(deps: ProxySourcesDeps): Hono<AppEnv> {
  const { store, resolveHost } = deps;
  const r = new Hono<AppEnv>();

  // Create or update a source (upsert by id). Write-only credential intake.
  r.post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return c.json({ error: "body must be a JSON object" }, 400);
    }

    const { id, baseUrl } = body;
    if (typeof id !== "string" || !ID_RE.test(id)) {
      return c.json(
        { error: "id must be a non-empty [A-Za-z0-9._-] string" },
        400,
      );
    }
    if (typeof baseUrl !== "string" || baseUrl.length === 0) {
      return c.json({ error: "baseUrl is required" }, 400);
    }
    const allowPrivate = body.allowPrivate === true;

    // Injected credential headers (optional; a source may carry none).
    const rawHeaders = body.injectHeaders ?? {};
    if (
      typeof rawHeaders !== "object" ||
      rawHeaders === null ||
      Array.isArray(rawHeaders)
    ) {
      return c.json({ error: "injectHeaders must be an object" }, 400);
    }
    const injectHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(
      rawHeaders as Record<string, unknown>,
    )) {
      if (!HEADER_NAME_RE.test(k)) {
        return c.json({ error: `invalid header name: ${k}` }, 400);
      }
      if (typeof v !== "string" || CTL_RE.test(v)) {
        return c.json({ error: `invalid header value for ${k}` }, 400);
      }
      injectHeaders[k] = v;
    }

    // baseUrl shape + scheme (§10.3: plain http needs the allowPrivate opt-in).
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      return c.json({ error: "baseUrl is not a valid URL" }, 400);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return c.json({ error: "baseUrl must be http or https" }, 400);
    }
    if (url.protocol === "http:" && !allowPrivate) {
      return c.json(
        { error: "plain-http baseUrl requires allowPrivate opt-in" },
        400,
      );
    }

    // Same SSRF host rules the proxy enforces per hop — not a bypass (§10.4).
    try {
      await assertHostAllowed(url.hostname, allowPrivate, resolveHost);
    } catch (err) {
      if (err instanceof SsrfError) {
        return c.json(
          { error: "baseUrl blocked by proxy policy", reason: err.reason },
          400,
        );
      }
      return c.json(
        { error: "cannot validate baseUrl host", reason: "unresolvable" },
        400,
      );
    }

    const source: ProxySource = { id, baseUrl, injectHeaders, allowPrivate };
    store.upsertProxySource(source);
    return c.json(toView(source), 200);
  });

  // List all sources — secrets projected away.
  r.get("/", (c) => {
    return c.json({ sources: store.listProxySources().map(toView) });
  });

  // Fetch one source — secrets projected away.
  r.get("/:id", (c) => {
    const src = store.getProxySource(c.req.param("id"));
    if (!src) return c.json({ error: "unknown source" }, 404);
    return c.json(toView(src));
  });

  // Remove a source.
  r.delete("/:id", (c) => {
    const id = c.req.param("id");
    if (!store.deleteProxySource(id)) {
      return c.json({ error: "unknown source" }, 404);
    }
    return c.json({ id, deleted: true });
  });

  return r;
}
