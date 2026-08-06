/**
 * EngineHost contract — SPEC §5.1.
 *
 * Framework-free: this module declares types only, references no framework, and
 * imports nothing from ui/connectors/data. Everything outside `packages/engine`
 * codes against these types, never against foliate-js or pdf.js directly.
 */

import type { PanelRect, ReadingMode } from "./panelizer/types.js";

/** Reading flow. `paginated` = column pagination, `scrolled` = continuous. */
export type Flow = "paginated" | "scrolled";

/**
 * A source the engine can stream rather than download whole (SPEC §5.1).
 * `httpClient` lets connectors inject an authenticated fetch; the engine never
 * builds credentials of its own (SPEC §10.2).
 */
export interface RemoteBookSource {
  readonly url: string;
  readonly httpClient?: (
    input: string,
    init?: RequestInit,
  ) => Promise<Response>;
}

/**
 * A comic streamed page-by-page (SPEC §6.4 — OPDS-PSE / Komga).
 *
 * The engine owns this rendering contract; it does not own the transport. A
 * connector's PSE/Komga client structurally satisfies `{count, fetchPage}`
 * without either package importing the other (the engine imports nothing from
 * connectors). `fetchPage` is called lazily, one 0-based page at a time, and
 * its bytes are untrusted: the comic host size-bounds and image-sniffs every
 * page before rendering it (SPEC §10.1).
 */
export interface PageProvider {
  /** Total page count. */
  readonly count: number;
  /** Fetch the encoded image bytes of page `index` (0-based). */
  fetchPage(index: number): Promise<Uint8Array>;
}

/**
 * Anything the engine knows how to open. A {@link PageProvider} routes to the
 * comic host's streamed-page path; everything else is read as bytes.
 */
export type BookSource =
  | File
  | Blob
  | ArrayBuffer
  | Uint8Array
  | RemoteBookSource
  | PageProvider;

/** Navigation target: EPUB CFI string, href, page number, or book fraction. */
export type Locator =
  | string
  | { readonly page: number }
  | { readonly fraction: number };

/** Payload of the `relocate` event (SPEC §5.1). */
export interface Relocation {
  /** EPUB CFI of the first visible position, when the format has CFIs. */
  readonly cfi?: string;
  /** 1-based page number, for paged formats (PDF, fixed-layout). */
  readonly page?: number;
  /** 0..1 progress through the whole publication. */
  readonly fraction: number;
  /** Current spine/section index and total section count. */
  readonly section: { readonly current: number; readonly total: number };
  /** Estimated total locations in the publication, when derivable. */
  readonly totalEstimate?: number;
}

/** Screen-space rectangle, in CSS pixels relative to the viewport. */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Payload of the `selection` event — enough to place a selection menu. */
export interface SelectionInfo {
  readonly text: string;
  /** CFI range covering the selection. */
  readonly cfi: string;
  readonly rect: ScreenRect;
}

/** Payload of the `external-link` event. Never navigated automatically. */
export interface ExternalLink {
  readonly href: string;
}

/** Payload of the `error` event. */
export interface EngineErrorEvent {
  readonly message: string;
  readonly cause?: unknown;
}

/**
 * Text either side of a search hit, for rendering a result row.
 *
 * Book-derived text, so it is untrusted like any other book content: render it
 * as text (SPEC §10.1 — never as markup, in the app context or anywhere else).
 */
export interface SearchExcerpt {
  readonly pre: string;
  readonly match: string;
  readonly post: string;
}

/**
 * Search hit (SPEC §5.1, §13 M1 "search returns hits with locators").
 *
 * `locator` is the {@link Locator} union rather than a bare CFI, for the same
 * reason {@link Relocation} carries `cfi` *or* `page`: `PdfHost` has no CFIs to
 * give. A hit is a navigation target, so one field that `goTo` accepts as-is is
 * all a consumer needs — `typeof result.locator === "string"` narrows it to the
 * CFI when a caller wants to store or compare one.
 */
export interface SearchResult {
  /** Range CFI for CFI-bearing formats, `{page}` for PDFs. Feeds `goTo`. */
  readonly locator: Locator;
  /**
   * Spine index (EPUB/MOBI/FB2) or 0-based page index (PDF), matching
   * `Relocation.section.current` for the same position.
   */
  readonly sectionIndex: number;
  readonly excerpt: SearchExcerpt;
}

/**
 * Knobs on {@link EngineHost.search}. All optional and all defaulting to the
 * loosest match, so `search(q)` alone behaves the way a reader expects.
 */
export interface SearchOptions {
  readonly matchCase?: boolean;
  readonly matchDiacritics?: boolean;
  readonly matchWholeWords?: boolean;
  /** Restrict to one section/page, numbered as {@link SearchResult.sectionIndex}. */
  readonly sectionIndex?: number;
}

/** A stored highlight/note, addressed by CFI range. */
export interface Annotation {
  readonly id: string;
  /** CFI range the annotation covers. */
  readonly cfi: string;
  /**
   * Highlight colour, as a CSS colour. Validated before it reaches the overlay
   * (`highlightColor`); anything else falls back to `DEFAULT_HIGHLIGHT_COLOR`.
   */
  readonly color?: string;
  readonly note?: string;
}

