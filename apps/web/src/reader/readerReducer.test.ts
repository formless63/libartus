import type { BookHandle, Relocation } from "@endpaper/engine";
import { describe, expect, it } from "vitest";
import { READER_INITIAL_STATE, readerReducer } from "./readerReducer";

const handle: BookHandle = {
  identifier: "id",
  title: "Title",
  author: "Author",
  language: "en",
  sectionCount: 2,
  fixedLayout: false,
  toc: [],
};

const relocation: Relocation = {
  fraction: 0.5,
  section: { current: 0, total: 2 },
};

describe("readerReducer", () => {
  it("starts idle", () => {
    expect(READER_INITIAL_STATE).toEqual({ status: "idle" });
  });

  it("goes idle -> opening -> ready", () => {
    let state = readerReducer(READER_INITIAL_STATE, {
      type: "open-requested",
      fileName: "book.epub",
    });
    expect(state).toEqual({ status: "opening", fileName: "book.epub" });

    state = readerReducer(state, { type: "opened", handle });
    expect(state).toEqual({ status: "ready", handle, relocation: null });
  });

  it("goes opening -> error on failure", () => {
    const opening = readerReducer(READER_INITIAL_STATE, {
      type: "open-requested",
      fileName: "book.epub",
    });
    const errored = readerReducer(opening, {
      type: "open-failed",
      message: "boom",
    });
    expect(errored).toEqual({ status: "error", message: "boom" });
  });

  it("applies relocation only when ready", () => {
    const opening = readerReducer(READER_INITIAL_STATE, {
      type: "open-requested",
      fileName: "book.epub",
    });
    // relocate before ready is a no-op
    expect(readerReducer(opening, { type: "relocated", relocation })).toBe(
      opening,
    );

    const ready = readerReducer(opening, { type: "opened", handle });
    const relocated = readerReducer(ready, {
      type: "relocated",
      relocation,
    });
    expect(relocated).toEqual({ status: "ready", handle, relocation });
  });

  it("closed resets to idle", () => {
    const ready = readerReducer(READER_INITIAL_STATE, {
      type: "opened",
      handle,
    });
    expect(readerReducer(ready, { type: "closed" })).toEqual(
      READER_INITIAL_STATE,
    );
  });
});
