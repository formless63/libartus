/**
 * Shared search plumbing for both hosts (SPEC §5.1 `search`, §13 M1).
 *
 * foliate-js ships the matcher the reader already needs — locale-aware, with
 * `Intl.Segmenter` word boundaries and `Intl.Collator` case/diacritic folding —
 * and it is split into a pure-string core (`search`) and a DOM wrapper
 * (`searchMatcher`). `FoliateHost` drives the DOM wrapper because it wants
 * `Range`s to turn into CFIs; `PdfHost` has no DOM to walk and drives the
 * string core over pdf.js's extracted page text. Routing both through the same
 * upstream code is the point: "matches" and "excerpt" mean one thing across
 * formats, and nothing here reimplements text search.
 */

import type { MatcherOptions, StringSearchOptions } from "foliate-js/search.js";
import type { SearchExcerpt, SearchOptions } from "./types.js";

/** `en` is foliate-js's own fallback locale; keep the two in step. */
const FALLBACK_LOCALE = "en";

/**
 * Map the public {@link SearchOptions} onto foliate-js's `searchMatcher`
 * options. A pass-through plus the locale, kept in one place so both hosts
 * default identically.
 */
export function matcherOptions(
  options: SearchOptions,
  locale?: string | null,
): MatcherOptions {
  return {
    defaultLocale: locale || FALLBACK_LOCALE,
    matchCase: options.matchCase ?? false,
    matchDiacritics: options.matchDiacritics ?? false,
    matchWholeWords: options.matchWholeWords ?? false,
  };
}

/**
 * Map the public {@link SearchOptions} onto foliate-js's *string* search
 * options.
 *
 * This mirrors, deliberately and exactly, the granularity/sensitivity table
 * `searchMatcher` applies internally (foliate-js `search.js`), so a PDF search
 * and an EPUB search with the same flags agree on what counts as a match. If
 * upstream's table ever changes, `test/search.test.ts` is what catches it.
 */
export function stringSearchOptions(
  options: SearchOptions,
  locale?: string | null,
): StringSearchOptions {
  const matchCase = options.matchCase ?? false;
  const matchDiacritics = options.matchDiacritics ?? false;
  return {
    locales: locale || FALLBACK_LOCALE,
    granularity: options.matchWholeWords ? "word" : "grapheme",
    sensitivity:
      matchDiacritics && matchCase
        ? "variant"
        : matchDiacritics && !matchCase
          ? "accent"
          : !matchDiacritics && matchCase
            ? "case"
            : "base",
  };
}

/** Copy foliate-js's mutable excerpt into the immutable public shape. */
export function toExcerpt(excerpt: SearchExcerpt): SearchExcerpt {
  return { pre: excerpt.pre, match: excerpt.match, post: excerpt.post };
}

/**
 * The section/page indices a search should visit, honouring
 * {@link SearchOptions.sectionIndex}. Out-of-range restrictions yield nothing
 * rather than throwing: a stale UI filter should return no hits, not an error.
 */
export function searchRange(
  total: number,
  options: SearchOptions,
): readonly number[] {
  const only = options.sectionIndex;
  if (only === undefined) return Array.from({ length: total }, (_, i) => i);
  return Number.isInteger(only) && only >= 0 && only < total ? [only] : [];
}
