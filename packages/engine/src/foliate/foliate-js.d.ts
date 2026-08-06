/**
 * Ambient declarations for foliate-js (MIT, SPEC §3) — the package ships plain
 * ES modules with no types. Only the surface the engine actually uses is
 * declared; extend it as `FoliateHost` grows rather than widening to `any`.
 */

declare module "foliate-js/view.js" {
  export interface FoliateSection {
    readonly id: string;
    /** Base CFI of this spine item, e.g. `epubcfi(/6/2)`. Absent for CBZ. */
    readonly cfi?: string;
    /** Uncompressed byte size, used for progress weighting. */
    readonly size: number;
    /** `"no"` marks a non-linear section, excluded from progress. */
    readonly linear?: string | null;
    /** Parse the section into a detached document (no iframe, no layout). */
    createDocument?: () => Promise<Document>;
    /** Produce a URL for the section, for loading into a renderer iframe. */
    load?: () => Promise<string>;
    unload?: () => void;
    resolveHref?: (href: string) => string;
  }

  export interface FoliateTocItem {
    readonly label: string;
    readonly href: string;
    readonly subitems?: readonly FoliateTocItem[] | null;
  }

  export type FoliateContributor = string | { readonly name?: string };

  export interface FoliateMetadata {
    readonly identifier?: string;
    readonly title?: string;
    readonly language?: string | readonly string[];
    readonly author?: FoliateContributor | readonly FoliateContributor[];
  }

  /** Result of resolving a CFI/href to a place in the book. */
  export interface FoliateTarget {
    readonly index: number;
    readonly anchor?: (doc: Document) => Range | Element | number;
  }

  export interface FoliateBook {
    readonly metadata?: FoliateMetadata;
    readonly sections: readonly FoliateSection[];
    /**
     * The `DOMParser` epub.js/mobi.js reuse for `createDocument()`. Not part of
     * foliate's API surface as such, but it is the seam the host-side DTD guard
     * wraps (`sandbox/resources.ts`); absent on formats that build one per
     * parse.
     */
    parser?: DOMParser;
    readonly toc?: readonly FoliateTocItem[] | null;
    readonly rendition?: { readonly layout?: string };
    readonly dir?: string | null;
    resolveHref(href: string): FoliateTarget | null;
    resolveCFI?: (cfi: string) => FoliateTarget;
    splitTOCHref?: (href: string) => unknown;
    getTOCFragment?: (doc: Document, id: string) => Node | null;
    isExternal?: (href: string) => boolean;
    destroy?: () => void;
  }

  export class NotFoundError extends Error {}
  export class ResponseError extends Error {}
  export class UnsupportedTypeError extends Error {}

  export function makeBook(file: File | Blob | string): Promise<FoliateBook>;

  export interface FoliateRenderer extends HTMLElement {
    open(book: FoliateBook): void;
    goTo(target: FoliateTarget): Promise<void>;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
    destroy(): void;
    getContents(): readonly {
      readonly doc: Document;
      readonly index: number;
      /** Present once the renderer has attached an overlay to this section. */
      readonly overlayer?: import("foliate-js/overlayer.js").Overlayer;
    }[];
  }

  /**
   * What `addAnnotation` takes and what the `draw-annotation` event hands back.
   * foliate-js only reads `value`; every other field is passed through
   * untouched, which is how the host's colour reaches its draw handler.
   */
  export interface FoliateAnnotation {
    readonly value: string;
    readonly color?: string;
  }

  /** Detail of the `draw-annotation` event: paint, or leave it unpainted. */
  export interface DrawAnnotationDetail {
    readonly annotation: FoliateAnnotation;
    readonly doc: Document;
    readonly range: Range;
    readonly draw: (
      shape: import("foliate-js/overlayer.js").OverlayShape,
      options?: import("foliate-js/overlayer.js").OverlayOptions,
    ) => void;
  }

  /** Registered by the module itself as `<foliate-view>`. */
  export class View extends HTMLElement {
    book: FoliateBook;
    renderer: FoliateRenderer;
    isFixedLayout: boolean;
    lastLocation: unknown;
    open(book: FoliateBook | File | Blob | string): Promise<void>;
    close(): void;
    init(options: {
      lastLocation?: string | number;
      showTextStart?: boolean;
    }): Promise<void>;
    goTo(
      target: string | number | { fraction: number },
    ): Promise<FoliateTarget | undefined>;
    goToFraction(fraction: number): Promise<void>;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
    getCFI(index: number, range?: Range): string;
    resolveCFI(cfi: string): FoliateTarget;
    resolveNavigation(
      target: string | number | { fraction: number },
    ): FoliateTarget | undefined;
    addAnnotation(
      annotation: FoliateAnnotation,
      remove?: boolean,
    ): Promise<{ index: number; label: string } | undefined>;
    deleteAnnotation(annotation: FoliateAnnotation): Promise<unknown>;
    deselect(): void;
  }
}

declare module "foliate-js/comic-book.js" {
  import type { FoliateBook } from "foliate-js/view.js";

  /** The loader `makeComicBook` reads: entries plus per-name blob/size access. */
  export interface ComicBookLoader {
    readonly entries: readonly { readonly filename: string }[];
    loadBlob(name: string): Promise<Blob | null> | Blob | null;
    getSize(name: string): number;
    /** ComicBookInfo JSON comment, if any; parse failure falls back to title. */
    getComment?: () => Promise<string | null> | string | null;
  }

