import type { Book, BookFile, Database } from "@libartus/data";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFileStore } from "./fileStore";

const listBooks = vi.fn();
const listFilesByBook = vi.fn();
const deleteBook = vi.fn();
vi.mock("@libartus/data", () => ({
  listBooks: (...a: unknown[]) => listBooks(...a),
  listFilesByBook: (...a: unknown[]) => listFilesByBook(...a),
  deleteBook: (...a: unknown[]) => deleteBook(...a),
}));

const { listStoredFiles, deleteStoredBook, formatBytes } = await import(
  "./storedFiles"
);

const db = {} as Database;

function book(id: string, title: string): Book {
  return {
    id,
    sourceId: "s",
    externalId: id,
    title,
    authors: [],
    series: null,
    seriesIndex: null,
    mime: "application/epub+zip",
    coverPath: null,
    addedAt: 1,
  };
}
function file(
  id: string,
  bookId: string,
  path: string,
  bytes: number,
): BookFile {
  return {
    id,
    bookId,
    path,
    bytes,
    sha256: id,
    partialMd5: null,
    downloadedAt: 2,
  };
}

beforeEach(() => {
  listBooks.mockReset();
  listFilesByBook.mockReset();
  deleteBook.mockClear();
});

describe("listStoredFiles", () => {
  it("joins books with their files", async () => {
    listBooks.mockResolvedValue([book("b1", "One"), book("b2", "Two")]);
    listFilesByBook.mockImplementation(async (_db: unknown, id: string) =>
      id === "b1" ? [file("f1", "b1", "books/b1.epub", 10)] : [],
    );
    const rows = await listStoredFiles(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bookId: "b1", title: "One", bytes: 10 });
  });
});

describe("deleteStoredBook", () => {
  it("removes the OPFS blob(s) then the book row", async () => {
    listFilesByBook.mockResolvedValue([file("f1", "b1", "books/b1.epub", 10)]);
    const store = new MemoryFileStore();
    await store.write("books/b1.epub", new Blob([new Uint8Array([1])]));

    await deleteStoredBook(db, store, "b1");

    expect(await store.read("books/b1.epub")).toBeUndefined();
    expect(deleteBook).toHaveBeenCalledWith(db, "b1");
  });
});

describe("formatBytes", () => {
  it("scales units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(20 * 1024 * 1024)).toBe("20 MB");
  });
});
