/**
 * OPDS-PSE page streaming + the shared PageProvider abstraction — SPEC §6.4.
 *
 * OPDS-PSE (namespace `http://vaemendis.net/opds-pse/ns`) lets a comic server
 * stream a CBZ/CBR page-by-page instead of shipping the whole archive: an
 * acquisition link carries `pse:count` (total pages) and a URL template with a
 * `{pageNumber}` token that is **0-based** (§6.4). Kavita, Komga and any
 * Komf-compatible server expose this.
 *
 * `PageProvider` is the clean boundary between this package and the reader
 * engine's CBZ host (M4-2): the host renders page N lazily instead of holding a
 * whole Blob. It is a deliberately *structural, framework-free* interface —
 * `{ count, fetchPage(n) }` and nothing more — so the engine can consume a
 * connectors-built provider WITHOUT importing this package (SPEC §2 forbids
 * `engine → connectors`) and this package never imports the engine. TypeScript's
 * structural typing makes a value produced here assignable to an identically
 * shaped interface the engine declares locally; neither side needs the other's
 * type. See the note on `PageProvider` below.
 *
 * Pure: the only I/O is the injected `HttpClient`. Auth material passed via
 * `headers` is opaque — never logged, never persisted (SPEC §10.2).
 */
import type { HttpClient } from "./index.js";
import type { Acquisition } from "./model.js";

/**
 * Lazy page-image source for a streamed comic (SPEC §6.4, M4).
 *
 * Structural by design — the reader engine's CBZ host consumes this shape but
 * must not import `@libartus/connectors` (SPEC §2 boundary: `engine → connectors`
 * is forbidden). The host declares a local interface of the same shape; a
 * `PageProvider` built here is assignable to it with no cross-package import.
 * Keep this interface minimal and dependency-free so that stays true.
 */
export interface PageProvider {
  /** Total number of pages (OPDS-PSE `pse:count`, or a native page count). */
  readonly count: number;
  /**
   * Fetches page `index` as raw image bytes. `index` is **0-based** (§6.4 PSE
   * semantics), regardless of any 1-based offset the underlying server uses.
   * Rejects on a non-2xx response or an out-of-range index.
   */
  fetchPage(index: number): Promise<Uint8Array>;
  /**
   * Last page the server reported as read (OPDS-PSE `pse:lastRead`, v1.2), when
   * advertised. 0-based to match `fetchPage`; absent when the feed omitted it.
   */
  readonly lastRead?: number;
}

/** The OPDS-PSE page-number token substituted per request (§6.4). */
export const PSE_PAGE_TOKEN = "{pageNumber}";

/**
 * Default per-page byte cap (64 MiB) — the *fetch-side* half of the streamed
 * comic's "can't OOM the tab" guarantee (SPEC §10.1). A streamed page is a
 * single image; even a large colour scan is a few MiB, so this is generous
 * headroom while still refusing a provider that streams something archive-sized
 * down the single-page path.
 *
 * The cap is enforced *before/while* the body is buffered (see
 * {@link readBodyCapped}), not after — a hostile provider must not be able to
 * materialise more than ~cap+one-chunk bytes. The reader engine keeps an
 * independent post-materialisation cap of its own as a cheap backstop; this
 * constant is deliberately duplicated on the engine side (SPEC §2 forbids a
 * cross-package import), not shared through one.
 */
export const DEFAULT_MAX_PAGE_BYTES = 64 * 1024 * 1024;

/**
 * Substitutes the `{pageNumber}` token in an OPDS-PSE URL template with a
 * concrete page number. All occurrences are replaced. The caller decides the
 * numbering base (PSE is 0-based; a native endpoint may be 1-based — see
 * `indexOffset` on `pageProviderFromTemplate`).
 */
export function fillPageTemplate(template: string, pageNumber: number): string {
  return template.split(PSE_PAGE_TOKEN).join(String(pageNumber));
}

/** Thrown when a page fetch returns a non-2xx response. Carries no creds. */
export class PageFetchError extends Error {
  readonly status: number;
  readonly url: string;
  constructor(url: string, status: number) {
    super(`Page request failed: ${status} ${url}`);
    this.name = "PageFetchError";
    this.status = status;
    this.url = url;
  }
}

/**
 * Thrown when a page exceeds the per-page byte cap (SPEC §10.1). Raised *before*
 * the whole body is buffered — either from a declared `Content-Length` that
 * already exceeds the cap (no body read at all) or from the running total
 * crossing the cap mid-stream, at which point the response body is cancelled.
 * `bytes` is the offending size (the declared length, or the bytes seen so far).
 */
export class PageTooLargeError extends Error {
  readonly url: string;
  readonly bytes: number;
  readonly cap: number;
  constructor(url: string, bytes: number, cap: number) {
    super(`Page exceeds the ${cap}-byte cap (${bytes} bytes): ${url}`);
    this.name = "PageTooLargeError";
    this.url = url;
    this.bytes = bytes;
    this.cap = cap;
  }
}