  /** Build a fixed-layout comic book (one section per image) from a loader. */
  export function makeComicBook(
    loader: ComicBookLoader,
    file: { readonly name: string },
  ): Promise<FoliateBook>;
}

declare module "foliate-js/overlayer.js" {
  /** A rectangle in the content frame's viewport coordinates. */
  export interface OverlayRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly width: number;
    readonly height: number;
  }

  export interface OverlayOptions {
    readonly color?: string;
    readonly width?: number;
    readonly padding?: number;
    readonly radius?: number;
    readonly writingMode?: string;
  }

  /** A draw function: rectangles in, one SVG group out. */
  export type OverlayShape = (
    rects: readonly OverlayRect[],
    options?: OverlayOptions,
  ) => SVGElement;

  /**
   * foliate-js's overlay painter. Builds SVG through `createElementNS` +
   * `setAttribute` only — no markup strings anywhere, which is what makes it
   * the SPEC §5.2/§10.1-safe way to draw over book text.
   */
  export class Overlayer {
    constructor(doc: Document);
    readonly element: SVGSVGElement;
    add(
      key: string,
      range: Range | ((root: Node) => Range),
      draw: OverlayShape,
      options?: OverlayOptions,
    ): void;
    remove(key: string): void;
    redraw(): void;
    hitTest(point: { x: number; y: number }): [string, Range] | [];
    static highlight: OverlayShape;
    static underline: OverlayShape;
    static strikethrough: OverlayShape;
    static squiggly: OverlayShape;
    static outline: OverlayShape;
  }
}

declare module "foliate-js/text-walker.js" {
  /**
   * Walks the text nodes of a document (or a range) and hands them to `func` as
   * plain strings plus a `makeRange` that maps string offsets back to a DOM
   * `Range`. Uses the *ambient* `document` for `createTreeWalker`/`createRange`,
   * so a DOM must be installed before it is called.
   */
  export const textWalker: <T>(
    root: Document | Range,
    func: (
      strs: readonly string[],
      makeRange: (
        startIndex: number,
        startOffset: number,
        endIndex: number,
        endOffset: number,
      ) => Range,
    ) => Generator<T>,
  ) => Generator<T>;
}

declare module "foliate-js/search.js" {
  import type { textWalker } from "foliate-js/text-walker.js";

  export interface SearchExcerpt {
    readonly pre: string;
    readonly match: string;
    readonly post: string;
  }

  /** A hit expressed as offsets into the `strs` array that was searched. */
  export interface StringMatchRange {
    readonly startIndex: number;
    readonly startOffset: number;
    readonly endIndex: number;
    readonly endOffset: number;
  }

  export interface StringSearchOptions {
    readonly locales?: string | readonly string[];
    readonly granularity?: "grapheme" | "word";
    readonly sensitivity?: "base" | "accent" | "case" | "variant";
  }

  /** Pure string search — no DOM, so both hosts can share the matcher. */
  export function search(
    strs: readonly string[],
    query: string,
    options: StringSearchOptions,
  ): Generator<{ range: StringMatchRange; excerpt: SearchExcerpt }>;

  export interface MatcherOptions {
    readonly defaultLocale?: string;
    readonly matchCase?: boolean;
    readonly matchDiacritics?: boolean;
    readonly matchWholeWords?: boolean;
  }

  /** The same search, lifted onto a document and yielding DOM ranges. */
  export function searchMatcher(
    walker: typeof textWalker,
    options: MatcherOptions,
  ): (
    doc: Document,
    query: string,
  ) => Generator<{ range: Range; excerpt: SearchExcerpt }>;
}

declare module "foliate-js/epubcfi.js" {
  /** One `/N[id]:offset` step of a CFI path. */
  export interface CFIPart {
    readonly index: number;
    readonly id?: string;
    readonly offset?: number;
  }
  /** Steps between `!` indirections. */
  export type CFIStep = CFIPart[];
  /** A whole path, split at `!` indirections. */
  export type CFIPath = CFIStep[];
  /** A range CFI: shared parent plus start/end paths. */
  export interface CFIRange {
    parent: CFIPath;
    start: CFIPath;
    end: CFIPath;
  }
  export type ParsedCFI = CFIPath | CFIRange;

  export const isCFI: RegExp;
  export function joinIndir(...parts: string[]): string;
  export function parse(cfi: string): ParsedCFI;
  export function collapse(cfi: string, toEnd?: boolean): string;
  export function compare(a: string, b: string): number;
  export function fromRange(range: Range): string;
  export function toRange(doc: Document, parts: ParsedCFI): Range;
  export const fake: {
    fromIndex(index: number): string;
    toIndex(parts: CFIStep): number;
  };
}

declare module "foliate-js/progress.js" {
  export interface SectionProgressValue {
    readonly fraction: number;
    readonly section: { readonly current: number; readonly total: number };
    readonly location: {
      readonly current: number;
      readonly next: number;
      readonly total: number;
    };
    readonly time: { readonly section: number; readonly total: number };
  }

  export class SectionProgress {
    constructor(
      sections: readonly {
        readonly size: number;
        readonly linear?: string | null;
      }[],
      sizePerLocation: number,
      sizePerTimeUnit: number,
    );
    readonly sizes: readonly number[];
    readonly sizeTotal: number;
    getProgress(
      index: number,
      fractionInSection: number,
      pageFraction?: number,
    ): SectionProgressValue;
    /** Inverse of `getProgress`: total fraction → `[sectionIndex, fraction]`. */
    getSection(fraction: number): [number, number];
  }
}
