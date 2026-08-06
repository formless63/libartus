import { createEngine, type EngineHost } from "@endpaper/engine";
import { applyThemeVars, resolveTheme, THEME_VARS } from "@endpaper/ui";
import { useEffect, useReducer, useRef } from "react";
import { usePrefersDark } from "../lib/usePrefersDark";
import { AppearanceControls } from "./AppearanceControls";
import { useAppearanceStore } from "./appearanceStore";
import { RelocationDisplay } from "./RelocationDisplay";
import { READER_INITIAL_STATE, readerReducer } from "./readerReducer";

export interface ReaderScreenProps {
  readonly file: File;
  readonly mime: string;
  readonly onClose: () => void;
}

/**
 * Reader route (SPEC §5.1/§8, M1-6 minimal slice): mounts an `EngineHost` via
 * `createEngine`, handing it the container div through `CreateEngineOptions`.
 * UI code here only ever calls the `EngineHost` interface — never foliate-js
 * or pdf.js directly (SPEC §5.1).
 *
 * Render-layer caveat (see `packages/engine` notes on `FoliateHost.attach`
 * and `PdfHost`): the sandboxed content frame (SPEC §5.2) isn't wired up yet,
 * so the container may render nothing visible for some formats until M1-9/
 * the render layer lands. That gap lives in the engine, not here.
 */
export function ReaderScreen({ file, mime, onClose }: ReaderScreenProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EngineHost | null>(null);
  const [state, dispatch] = useReducer(readerReducer, READER_INITIAL_STATE);

  const theme = useAppearanceStore((s) => s.theme);
  const fontSize = useAppearanceStore((s) => s.fontSize);
  const flow = useAppearanceStore((s) => s.flow);
  const prefersDark = usePrefersDark();

  // Open the book once per (file, mime) pair.
  useEffect(() => {
    const container = containerRef.current;
    dispatch({ type: "open-requested", fileName: file.name });

    const engine = createEngine(mime, container ? { container } : {});
    engineRef.current = engine;

    const unsubRelocate = engine.on("relocate", (relocation) => {
      dispatch({ type: "relocated", relocation });
    });
    const unsubError = engine.on("error", (event) => {
      dispatch({ type: "open-failed", message: event.message });
    });

    let cancelled = false;
    engine
      .open(file)
      .then((handle) => {
        if (!cancelled) dispatch({ type: "opened", handle });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          dispatch({
            type: "open-failed",
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      });

    return () => {
      cancelled = true;
      unsubRelocate();
      unsubError();
      engineRef.current = null;
      void engine.close();
    };
  }, [file, mime]);

  // Flow toggle → EngineHost.setFlow.
  useEffect(() => {
    engineRef.current?.setFlow(flow);
  }, [flow]);

  // Appearance (theme/font size) → EngineHost.setAppearance, and the same
  // resolved theme onto the reader chrome via CSS variables.
  useEffect(() => {
    const resolved = resolveTheme(theme, prefersDark);
    engineRef.current?.setAppearance({
      fontSize,
      theme: THEME_VARS[resolved],
    });
    if (containerRef.current?.parentElement) {
      applyThemeVars(containerRef.current.parentElement, resolved);
    }
  }, [theme, fontSize, prefersDark]);

  const relocation = state.status === "ready" ? state.relocation : null;

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-4 border-b border-[var(--ep-border)] p-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          ← Library
        </button>
        <span className="flex-1 truncate font-medium">{file.name}</span>
        <RelocationDisplay relocation={relocation} />
      </header>

      {state.status === "opening" && (
        <p role="status" className="px-2 py-1 text-sm">
          Opening {state.fileName}…
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="px-2 py-1 text-sm text-red-600">
          Could not open book: {state.message}
        </p>
      )}

      <div ref={containerRef} className="min-h-0 flex-1 overflow-auto" />

      <AppearanceControls />
    </div>
  );
}