/**
 * Read a response body into bytes without ever materialising more than
 * ~`maxBytes`+one-chunk (SPEC §10.1). The cap is checked *before/during*
 * buffering, so a hostile page provider cannot OOM the tab before a
 * post-buffer size check would run:
 *
 *  1. If `Content-Length` is present and already exceeds the cap, reject
 *     immediately without reading a single body byte.
 *  2. Otherwise stream `res.body`, accumulating chunks against a running total,
 *     and the moment that total exceeds the cap cancel the stream and throw —
 *     so a missing or lying `Content-Length` cannot get past the cap either.
 *
 * Falls back to `arrayBuffer()` only when the response exposes no readable body
 * stream (e.g. an empty/204 body), still enforcing the cap on the result.
 */
async function readBodyCapped(
  res: Response,
  url: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = res.headers.get("content-length");
  if (declared !== null) {
    const n = Number(declared);
    // Fail fast on a trustworthy oversized length; never touch the body.
    if (Number.isFinite(n) && n > maxBytes) {
      throw new PageTooLargeError(url, n, maxBytes);
    }
  }

  const body = res.body;
  if (!body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new PageTooLargeError(url, bytes.byteLength, maxBytes);
    }
    return bytes;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        // Stop the transfer — do not read past ~cap+one-chunk.
        await reader.cancel();
        throw new PageTooLargeError(url, total, maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    // No-op after a cancel(); harmless on the normal completion path.
    try {
      reader.releaseLock();
    } catch {
      // Reader already released (e.g. after cancel); nothing to do.
    }
  }

  if (chunks.length === 1) return chunks[0] as Uint8Array;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Options for building a `PageProvider` over a `{pageNumber}` URL template. */
export interface PageProviderOptions {
  /** Headers to attach to every page request (e.g. an auth header). */
  headers?: Record<string, string>;
  /**
   * Added to the 0-based `fetchPage` index before templating. Default 0 (true
   * OPDS-PSE). Komga's native pages endpoint is 1-based → pass 1 so a
   * `fetchPage(0)` requests the server's page 1.
   */
  indexOffset?: number;
  /** `pse:lastRead` (0-based) to surface on the provider, when known. */
  lastRead?: number;
  /**
   * Per-page byte cap, enforced *before/while* the body is buffered so a
   * hostile provider can't OOM the tab (SPEC §10.1). Default
   * {@link DEFAULT_MAX_PAGE_BYTES} (64 MiB). A page whose declared
   * `Content-Length` or streamed running total exceeds this rejects with
   * {@link PageTooLargeError}.
   */
  maxPageBytes?: number;
}

/**
 * Builds a `PageProvider` that fetches each page from a `{pageNumber}` URL
 * template over the injected `HttpClient` (SPEC §6.4). Framework-free; usable
 * for OPDS-PSE feeds and for native page endpoints alike (via `indexOffset`).
 */
export function pageProviderFromTemplate(
  http: HttpClient,
  template: string,
  count: number,
  options: PageProviderOptions = {},
): PageProvider {
  const offset = options.indexOffset ?? 0;
  const headers = options.headers;
  const maxPageBytes = options.maxPageBytes ?? DEFAULT_MAX_PAGE_BYTES;
  const provider: PageProvider = {
    count,
    async fetchPage(index: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new RangeError(
          `PageProvider.fetchPage: index ${index} out of range [0, ${count})`,
        );
      }
      const url = fillPageTemplate(template, index + offset);
      const res = await http.fetch(url, headers ? { headers } : undefined);
      if (!res.ok) throw new PageFetchError(url, res.status);
      // Enforce the size cap before/while buffering — never `arrayBuffer()` an
      // unbounded body (SPEC §10.1).
      return readBodyCapped(res, url, maxPageBytes);
    },
  };
  if (options.lastRead !== undefined) {
    return { ...provider, lastRead: options.lastRead };
  }
  return provider;
}

/**
 * Builds a `PageProvider` from a common-model `stream-pages` acquisition
 * (SPEC §6.1/§6.4) — the OPDS-PSE path. The acquisition's `url` is the 0-based
 * `{pageNumber}` template and `pseCount` is the page count. Throws if the
 * acquisition is not a page-stream or lacks a known count.
 */
export function pageProviderFromAcquisition(
  http: HttpClient,
  acquisition: Acquisition,
  options: PageProviderOptions = {},
): PageProvider {
  if (acquisition.type !== "stream-pages") {
    throw new Error(
      `pageProviderFromAcquisition: expected a 'stream-pages' acquisition, got '${acquisition.type}'`,
    );
  }
  if (acquisition.pseCount === undefined) {
    throw new Error(
      "pageProviderFromAcquisition: acquisition has no pseCount (page count)",
    );
  }
  const merged: PageProviderOptions = { ...options };
  if (merged.lastRead === undefined && acquisition.pseLastRead !== undefined) {
    merged.lastRead = acquisition.pseLastRead;
  }
  return pageProviderFromTemplate(
    http,
    acquisition.url,
    acquisition.pseCount,
    merged,
  );
}
