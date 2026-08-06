/**
 * Reader session state (SPEC §5.4): a plain discriminated-union reducer,
 * deliberately not a state-machine library — loading → ready → error, nav
 * requests serialized by dispatch order. Revisit only if this grows past
 * ~8 states (it hasn't).
 *
 * M1-7 adds two pieces of `ready`-only session state, both explicitly
 * session-only (SPEC §13 M1-7 note; DB persistence is a later milestone):
 *  - `nav`: serializes `next()`/`prev()` requests (M1-9 follow-up below).
 *  - `selection`/`annotations`: the highlight flow (current selection menu
 *    target, and the running list of highlights added this session).
 *
 * Nav serialization (M1-9 follow-up): foliate-js silently drops `next()`/
 * `prev()` calls made during its ~100ms post-turn lock, and §5.4 makes
 * serializing nav requests the reducer's job. This reducer implements a
 * **single-slot coalescing lockout**, not a growing queue: at most one nav
 * request is ever "in flight" (`nav.active`) and at most one more is held
 * pending (`nav.queued`) while locked. A further request while already
 * locked *overwrites* `queued` rather than appending — repeated key-repeat
 * next() presses collapse to "turn one more page once unlocked", not a
 * backlog of replayed turns. `nav.seq` increments every time a new request
 * actually becomes active, purely so a consuming effect (in `ReaderScreen`)
 * can tell "this is a new lock cycle, go call the engine" apart from
 * "nothing changed, don't call it again" without reaching for a state
 * machine — the effect keys off `nav` object identity, which this reducer
 * only changes on a real transition.
 */

import type {
  Annotation,
  BookHandle,
  Relocation,
  SelectionInfo,
} from "@libartus/engine";

/** Direction of a serialized nav request. */
export type NavDirection = "next" | "prev";

/** Nav-request serialization state — see module docblock. */
export interface NavState {
  readonly locked: boolean;
  readonly active: NavDirection | null;
  readonly queued: NavDirection | null;
  readonly seq: number;
}

export const NAV_IDLE: NavState = {
  locked: false,
  active: null,
  queued: null,
  seq: 0,
};

/**
 * A highlight as tracked for the session (SPEC §8 highlight flow). Wraps the
 * engine's `Annotation` with the selected text at creation time, purely for
 * display in the minimal annotations list — `text` never reaches
 * `EngineHost.addAnnotation`, which only ever sees the plain `Annotation`.
 */
export interface SessionAnnotation extends Annotation {
  readonly text: string;
}

export type ReaderState =
  | { readonly status: "idle" }
  | { readonly status: "opening"; readonly fileName: string }
  | {
      readonly status: "ready";
      readonly handle: BookHandle;
      readonly relocation: Relocation | null;
      readonly nav: NavState;
      readonly selection: SelectionInfo | null;
      readonly annotations: readonly SessionAnnotation[];
    }
  | { readonly status: "error"; readonly message: string };

export type ReaderAction =
  | { readonly type: "open-requested"; readonly fileName: string }
  | { readonly type: "opened"; readonly handle: BookHandle }
  | { readonly type: "open-failed"; readonly message: string }
  | { readonly type: "relocated"; readonly relocation: Relocation }
  | { readonly type: "closed" }
  | { readonly type: "nav-requested"; readonly direction: NavDirection }
  | { readonly type: "nav-lock-cleared" }
  | {
      readonly type: "selection-changed";
      readonly selection: SelectionInfo | null;
    }
  | {
      readonly type: "annotation-added";
      readonly annotation: SessionAnnotation;
    }
  | { readonly type: "annotation-removed"; readonly id: string };

export const READER_INITIAL_STATE: ReaderState = { status: "idle" };

export function readerReducer(
  state: ReaderState,
  action: ReaderAction,
): ReaderState {
  switch (action.type) {
    case "open-requested":
      return { status: "opening", fileName: action.fileName };
    case "opened":
      return {
        status: "ready",
        handle: action.handle,
        relocation: null,
        nav: NAV_IDLE,
        selection: null,
        annotations: [],
      };
    case "open-failed":
      return { status: "error", message: action.message };
    case "relocated":
      return state.status === "ready"
        ? { ...state, relocation: action.relocation }
        : state;
    case "closed":
      return READER_INITIAL_STATE;
    case "nav-requested": {
      if (state.status !== "ready") return state;
      const { nav } = state;
      if (!nav.locked) {
        return {
          ...state,
          nav: {
            locked: true,
            active: action.direction,
            queued: null,
            seq: nav.seq + 1,
          },
        };
      }
      if (nav.queued === action.direction) return state;
      return { ...state, nav: { ...nav, queued: action.direction } };
    }
    case "nav-lock-cleared": {
      if (state.status !== "ready") return state;
      const { nav } = state;
      if (!nav.locked) return state;
      if (nav.queued !== null) {
        return {
          ...state,
          nav: {
            locked: true,
            active: nav.queued,
            queued: null,
            seq: nav.seq + 1,
          },
        };
      }
      return { ...state, nav: { ...nav, locked: false, active: null } };
    }
    case "selection-changed":
      return state.status === "ready"
        ? { ...state, selection: action.selection }
        : state;
    case "annotation-added":
      return state.status === "ready"
        ? {
            ...state,
            annotations: [...state.annotations, action.annotation],
          }
        : state;
    case "annotation-removed":
      return state.status === "ready"
        ? {
            ...state,
            annotations: state.annotations.filter((a) => a.id !== action.id),
          }
        : state;
    default:
      return state;
  }
}
