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
    }[];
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
      annotation: { value: string },
      remove?: boolean,
    ): Promise<{ index: number; label: string } | undefined>;
    deleteAnnotation(annotation: { value: string }): Promise<unknown>;
    deselect(): void;
  }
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
