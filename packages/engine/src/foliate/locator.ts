/**
 * CFI generation, resolution and relocation payloads.
 *
 * These functions are layout-free: they operate on the parsed book model and
 * DOM ranges only, so the CFI round-trip that SPEC §13 (M1) requires is
 * exercisable without a rendering engine.
 */

import * as CFI from "foliate-js/epubcfi.js";
import type { SectionProgress } from "foliate-js/progress.js";
import type { FoliateBook, FoliateTarget } from "foliate-js/view.js";
import type { Locator, Relocation } from "../types.js";

/** True when `value` is an `epubcfi(...)` string. */
export function isCfi(value: string): boolean {
  return CFI.isCFI.test(value);
}

/** Order two CFIs: negative if `a` precedes `b`, positive if it follows. */
export function compareCfi(a: string, b: string): number {
  return CFI.compare(a, b);
}

/**
 * Build the CFI for a position, mirroring foliate-js `View#getCFI`.
 *
 * Sections without a package-document CFI (CBZ pages) fall back to foliate's
 * synthetic `epubcfi(/6/N)` index form, so every format yields a locator.
 */
export function cfiFor(
  book: FoliateBook,
  index: number,
  range?: Range,
): string {
  const base = book.sections[index]?.cfi ?? CFI.fake.fromIndex(index);
  return range === undefined ? base : CFI.joinIndir(base, CFI.fromRange(range));
}

/**
 * Resolve a CFI back to `{index, anchor}`, mirroring foliate-js
 * `View#resolveCFI` including the synthetic-CFI fallback.
 */
export function resolveCfi(book: FoliateBook, cfi: string): FoliateTarget {
  if (book.resolveCFI) return book.resolveCFI(cfi);
  const parts = CFI.parse(cfi);
  const path = "parent" in parts ? parts.parent : parts;
  const first = path.shift();
  const index = first === undefined ? 0 : CFI.fake.toIndex(first);
  return { index, anchor: (doc: Document) => CFI.toRange(doc, parts) };
}

/**
 * Resolve any {@link Locator} to a place in the book, mirroring foliate-js
 * `View#resolveNavigation`. Returns `null` when the target cannot be resolved
 * (unknown href, malformed CFI) rather than throwing, so navigation from
 * stored state degrades instead of breaking the reader.
 */
export function resolveLocator(
  book: FoliateBook,
  target: Locator,
  progress?: SectionProgress | null,
): FoliateTarget | null {
  try {
    if (typeof target === "string") {
      return isCfi(target)
        ? resolveCfi(book, target)
        : book.resolveHref(target);
    }
    if ("fraction" in target) {
      if (!progress) return null;
      const [index, fractionInSection] = progress.getSection(target.fraction);
      return { index, anchor: () => fractionInSection };
    }
    // Paged formats (CBZ, fixed-layout) address sections 1:1 with pages.
    const index = target.page - 1;
    return index >= 0 && index < book.sections.length ? { index } : null;
  } catch {
    return null;
  }
}

/** Inputs the renderer's `relocate` handler has on hand. */
export interface RelocationInput {
  readonly book: FoliateBook;
  readonly progress: SectionProgress | null;
  /** Spine/page index of the first visible section. */
  readonly index: number;
  /** 0..1 position within that section. */
  readonly fractionInSection: number;
  /** Range covering the first visible content, when the renderer has one. */
  readonly range?: Range;
  /** 0..1 share of the section covered by the current page. */
  readonly pageFraction?: number;
  /** Whether the book addresses positions as pages rather than CFIs. */
  readonly paged?: boolean;
}

/**
 * Build the `relocate` payload (SPEC §5.1). The renderer's relocate handler and
 * the headless tests both go through here, so the CFI a reader stores is the
 * same CFI {@link resolveLocator} accepts.
 */
export function buildRelocation(input: RelocationInput): Relocation {
  const {
    book,
    progress,
    index,
    fractionInSection,
    range,
    pageFraction,
    paged,
  } = input;
  const value = progress?.getProgress(
    index,
    fractionInSection,
    pageFraction ?? 0,
  );
  const relocation: Relocation = {
    cfi: cfiFor(book, index, range),
    fraction: value?.fraction ?? 0,
    section: value?.section ?? { current: index, total: book.sections.length },
    ...(value ? { totalEstimate: value.location.total } : {}),
    ...(paged ? { page: index + 1 } : {}),
  };
  return relocation;
}
