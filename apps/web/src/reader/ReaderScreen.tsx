import type { Annotation, EngineHost, Locator } from "@libartus/engine";
import { createEngine } from "@libartus/engine";
import { applyThemeVars, resolveTheme, THEME_VARS } from "@libartus/ui";
import { useEffect, useReducer, useRef, useState } from "react";
import { usePrefersDark } from "../lib/usePrefersDark";
import { AnnotationsList } from "./AnnotationsList";
import { AppearanceControls } from "./AppearanceControls";
import { useAppearanceStore } from "./appearanceStore";
import { HighlightMenu } from "./HighlightMenu";
import { RelocationDisplay } from "./RelocationDisplay";
import {
  READER_INITIAL_STATE,
  readerReducer,
  type SessionAnnotation,
} from "./readerReducer";
import { SearchPanel } from "./SearchPanel";

export interface ReaderScreenProps {
  readonly file: File;
  readonly mime: string;
  readonly onClose: () => void;
}

/**
 * Milliseconds a serialized nav request stays "locked" before the next one
 * may fire (SPEC §5.4 follow-up, M1-9 finding): foliate-js silently drops
 * `next()`/`prev()` calls made during its own ~100ms post-turn lock, so this
 * is set safely above that so a queued request never lands inside it.
 */
const NAV_LOCK_MS = 150;

/**
 * Reader route (SPEC §5.1/§8). Mounts an `EngineHost` via `createEngine`,
 * handing it the container div through `CreateEngineOptions`. UI code here
 * only ever calls the `EngineHost` interface — never foliate-js or pdf.js
 * directly (SPEC §5.1).
 */
export function ReaderScreen({ file, mime, onClose }: ReaderScreenProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EngineHost | null>(null);
  const [state, dispatch] = useReducer(readerReducer, READER_INITIAL_STATE);
  const [showSearch, setShowSearch] = useState(false);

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
    // Highlight flow (SPEC §5.1 `selection` event, §8 selection menu): an
    // empty-text selection means "nothing selected" — treated as dismiss, in
    // case the engine ever emits one on deselect.
    const unsubSelection = engine.on("selection", (selection) => {
      dispatch({
        type: "selection-changed",
        selection: selection.text.trim() === "" ? null : selection,
      });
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
      unsubSelection();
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

  // Serialized nav (SPEC §5.4, M1-9 follow-up): `readerReducer` only changes
  // `nav`'s object identity on a real lock-cycle transition (see its
  // docblock), so keying this effect on `nav` itself — rather than the whole
  // `state` — is what keeps an unrelated `relocated` dispatch from
  // re-running it and clobbering the pending unlock timer.
  const nav = state.status === "ready" ? state.nav : null;
  useEffect(() => {
    if (!nav?.locked || nav.active === null) return;
    const engine = engineRef.current;
    if (nav.active === "next") engine?.next();
    else engine?.prev();

    const timer = window.setTimeout(() => {
      dispatch({ type: "nav-lock-cleared" });
    }, NAV_LOCK_MS);
    return () => window.clearTimeout(timer);
  }, [nav]);

  // Keyboard nav (SPEC §8 accessibility floor: "arrows/space page, `/`
  // search"), ignored while focus is in a form control so typing doesn't
  // turn pages.
  useEffect(() => {
    if (state.status !== "ready") return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      if (event.key === "ArrowRight" || event.key === " ") {
        event.preventDefault();
        dispatch({ type: "nav-requested", direction: "next" });
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        dispatch({ type: "nav-requested", direction: "prev" });
      } else if (event.key === "/") {
        event.preventDefault();
        setShowSearch(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.status]);

  function handleResultSelected(locator: Locator) {
    void engineRef.current?.goTo(locator);
  }

  function handlePickColor(color: string) {
    if (state.status !== "ready" || !state.selection) return;
    const engine = engineRef.current;
    if (!engine) return;
    const annotation: Annotation = {
      id: crypto.randomUUID(),
      cfi: state.selection.cfi,
      color,
    };
    engine.addAnnotation(annotation);
    const sessionAnnotation: SessionAnnotation = {
      ...annotation,
      text: state.selection.text,
    };
    dispatch({ type: "annotation-added", annotation: sessionAnnotation });
    dispatch({ type: "selection-changed", selection: null });
  }

  function handleRemoveAnnotation(id: string) {
    engineRef.current?.removeAnnotation(id);
    dispatch({ type: "annotation-removed", id });
  }

  const relocation = state.status === "ready" ? state.relocation : null;
  const selection = state.status === "ready" ? state.selection : null;
  const annotations = state.status === "ready" ? state.annotations : [];
  const engine = engineRef.current;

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

        {state.status === "ready" && (
          <>
            <button
              type="button"
              onClick={() =>
                dispatch({ type: "nav-requested", direction: "prev" })
              }
              aria-label="Previous page"
              className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() =>
                dispatch({ type: "nav-requested", direction: "next" })
              }
              aria-label="Next page"
              className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              ›
            </button>
            <button
              type="button"
              onClick={() => setShowSearch((v) => !v)}
              aria-expanded={showSearch}
              aria-controls="reader-search-panel"
              className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              Search
            </button>
          </>
        )}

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

      {showSearch && engine && (
        <SearchPanel
          engine={engine}
          onResultSelected={handleResultSelected}
          onClose={() => setShowSearch(false)}
        />
      )}

      <div ref={containerRef} className="min-h-0 flex-1 overflow-auto" />

      {selection && (
        <HighlightMenu
          selection={selection}
          onPick={handlePickColor}
          onDismiss={() =>
            dispatch({ type: "selection-changed", selection: null })
          }
        />
      )}

      <AnnotationsList
        annotations={annotations}
        onRemove={handleRemoveAnnotation}
      />

      <AppearanceControls />
    </div>
  );
}
