import type { HttpClient } from "@endpaper/connectors";
import { describe, expect, it, vi } from "vitest";
import { fetchWithProgress, parseContentLength } from "./fetchWithProgress";

/** A client that streams `chunks` as the response body, with optional headers. */
function streamingClient(
  chunks: Uint8Array[],
  init?: { status?: number; headers?: Record<string, string> },
): HttpClient {
  return {
    fetch: vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      });
      return new Response(body, {
        status: init?.status ?? 200,
        headers: init?.headers,
      });
    }),
  };
}

describe("parseContentLength", () => {
  it("returns the number for a valid header", () => {
    expect(parseContentLength("2048")).toBe(2048);
  });
  it("returns undefined for missing/zero/garbage", () => {
    expect(parseContentLength(null)).toBeUndefined();
    expect(parseContentLength(undefined)).toBeUndefined();
    expect(parseContentLength("0")).toBeUndefined();
    expect(parseContentLength("abc")).toBeUndefined();
  });
});

describe("fetchWithProgress", () => {
  it("accumulates chunks and reports progress with a known total", async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])];
    const client = streamingClient(chunks, {
      headers: { "content-length": "5" },
    });
    const progress: number[] = [];

    const blob = await fetchWithProgress(client, "https://x/book.epub", (p) => {
      expect(p.total).toBe(5);
      progress.push(p.done);
    });

    expect(blob.size).toBe(5);
    expect(progress).toEqual([3, 5]);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3, 4, 5]),
    );
  });

  it("streams with an unknown total when Content-Length is absent", async () => {
    const client = streamingClient([new Uint8Array([9, 9])]);
    const seen: Array<number | undefined> = [];
    const blob = await fetchWithProgress(client, "https://x/y", (p) =>
      seen.push(p.total),
    );
    expect(blob.size).toBe(2);
    expect(seen).toEqual([undefined]);
  });

  it("throws on a non-2xx response", async () => {
    const client = streamingClient([], { status: 404 });
    await expect(
      fetchWithProgress(client, "https://x/missing"),
    ).rejects.toThrow(/404/);
  });
});
