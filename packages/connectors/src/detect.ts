/**
 * Server auto-detection — SPEC §6.9 (and the §10.3 transport rule, normative).
 *
 * Given a base URL and optional credentials, probe in order: Kavita → Komga →
 * OPDS (Atom vs JSON by content-type). Returns a typed `DetectionResult`.
 *
 * NORMATIVE (§10.3): credentials are NEVER sent to a probe over a plain-HTTP
 * (downgraded) origin unless the caller passes an explicit `allowHttp` opt-in.
 * This is enforced here in code — `credentialsSent` on the result reports what
 * actually happened so callers (and tests) can verify the guard held.
 *
 * Pure: only the injected `HttpClient` touches the network. Credentials pass
 * through as opaque header values; never logged, never persisted (§10.2).
 */
import { detectOpdsFlavor, type OpdsFlavor } from "./catalog.js";
import type { HttpClient } from "./index.js";
import { basicAuthHeader } from "./opds/http.js";

export type DetectedKind = "kavita" | "komga" | "opds" | "unknown";

/** Generic credentials a probe may present, depending on the server kind. */
export interface DetectCredentials {
  /** HTTP Basic (OPDS, Komga). */
  basic?: { username: string; password: string };
  /** API key — Komga `X-API-Key`. (Kavita's plugin key isn't used at probe time.) */
  apiKey?: string;
}

export interface DetectOptions {
  credentials?: DetectCredentials;
  /**
   * Explicit opt-in to send credentials to a plain-HTTP origin (§10.3). Without
   * it, probes against `http://` targets are always sent unauthenticated.
   */
  allowHttp?: boolean;
}

export interface DetectionResult {
  kind: DetectedKind;
  baseUrl: string;
  /** Present when `kind === "opds"`: which OPDS wire format was seen. */
  opdsFlavor?: OpdsFlavor;
  /** A probe saw a 401/403 — the server is there but wants (more) auth. */
  requiresAuth?: boolean;
  /**
   * Whether any credential was attached to a probe request. `false` when no
   * credentials were supplied, and — per §10.3 — `false` whenever the target is
   * plain HTTP and `allowHttp` was not set, even if credentials were supplied.
   */
  credentialsSent: boolean;
}

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    // Relative/opaque base: treat as non-HTTPS (fail closed on the cred guard).
    return false;
  }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

async function safeFetch(
  http: HttpClient,
  url: string,
  init?: RequestInit,
): Promise<Response | undefined> {
  try {
    return await http.fetch(url, init);
  } catch {
    // Network error / unreachable → treat as "not this kind", keep probing.
    return undefined;
  }
}

/**
 * Detects what kind of book server (or OPDS feed) lives at `baseUrl`.
 * Probes in the §6.9 order and stops at the first match.
 */
export async function detectSource(
  http: HttpClient,
  baseUrl: string,
  options: DetectOptions = {},
): Promise<DetectionResult> {
  const base = trimSlash(baseUrl);
  // §10.3 gate: creds may ride a probe only over HTTPS, or with explicit opt-in.
  const maySendCreds =
    Boolean(options.credentials) &&
    (isHttps(base) || options.allowHttp === true);
  let credentialsSent = false;

  const withBasic = (): Record<string, string> => {
    const b = options.credentials?.basic;
    if (maySendCreds && b) {
      credentialsSent = true;
      return { Authorization: basicAuthHeader(b.username, b.password) };
    }
    return {};
  };
  const withKomgaAuth = (): Record<string, string> => {
    const c = options.credentials;
    if (maySendCreds && c?.apiKey) {
      credentialsSent = true;
      return { "X-API-Key": c.apiKey };
    }
    return withBasic();
  };

  // ── 1. Kavita: unauthenticated health endpoint returns 200 "Ok". ──────
  const kavita = await safeFetch(http, `${base}/api/health`, { method: "GET" });
  if (kavita?.ok) {
    return { kind: "kavita", baseUrl: base, credentialsSent };
  }

  // ── 2. Komga: /api/v1 surface. 200 (authed) or 401/403 (present, needs
  //       auth) both mean Komga; 404 means it's not. ─────────────────────
  const komga = await safeFetch(http, `${base}/api/v1/libraries`, {
    method: "GET",
    headers: withKomgaAuth(),
  });
  if (komga && (komga.ok || komga.status === 401 || komga.status === 403)) {
    const result: DetectionResult = {
      kind: "komga",
      baseUrl: base,
      credentialsSent,
    };
    if (!komga.ok) result.requiresAuth = true;
    return result;
  }

  // ── 3. OPDS: fetch the URL as given, route Atom vs JSON by content-type. ─
  const opds = await safeFetch(http, base, {
    method: "GET",
    headers: withBasic(),
  });
  if (opds) {
    if (opds.status === 401 || opds.status === 403) {
      // An OPDS endpoint behind HTTP Basic (e.g. Standard Ebooks): report it as
      // OPDS-that-needs-auth rather than unknown.
      const ct = opds.headers.get("content-type");
      const result: DetectionResult = {
        kind: "opds",
        baseUrl: base,
        opdsFlavor: detectOpdsFlavor(ct),
        requiresAuth: true,
        credentialsSent,
      };
      return result;
    }
    if (opds.ok) {
      const ct = opds.headers.get("content-type") ?? "";
      const body = ct ? undefined : await opds.clone().text();
      if (
        ct.includes("opds") ||
        ct.includes("atom") ||
        ct.includes("xml") ||
        ct.includes("json") ||
        (body ?? "").trimStart().startsWith("{") ||
        (body ?? "").includes("<feed")
      ) {
        return {
          kind: "opds",
          baseUrl: base,
          opdsFlavor: detectOpdsFlavor(ct, body),
          credentialsSent,
        };
      }
    }
  }

  return { kind: "unknown", baseUrl: base, credentialsSent };
}
