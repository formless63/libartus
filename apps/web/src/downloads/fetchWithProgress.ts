/**
 * Foreground download with progress (M2-11, SPEC §8).
 *
 * Streams a response body through the `HttpClient`, reporting bytes-done (and
 * total, when `Content-Length` is present) as chunks arrive — the progress
 * signal the `download_queue` row and the storage UI render. Background
 * downloads that survive an app kill are M5 (native `URLSession`/`WorkManager`);
 * foreground streaming is the accepted M2 path (SPEC §9).
 *
 * The `HttpClient` is the connectors' web adapter, so this stays behind the §2
 * boundary — no raw book-server fetch escapes `@endpaper/connectors`' shape.
 */

import type { HttpClient } from "@endpaper/connectors";

/** Progress tick: bytes received so far, and the total when known. */
export interface DownloadProgress {
  readonly done: number;
  readonly total?: number;
}

export type ProgressFn = (progress: DownloadProgress) => void;

/**
 * Parse a `Content-Length` header into a positive integer, or `undefined` when
 * absent/unparseable (chunked responses omit it) — pure, so the "total unknown"
 * branch is directly testable.
 */
export function parseContentLength(
  header: string | null | undefined,
): number | undefined {
  if (!header) return undefined;
  const n = Number(header);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Fetch `url` and return its bytes as a `Blob`, invoking `onProgress` as the
 * body streams in. Throws on a non-2xx response. Falls back to a single
 * whole-body read when the response exposes no readable stream.
 */
export async function fetchWithProgress(
  http: HttpClient,
  url: string,
  onProgress?: ProgressFn,
): Promise<Blob> {
  const response = await http.fetch(url);
  if (!response.ok) {
    throw new Error(`Download failed (${response.status}) for ${url}`);
  }
  const total = parseContentLength(response.headers.get("content-length"));

  const body = response.body;
  if (!body) {
    const blob = await response.blob();
    onProgress?.({ done: blob.size, total: total ?? blob.size });
    return blob;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let done = 0;
  for (;;) {
    const { done: finished, value } = await reader.read();
    if (finished) break;
    if (value) {
      chunks.push(value);
      done += value.byteLength;
      onProgress?.({ done, total });
    }
  }
  // Copy each chunk into a fresh ArrayBuffer so BlobPart typing is satisfied
  // regardless of the reader's Uint8Array<ArrayBufferLike> variance.
  return new Blob(chunks.map((c) => c.slice()));
}
