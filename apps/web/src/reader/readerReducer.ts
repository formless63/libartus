/**
 * Reader session state (SPEC §5.4): a plain discriminated-union reducer,
 * deliberately not a state-machine library — loading → ready → error, nav
 * requests serialized by dispatch order. Revisit only if this grows past
 * ~8 states (it hasn't).
 */

import type { BookHandle, Relocation } from "@endpaper/engine";

export type ReaderState =
  | { readonly status: "idle" }
  | { readonly status: "opening"; readonly fileName: string }
  | {
      readonly status: "ready";
      readonly handle: BookHandle;
      readonly relocation: Relocation | null;
    }
  | { readonly status: "error"; readonly message: string };

export type ReaderAction =
  | { readonly type: "open-requested"; readonly fileName: string }
  | { readonly type: "opened"; readonly handle: BookHandle }
  | { readonly type: "open-failed"; readonly message: string }
  | { readonly type: "relocated"; readonly relocation: Relocation }
  | { readonly type: "closed" };

export const READER_INITIAL_STATE: ReaderState = { status: "idle" };

export function readerReducer(
  state: ReaderState,
  action: ReaderAction,
): ReaderState {
  switch (action.type) {
    case "open-requested":
      return { status: "opening", fileName: action.fileName };
    case "opened":
      return { status: "ready", handle: action.handle, relocation: null };
    case "open-failed":
      return { status: "error", message: action.message };
    case "relocated":
      return state.status === "ready"
        ? { ...state, relocation: action.relocation }
        : state;
    case "closed":
      return READER_INITIAL_STATE;
    default:
      return state;
  }
}