/** Typographic and theming knobs applied to book content. */
export interface Appearance {
  readonly fontFamily?: string;
  /** Base font size in CSS pixels. */
  readonly fontSize?: number;
  readonly lineHeight?: number;
  /** Page margin in CSS pixels. */
  readonly margin?: number;
  /** Gap between columns in CSS pixels. */
  readonly gap?: number;
  /** CSS custom properties injected into the content document. */
  readonly theme?: Readonly<Record<string, string>>;
  /** Force right-to-left; otherwise taken from publication metadata. */
  readonly rtl?: boolean;
}

/** Table-of-contents entry. */
export interface TocItem {
  readonly label: string;
  readonly href: string;
  readonly subitems: readonly TocItem[];
}

/** Immutable description of the opened publication. */
export interface BookHandle {
  readonly identifier: string | null;
  readonly title: string | null;
  readonly author: string | null;
  readonly language: string | null;
  /** Number of spine sections (EPUB) or pages (CBZ/fixed-layout). */
  readonly sectionCount: number;
  readonly fixedLayout: boolean;
  readonly toc: readonly TocItem[];
}

/** Unsubscribe handle returned by {@link EngineHost.on}. */
export type Unsub = () => void;

/** Event name → payload map for {@link EngineHost.on}. */
export interface EngineEventMap {
  relocate: Relocation;
  selection: SelectionInfo;
  "external-link": ExternalLink;
  error: EngineErrorEvent;
}

/**
 * The contract everything else codes against (SPEC §5.1). Two implementations:
 * `FoliateHost` (EPUB/MOBI/AZW3/CBZ/FB2) and `PdfHost` (pdf.js).
 */
export interface EngineHost {
  open(book: BookSource): Promise<BookHandle>;
  close(): Promise<void>;
  goTo(target: Locator): Promise<void>;
  next(): void;
  prev(): void;
  setFlow(flow: Flow): void;
  setAppearance(a: Appearance): void;
  search(q: string, options?: SearchOptions): AsyncIterable<SearchResult>;
  addAnnotation(a: Annotation): void;
  removeAnnotation(id: string): void;
  on<K extends keyof EngineEventMap>(
    ev: K,
    cb: (payload: EngineEventMap[K]) => void,
  ): Unsub;
}

/**
 * Payload of the `panel` event / of {@link PanelHost.panelsForCurrentPage}
 * (SPEC §5.3, §8). Everything a panel-mode UI needs to render one panel:
 *
 * The UI applies a CSS transform that brings {@link rect} to fill the viewport
 * and shows `panel`/`panelCount`; it runs the panelizer nowhere and computes no
 * geometry of its own. `rect` is normalised to the page (0..1), so the UI scales
 * it by the rendered page box.
 */
export interface PanelRelocation {
  /** 1-based comic page (matches {@link Relocation.page}). */
  readonly page: number;
  /** 1-based index of the current panel within the page. */
  readonly panel: number;
  /** Total panels on this page (1 when the page fell back to full-page). */
  readonly panelCount: number;
  /** Normalised zoom target (0..1): the panel to bring to the viewport. */
  readonly rect: PanelRect;
  /** Reading direction the panels were ordered for. */
  readonly mode: ReadingMode;
  /** Whether full-page (skip-panels) mode is active; then `rect` is the page. */
  readonly fullPage: boolean;
  /** Whether the panelizer had no confident cut and fell back (SPEC §5.3 step 7). */
  readonly fallback: boolean;
}

/**
 * Event map for the comic host: the base engine events plus `panel`. Panel mode
 * is comic-only and additive, so it lives here rather than on the shared
 * {@link EngineEventMap} — {@link PanelHost.on} is generic over this superset.
 */
export interface ComicEventMap extends EngineEventMap {
  panel: PanelRelocation;
}

/**
 * Panel-aware navigation, exposed by the comic host additively over
 * {@link EngineHost} (SPEC §8). A host provides it only for image comics (CBZ
 * blob or streamed {@link PageProvider}); narrow to it with `isPanelHost`.
 *
 * Panel mode is a layer over the page-level `next`/`prev`, which keep working
 * unchanged. `advance` (SPEC §8) is {@link panelNext}: next panel within the
 * page, else the next page's first panel; {@link toggleFullPage} is the
 * long-press. The current panel is published via `on('panel', …)`.
 */
export interface PanelHost {
  /** True when this host can panelise the open book (an image comic). */
  readonly panelsAvailable: boolean;
  /** Whether panel mode is currently active. */
  readonly panelMode: boolean;
  /** Whether full-page (skip-panels) mode is active. */
  readonly fullPage: boolean;
  /** Enter (or, with `false`, leave) panel mode. */
  enablePanelMode(on?: boolean): void;
  /** Leave panel mode; page-level `next`/`prev` resume. */
  disablePanelMode(): void;
  /** Advance: next panel within the page, else the next page's first panel. */
  panelNext(): void;
  /** Retreat: previous panel, else the previous page's last panel. */
  panelPrev(): void;
  /** Enter or leave full-page (skip-panels) mode. */
  setFullPage(on: boolean): void;
  /** Toggle full-page mode (SPEC §8 long-press). */
  toggleFullPage(): void;
  /** The current panel, computing the page's panels if needed. */
  panelsForCurrentPage(): Promise<PanelRelocation | null>;
  on<K extends keyof ComicEventMap>(
    ev: K,
    cb: (payload: ComicEventMap[K]) => void,
  ): Unsub;
}
