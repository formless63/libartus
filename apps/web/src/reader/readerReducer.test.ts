import type {
  Annotation,
  BookHandle,
  Relocation,
  SelectionInfo,
} from "@libartus/engine";
import { describe, expect, it } from "vitest";
import {
  NAV_IDLE,
  READER_INITIAL_STATE,
  type ReaderState,
  readerReducer,
  type SessionAnnotation,
} from "./readerReducer";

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

const selection: SelectionInfo = {
  text: "hello",
  cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
  rect: { x: 10, y: 20, width: 30, height: 12 },
};

/** The `ready` state `opened` produces, before any of this task's extras. */
function readyState(
  overrides: Partial<ReaderState & { status: "ready" }> = {},
) {
  return {
    status: "ready" as const,
    handle,
    relocation: null,
    nav: NAV_IDLE,
    selection: null,
    annotations: [] as readonly SessionAnnotation[],
    ...overrides,
  };
}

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
    expect(state).toEqual(readyState());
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
    expect(relocated).toEqual(readyState({ relocation }));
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

  describe("nav serialization (SPEC §5.4, M1-9 follow-up)", () => {
    it("locks on the first request and records its direction", () => {
      const ready = readerReducer(READER_INITIAL_STATE, {
        type: "opened",
        handle,
      });
      const locked = readerReducer(ready, {
        type: "nav-requested",
        direction: "next",
      });
      expect(locked).toEqual(
        readyState({
          nav: { locked: true, active: "next", queued: null, seq: 1 },
        }),
      );
    });

    it("coalesces a request made while locked into a single queued slot", () => {
      const ready = readerReducer(READER_INITIAL_STATE, {
        type: "opened",
        handle,
      });
      let state = readerReducer(ready, {
        type: "nav-requested",
        direction: "next",
      });
      // Rapid repeats while locked overwrite the queued slot, not append.
      state = readerReducer(state, {
        type: "nav-requested",
        direction: "next",
      });
      state = readerReducer(state, {
        type: "nav-requested",
        direction: "prev",
      });

      expect(state).toEqual(
        readyState({
          nav: { locked: true, active: "next", queued: "prev", seq: 1 },
        }),
      );
    });

    it("promotes a queued request to active when the lock clears", () => {
      const ready = readerReducer(READER_INITIAL_STATE, {
        type: "opened",
        handle,
      });
      let state = readerReducer(ready, {
        type: "nav-requested",
        direction: "next",
      });
      state = readerReducer(state, {
        type: "nav-requested",
        direction: "prev",
      });

      state = readerReducer(state, { type: "nav-lock-cleared" });
      expect(state).toEqual(
        readyState({
          nav: { locked: true, active: "prev", queued: null, seq: 2 },
        }),
      );
    });

    it("unlocks fully when nothing is queued", () => {
      const ready = readerReducer(READER_INITIAL_STATE, {
        type: "opened",
        handle,
      });
      let state = readerReducer(ready, {
        type: "nav-requested",
        direction: "next",
      });
      state = readerReducer(state, { type: "nav-lock-cleared" });
      // `seq` only ever increases (it exists purely so a consuming effect can
      // tell lock cycles apart) — clearing an unqueued lock does not reset it.
      expect(state).toEqual(
        readyState({
          nav: { locked: false, active: null, queued: null, seq: 1 },
        }),
      );
    });

    it("is a no-op outside the ready state", () => {
      expect(
        readerReducer(READER_INITIAL_STATE, {
          type: "nav-requested",
          direction: "next",
        }),
      ).toBe(READER_INITIAL_STATE);
      expect(
        readerReducer(READER_INITIAL_STATE, { type: "nav-lock-cleared" }),
      ).toBe(READER_INITIAL_STATE);
    });
  });

  describe("highlight flow (SPEC §5.1 selection event, §8)", () => {
    it("tracks the current selection", () => {
      const ready = readerReducer(READER_INITIAL_STATE, {
        type: "opened",
        handle,
      });
      const withSelection = readerReducer(ready, {
        type: "selection-changed",
        selection,
      });
      expect(withSelection).toEqual(readyState({ selection }));

      const cleared = readerReducer(withSelection, {
        type: "selection-changed",
        selection: null,
      });
      expect(cleared).toEqual(readyState({ selection: null }));
    });

    it("accumulates and removes session-only annotations", () => {
      const ready = readerReducer(READER_INITIAL_STATE, {
        type: "opened",
        handle,
      });
      const annotation: Annotation & { text: string } = {
        id: "a1",
        cfi: selection.cfi,
        color: "#ffd54f",
        text: selection.text,
      };
      const added = readerReducer(ready, {
        type: "annotation-added",
        annotation,
      });
      expect(added).toEqual(readyState({ annotations: [annotation] }));

      const removed = readerReducer(added, {
        type: "annotation-removed",
        id: "a1",
      });
      expect(removed).toEqual(readyState({ annotations: [] }));
    });
  });
});
