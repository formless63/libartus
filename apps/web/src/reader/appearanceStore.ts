/**
 * App-level reader appearance state (SPEC §3: Zustand for app/global state).
 * Deliberately separate from `readerReducer`, which owns the session's
 * loading/ready/error lifecycle (SPEC §5.4) — this is user preference, not
 * session state, and outlives any single book being open.
 */

import type { Flow } from "@endpaper/engine";
import type { ReaderTheme } from "@endpaper/ui";
import { create } from "zustand";

export interface AppearanceState {
  readonly theme: ReaderTheme;
  readonly fontSize: number;
  readonly flow: Flow;
  setTheme(theme: ReaderTheme): void;
  setFontSize(fontSize: number): void;
  setFlow(flow: Flow): void;
}

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 32;
const DEFAULT_FONT_SIZE = 18;

function clampFontSize(size: number): number {
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));
}

export const useAppearanceStore = create<AppearanceState>((set) => ({
  theme: "system",
  fontSize: DEFAULT_FONT_SIZE,
  flow: "paginated",
  setTheme: (theme) => set({ theme }),
  setFontSize: (fontSize) => set({ fontSize: clampFontSize(fontSize) }),
  setFlow: (flow) => set({ flow }),
}));
