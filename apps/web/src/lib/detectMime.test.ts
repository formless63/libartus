import { isFoliateMime, PDF_MIME } from "@libartus/engine";
import { describe, expect, it } from "vitest";
import { detectMimeFromFilename, EXTENSION_MIME } from "./detectMime";

describe("detectMimeFromFilename", () => {
  it("resolves every accepted extension", () => {
    expect(detectMimeFromFilename("book.epub")).toBe("application/epub+zip");
    expect(detectMimeFromFilename("comic.cbz")).toBe(
      "application/vnd.comicbook+zip",
    );
    expect(detectMimeFromFilename("book.mobi")).toBe(
      "application/x-mobipocket-ebook",
    );
    expect(detectMimeFromFilename("book.azw3")).toBe(
      "application/vnd.amazon.mobi8-ebook",
    );
    expect(detectMimeFromFilename("book.fb2")).toBe(
      "application/x-fictionbook+xml",
    );
    expect(detectMimeFromFilename("book.pdf")).toBe(PDF_MIME);
  });

  it("is case-insensitive and rejects unknown/missing extensions", () => {
    expect(detectMimeFromFilename("BOOK.EPUB")).toBe("application/epub+zip");
    expect(detectMimeFromFilename("book.txt")).toBeNull();
    expect(detectMimeFromFilename("book")).toBeNull();
  });

  it("every non-PDF mime is claimed by the engine's FoliateHost", () => {
    for (const [ext, mime] of Object.entries(EXTENSION_MIME)) {
      if (mime === PDF_MIME) continue;
      expect(isFoliateMime(mime), `${ext} -> ${mime}`).toBe(true);
    }
  });
});
