/**
 * Typed client for OUR sync server (M5-4, SPEC §7.3).
 *
 * The sync server is a first-party service, not a book source, so this is NOT a
 * connectors concern (connectors speak only to third-party book servers). This
 * client talks to `apps/server`'s `/api/v1/positions|annotations/:bookKey`
 * surface, addressing every book by its content digest (`bookKey` = SHA-256 of
 * the file — the same key the server uses).
 *
 * ── SECURITY (§10.2, D1) ──────────────────────────────────────────────────
 * The ONLY credential this client can carry is the sync-server DEVICE BEARER
 * token (minted server-side, stored per M5-5). It authenticates the *device* to
 * the sync server. It is NOT a book-server credential — those live only
 * server-side behind the proxy and must never reach this client. The client is
 * constructed from exactly `{ baseUrl, token }`: it has no field, and no code
 * path, that could attach a book-server password/apiKey to a sync request.
 */

import type {
  Annotation,
  NewAnnotation,
  NewPosition,
  Position,
} from "@libartus/data";

/** Everything needed to reach the sync server. `token` is the device bearer. */
export interface SyncClientConfig {
  /** Sync-server base URL, no trailing slash (e.g. `https://sync.example`). */
  readonly baseUrl: string;
  /** Sync-server device bearer token (§7.3). NEVER a book-server credential. */
  readonly token: string;
  /** Injectable fetch (tests). Default: the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

/** A position pushed to the server: the row minus its server-derived bookKey. */
export type PushPosition = Omit<NewPosition, "bookId"> & {
  /** Optional KOReader partial-MD5 alias so the kosync surface finds the book. */
  readonly partialMd5?: string;
};

/** An annotation pushed to the server: the row minus its server-derived bookKey. */
export type PushAnnotation = Omit<NewAnnotation, "bookId">;

/** Shape returned by `GET /positions/:bookKey`. */
interface PositionsResponse {
  readonly bookKey: string;
  readonly latest: Position | null;
  readonly positions: Position[];
}

/** Shape returned by `GET /annotations/:bookKey`. */
interface AnnotationsResponse {
  readonly bookKey: string;
  readonly annotations: Annotation[];
}

/** A minimal typed client over the sync server's positions/annotations API. */
export interface SyncClient {
  pullPositions(bookKey: string): Promise<Position[]>;
  pushPosition(bookKey: string, position: PushPosition): Promise<void>;
  pullAnnotations(bookKey: string): Promise<Annotation[]>;
  pushAnnotations(
    bookKey: string,
    annotations: readonly PushAnnotation[],
  ): Promise<void>;
}

class SyncRequestError extends Error {
  constructor(
    readonly status: number,
    method: string,
    path: string,
  ) {
    super(`sync ${method} ${path} failed: HTTP ${status}`);
    this.name = "SyncRequestError";
  }
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Build a {@link SyncClient}. Every request carries `Authorization: Bearer
 * <device token>` and nothing else secret-bearing — the config exposes no book
 * credential to leak. `bookKey` is URL-encoded into the path so a digest never
 * breaks routing.
 */
export function createSyncClient(config: SyncClientConfig): SyncClient {
  const base = trimTrailingSlash(config.baseUrl);
  const doFetch = config.fetchImpl ?? ((u, i) => fetch(u, i));

  async function request(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    // Headers are built here and nowhere else, so the ONLY Authorization ever
    // sent is the sync-server device bearer (§10.2). No caller can inject a
    // book-server credential.
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.token}`,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new SyncRequestError(res.status, method, path);
    return res;
  }

  return {
    async pullPositions(bookKey) {
      const res = await request(
        "GET",
        `/api/v1/positions/${encodeURIComponent(bookKey)}`,
      );
      const data = (await res.json()) as PositionsResponse;
      return data.positions ?? [];
    },

    async pushPosition(bookKey, position) {
      await request(
        "PUT",
        `/api/v1/positions/${encodeURIComponent(bookKey)}`,
        position,
      );
    },

    async pullAnnotations(bookKey) {
      const res = await request(
        "GET",
        `/api/v1/annotations/${encodeURIComponent(bookKey)}`,
      );
      const data = (await res.json()) as AnnotationsResponse;
      return data.annotations ?? [];
    },

    async pushAnnotations(bookKey, annotations) {
      if (annotations.length === 0) return;
      await request(
        "PUT",
        `/api/v1/annotations/${encodeURIComponent(bookKey)}`,
        annotations,
      );
    },
  };
}
