import type { Acquisition, Entry, HttpClient } from "@libartus/connectors";
import type { Database } from "@libartus/data";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFileStore } from "../storage/fileStore";

// Mock the data repositories so this tests the orchestration (OPFS write, row
// shapes, queue lifecycle), not drizzle SQL — the DB is covered in @libartus/data.
const enqueueDownload = vi.fn();
const updateDownload = vi.fn();
const upsertBook = vi.fn();
const upsertFile = vi.fn();
vi.mock("@libartus/data", () => ({
  enqueueDownload: (...a: unknown[]) => enqueueDownload(...a),
  updateDownload: (...a: unknown[]) => updateDownload(...a),
  upsertBook: (...a: unknown[]) => upsertBook(...a),
  upsertFile: (...a: unknown[]) => upsertFile(...a),
}));

const { downloadBook, bookIdFor } = await import("./downloadBook");

const db = {} as Database;
const http = {} as HttpClient;

const entry: Entry = {
  id: "pg1342",
  title: "Pride and Prejudice",
  authors: ["Jane Austen"],
  series: "Bennet",
  seriesIndex: 1,
  coverUrl: "https://www.gutenberg.org/cover/1342.jpg",
  acquisitions: [],
};
const acquisition: Acquisition = {
  type: "download",
  mime: "application/epub+zip",
  url: "https://www.gutenberg.org/ebooks/1342.epub",
};

beforeEach(() => {
  enqueueDownload.mockClear();
  updateDownload.mockClear();
  upsertBook.mockClear();
  upsertFile.mockClear();
});

describe("downloadBook", () => {
  it("streams bytes to the store and persists book + file rows", async () => {
    const store = new MemoryFileStore();
    const bytes = new Blob([new Uint8Array([1, 2, 3, 4])]);
    const progress: number[] = [];

    const result = await downloadBook(
      { source: { id: "gutenberg" }, entry, acquisition },
      {
        db,
        http,
        store,
        download: async (_h, _u, onProgress) => {
          onProgress?.({ done: 4, total: 4 });
          return bytes;
        },
        sha256: async () => "deadbeef",
        now: () => 5000,
        uuid: () => "dl-1",
        onProgress: (p) => progress.push(p.done),
      },
    );

    const bookId = bookIdFor("gutenberg", "pg1342");
    expect(result.bookId).toBe(bookId);
    expect(result.sha256).toBe("deadbeef");
    expect(progress).toEqual([4]);

    // Bytes landed in the store under the returned path.
    expect(await store.size(result.path)).toBe(4);
    expect(result.path).toContain("books/");

    // Book row carries the entry metadata + acquisition MIME.
    expect(upsertBook).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        id: bookId,
        sourceId: "gutenberg",
        externalId: "pg1342",
        title: "Pride and Prejudice",
        mime: "application/epub+zip",
        series: "Bennet",
        seriesIndex: 1,
      }),
    );
    // File row records path + digest + size.
    expect(upsertFile).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        bookId,
        path: result.path,
        bytes: 4,
        sha256: "deadbeef",
      }),
    );
  });

  it("drives the download_queue row: downloading → done", async () => {
    const store = new MemoryFileStore();
    await downloadBook(
      { source: { id: "s" }, entry, acquisition },
      {
        db,
        http,
        store,
        download: async () => new Blob([new Uint8Array([0])]),
        sha256: async () => "aa",
        uuid: () => "dl-2",
        now: () => 1,
      },
    );
    expect(enqueueDownload).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ id: "dl-2", state: "downloading" }),
    );
    expect(updateDownload).toHaveBeenCalledWith(
      db,
      "dl-2",
      expect.objectContaining({ state: "done" }),
    );
  });

  it("marks the queue row errored and rethrows on a failed fetch", async () => {
    const store = new MemoryFileStore();
    await expect(
      downloadBook(
        { source: { id: "s" }, entry, acquisition },
        {
          db,
          http,
          store,
          download: async () => {
            throw new Error("boom");
          },
          uuid: () => "dl-3",
          now: () => 1,
        },
      ),
    ).rejects.toThrow("boom");
    expect(updateDownload).toHaveBeenCalledWith(
      db,
      "dl-3",
      expect.objectContaining({ state: "error", error: "boom" }),
    );
    expect(upsertBook).not.toHaveBeenCalled();
  });

  it("refuses a stream-pages acquisition (M4, not M2)", async () => {
    const store = new MemoryFileStore();
    await expect(
      downloadBook(
        {
          source: { id: "s" },
          entry,
          acquisition: { type: "stream-pages", mime: "image/jpeg", url: "u" },
        },
        { db, http, store },
      ),
    ).rejects.toThrow(/stream-pages/);
  });
});
