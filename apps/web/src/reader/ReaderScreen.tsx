import type {
  Annotation,
  BookSource,
  EngineHost,
  Locator,
  PanelHost,
  PanelRelocation,
} from "@libartus/engine";
import { createEngine, isPanelHost } from "@libartus/engine";
import { applyThemeVars, resolveTheme, THEME_VARS } from "@libartus/ui";
import { useEffect, useReducer, useRef, useState } from "react";
import { usePrefersDark } from "../lib/usePrefersDark";
import { usePrefersReducedMotion } from "../lib/usePrefersReducedMotion";
import { AnnotationsList } from "./AnnotationsList";
import { AppearanceControls } from "./AppearanceControls";
import { useAppearanceStore } from "./appearanceStore";
import { HighlightMenu } from "./HighlightMenu";
import { PanelModeControls } from "./PanelModeControls";
import { PanelZones } from "./PanelZones";
import {
  PANEL_TRANSFORM_ORIGIN,
  panelTransform,
  panelTransformCss,
  panelTransition,
} from "./panelTransform";
import { RelocationDisplay } from "./RelocationDisplay";
import {
  READER_INITIAL_STATE,
  readerReducer,
  type SessionAnnotation,
} from "./readerReducer";
import { SearchPanel } from "./SearchPanel";

export interface ReaderScreenProps {
  /**
   * What to open: a downloaded {@link File} or a streamed comic
   * {@link BookSource} (a connectors `PageProvider`, SPEC §6.4). The engine host
   * routes a page provider to its streamed-page path and a file to the whole-
   * file path; this screen is identical for both.
   */
  readonly book: BookSource;
  readonly mime: string;
  /** Display title for the reader chrome (file name, or a streamed comic's title). */
  readonly title: string;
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
export function ReaderScreen({
  book,
  mime,
  title,
  onClose,
}: ReaderScreenProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EngineHost | null>(null);
  // Comic-only PanelHost view of the engine (SPEC §8), null for EPUB/PDF.
  const panelHostRef = useRef<PanelHost | null>(null);
  const [state, dispatch] = useReducer(readerReducer, READER_INITIAL_STATE);
  const [showSearch, setShowSearch] = useState(false);

  // Panel-mode UI state (M4-4b). The engine (PanelHost) is the source of truth;
  // these mirror it so the chrome and the CSS transform can react.
  const [panelsAvailable, setPanelsAvailable] = useState(false);
  const [panelMode, setPanelMode] = useState(false);
  const [panel, setPanel] = useState<PanelRelocation | null>(null);

  const theme = useAppearanceStore((s) => s.theme);
  const fontSize = useAppearanceStore((s) => s.fontSize);
  const flow = useAppearanceStore((s) => s.flow);
  const prefersDark = usePrefersDark();
  const prefersReducedMotion = usePrefersReducedMotion();

  // Open the book once per (book, mime) pair.
  useEffect(() => {
    const container = containerRef.current;
    dispatch({ type: "open-requested", fileName: title });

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

    // Panel mode is comic-only and additive (SPEC §8): narrow to the PanelHost
    // and subscribe to its `panel` event, which publishes the current panel's
    // engine-computed rect for the CSS transform below.
    const panelHost = isPanelHost(engine) ? engine : null;
    panelHostRef.current = panelHost;
    const unsubPanel = panelHost?.on("panel", (relocation) => {
      if (!cancelled) setPanel(relocation);
    });

    engine
      .open(book)
      .then((handle) => {
        if (cancelled) return;
        dispatch({ type: "opened", handle });
        setPanelsAvailable(panelHost?.panelsAvailable ?? false);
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
      unsubPanel?.();
      panelHostRef.current = null;
      setPanelsAvailable(false);
      setPanelMode(false);
      setPanel(null);
      engineRef.current = null;
      void engine.close();
    };
  }, [book, mime, title]);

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

  // Panel-mode CSS transform (SPEC §8; M4-4b): apply a scale+translate to the
  // page container so the engine-emitted panel rect fills the viewport. All
  // geometry comes from the engine; this only derives the transform. When panel
  // mode is off (or no panel yet) the container is reset to its normal scroll
  // view. `prefers-reduced-motion` disables the between-panel animation
  // (jump-cut), respected globally per SPEC §8.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    function apply() {
      if (!el) return;
      if (!panelMode || !panel) {
        el.style.transform = "";
        el.style.transformOrigin = "";
        el.style.transition = "";
        el.style.overflow = "";
        return;
      }
      const t = panelTransform(panel.rect, {
        width: el.clientWidth,
        height: el.clientHeight,
      });
      el.style.transformOrigin = PANEL_TRANSFORM_ORIGIN;
      el.style.transition = panelTransition(prefersReducedMotion);
      el.style.transform = panelTransformCss(t);
      el.style.overflow = "hidden";
    }
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [panelMode, panel, prefersReducedMotion]);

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
      // In panel mode, arrows/space advance PANELS (SPEC §8): plain arrow/space
      // → panelNext, shift+arrow → panelPrev. Page-turn keys are shadowed while
      // panel mode is on.
      if (panelMode) {
        const host = panelHostRef.current;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          if (event.shiftKey) host?.panelPrev();
          else host?.panelNext();
          return;
        }
        if (event.key === " ") {
          event.preventDefault();
          host?.panelNext();
          return;
        }
      }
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
  }, [state.status, panelMode]);

  function handleResultSelected(locator: Locator) {
    void engineRef.current?.goTo(locator);
  }

  // Panel-mode controls → PanelHost API (SPEC §8; M4-4b). The engine advances
  // panels and emits `panel`; this UI only calls the API and reflects state.
  function handleTogglePanelMode() {
    const host = panelHostRef.current;
    if (!host) return;
    if (panelMode) {
      host.disablePanelMode();
      setPanelMode(false);
    } else {
      host.enablePanelMode();
      setPanelMode(true);
      // Seed the first panel; subsequent ones arrive via the `panel` event.
      void host.panelsForCurrentPage().then((p) => {
        if (p) setPanel(p);
      });
    }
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
        <span className="flex-1 truncate font-medium">{title}</span>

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
            <PanelModeControls
              panelsAvailable={panelsAvailable}
              panelMode={panelMode}
              fullPage={panel?.fullPage ?? false}
              panel={panel}
              onToggleMode={handleTogglePanelMode}
              onToggleFullPage={() => panelHostRef.current?.toggleFullPage()}
              onPrev={() => panelHostRef.current?.panelPrev()}
              onNext={() => panelHostRef.current?.panelNext()}
            />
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

      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="h-full w-full overflow-auto" />
        {panelMode && panel && (
          <PanelZones
            mode={panel.mode}
            onPrev={() => panelHostRef.current?.panelPrev()}
            onNext={() => panelHostRef.current?.panelNext()}
            onFullPageStart={() => panelHostRef.current?.setFullPage(true)}
            onFullPageEnd={() => panelHostRef.current?.setFullPage(false)}
          />
        )}
      </div>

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
