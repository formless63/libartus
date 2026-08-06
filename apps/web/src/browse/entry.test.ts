import type { Entry } from "@endpaper/connectors";
import { describe, expect, it } from "vitest";
import {
  downloadableAcquisitions,
  entryToLibraryItem,
  primaryAcquisition,
} from "./entry";

const entry: Entry = {
  id: "e1",
  title: "A Book",
  authors: ["X"],
  coverUrl: "https://host/c.jpg",
  acquisitions: [
    { type: "stream-pages", mime: "image/jpeg", url: "pse" },
    { type: "download", mime: "application/epub+zip", url: "epub" },
    { type: "download", mime: "application/pdf", url: "pdf" },
  ],
};

describe("entryToLibraryItem", () => {
  it("maps to the LibraryItem subset with null-normalised optionals", () => {
    const item = entryToLibraryItem({
      ...entry,
      series: undefined,
      seriesIndex: undefined,
    });
    expect(item).toEqual({
      id: "e1",
      title: "A Book",
      authors: ["X"],
      series: null,
      seriesIndex: null,
      coverPath: "https://host/c.jpg",
    });
  });
});

describe("acquisition selection", () => {
  it("keeps only whole-file downloads", () => {
    expect(downloadableAcquisitions(entry).map((a) => a.url)).toEqual([
      "epub",
      "pdf",
    ]);
  });
  it("primary is the first download (PSE ignored)", () => {
    expect(primaryAcquisition(entry)?.url).toBe("epub");
  });
  it("primary is undefined when nothing is downloadable", () => {
    const pseOnly: Entry = {
      ...entry,
      acquisitions: [{ type: "stream-pages", mime: "image/jpeg", url: "pse" }],
    };
    expect(primaryAcquisition(pseOnly)).toBeUndefined();
  });
});
