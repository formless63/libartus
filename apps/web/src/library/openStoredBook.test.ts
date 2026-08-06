import type { Book, BookFile, Database } from "@endpaper/data";
import { describe, expect, it, vi } from "vitest";
import { MemoryFileStore } from "../storage/fileStore";

const getBook = vi.fn();
const listFilesByBook = vi.fn();
vi.mock("@endpaper/data", () => ({
  getBook: (...a: unknown[]) => getBook(...a),
  listFilesByBook: (...a: unknown[]) => listFilesByBook(...a),
}));

const { openStoredBook } = await import("./openStoredBook");

const db = {} as Database;

const book: Book = {
  id: "gutenberg:pg1342",
  sourceId: "gutenberg",
  externalId: "pg1342",
  title: "Pride & Prejudice",
  authors: ["Jane Austen"],
  series: null,
  seriesIndex: null,
  mime: "application/epub+zip",
  coverPath: null,
  addedAt: 1,
};
const fileRow: BookFile = {
  id: "gutenberg:pg1342:file",
  bookId: "gutenberg:pg1342",
  path: "books/gutenberg%3Apg1342.epub",
  bytes: 3,
  sha256: "aa",
  partialMd5: null,
  downloadedAt: 1,
};

describe("openStoredBook", () => {
  it("reconstructs a named File + MIME from stored bytes", async () => {
    getBook.mockResolvedValue(book);
    listFilesByBook.mockResolvedValue([fileRow]);
    const store = new MemoryFileStore();
    await store.write(fileRow.path, new Blob([new Uint8Array([1, 2, 3])]));

    const opened = await openStoredBook(db, store, book.id);
    expect(opened?.mime).toBe("application/epub+zip");
    expect(opened?.file.name).toBe("Pride _ Prejudice.epub");
    expect(opened?.file.type).toBe("application/epub+zip");
    expect(opened?.file.size).toBe(3);
  });

  it("returns undefined when the book row is missing", async () => {
    getBook.mockResolvedValue(undefined);
    listFilesByBook.mockResolvedValue([]);
    expect(
      await openStoredBook(db, new MemoryFileStore(), "nope"),
    ).toBeUndefined();
  });

  it("returns undefined when OPFS has no bytes for the file row", async () => {
    getBook.mockResolvedValue(book);
    listFilesByBook.mockResolvedValue([fileRow]);
    expect(
      await openStoredBook(db, new MemoryFileStore(), book.id),
    ).toBeUndefined();
  });
});
