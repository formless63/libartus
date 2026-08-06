/**
 * M1-7 — search, on the book layer (SPEC §5.1, §13 M1).
 *
 * `search()` deliberately does not need a renderer: it parses each section into
 * a detached document, so everything about *what* it finds and *where it says
 * the hit is* can be proven here, headlessly. What cannot be proven here is
 * that the locator drives the real renderer to the right place — that is
 * `test/browser/search.browser.test.ts`.
 *
 * The fixture's `[section.paragraph]` markers make the assertions exact: each
 * one occurs precisely once in the book, so a hit's locator has a single right
 * answer and the text it resolves to can be compared literally.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EngineNotReadyError } from "../src/errors.js";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import { isCfi } from "../src/foliate/locator.js";
import { PdfHost } from "../src/pdf/pdf-host.js";
import {
  matcherOptions,
  searchRange,
  stringSearchOptions,
} from "../src/search.js";
import type { SearchOptions, SearchResult } from "../src/types.js";
import { type DomHandle, installDom } from "./dom.js";
import {
  CBZ_MIME,
  EPUB_MIME,
  fixtureBytes,
  MINIMAL_EPUB,
  SYNTHETIC_PANELS_CBZ,
} from "./fixtures.js";
import { makePdf } from "./pdf-fixture.js";

let dom: DomHandle;

beforeAll(() => {
  dom = installDom();
});

afterAll(() => {
  dom.restore();
});

/** Drain an async iterable — every assertion here wants the whole result set. */
async function collect(
  results: AsyncIterable<SearchResult>,
): Promise<SearchResult[]> {
  const all: SearchResult[] = [];
  for await (const result of results) all.push(result);
  return all;
}

async function openEpub(): Promise<FoliateHost> {
  const host = new FoliateHost({ mime: EPUB_MIME });
  await host.open(await fixtureBytes(MINIMAL_EPUB));
  return host;
}

async function openPdf(): Promise<PdfHost> {
  const host = new PdfHost();
  await host.open(makePdf({ pageCount: 3 }));
  return host;
}

/** The text a CFI addresses, read back out of a freshly parsed section. */
async function textAt(host: FoliateHost, locator: unknown): Promise<string> {
  expect(typeof locator).toBe("string");
  const target = host.resolveLocator(locator as string);
  if (!target?.anchor) throw new Error(`locator resolved to no anchor`);
  const section = host.book?.sections[target.index];
  if (!section?.createDocument) throw new Error("section has no document");
  const anchor = target.anchor(await section.createDocument());
  if (!(anchor instanceof globalThis.Range)) {
    throw new Error("locator resolved to something other than a range");
  }
  return anchor.toString();
}

describe("FoliateHost.search (SPEC §5.1)", () => {
  it("finds a marker and addresses it with a resolvable CFI", async () => {
    const host = await openEpub();
    const [hit, ...rest] = await collect(host.search("[1.7]"));

    // Unique in the book: one hit, and it is in the first section.
    expect(rest).toEqual([]);
    expect(hit).toBeDefined();
    expect(hit?.sectionIndex).toBe(0);
    expect(isCfi(hit?.locator as string)).toBe(true);

    // The locator is a *range* CFI covering exactly the matched text …
    expect(await textAt(host, hit?.locator)).toBe("[1.7]");
    // … and the excerpt is the match plus its surroundings, not the whole node.
    expect(hit?.excerpt.match).toBe("[1.7]");
    expect(hit?.excerpt.post).toContain("It is a truth universally");
    expect(hit?.excerpt.pre.length).toBeLessThan(60);
  });

  it("searches every section and reports which one each hit is in", async () => {
    const host = await openEpub();

    const second = await collect(host.search("[2.12]"));
    expect(second).toHaveLength(1);
    expect(second[0]?.sectionIndex).toBe(1);
    expect(await textAt(host, second[0]?.locator)).toBe("[2.12]");

    // A phrase every paragraph shares: 40 per section, in reading order.
    const many = await collect(host.search("truth universally acknowledged"));
    expect(many).toHaveLength(80);
    expect(many.map((hit) => hit.sectionIndex)).toEqual([
      ...Array.from({ length: 40 }, () => 0),
      ...Array.from({ length: 40 }, () => 1),
    ]);
  });

  it("restricts to one section when asked", async () => {
    const host = await openEpub();

    const inSection1 = await collect(
      host.search("truth universally", { sectionIndex: 1 }),
    );
    expect(inSection1).toHaveLength(40);
    expect(new Set(inSection1.map((hit) => hit.sectionIndex))).toEqual(
      new Set([1]),
    );

    // A stale filter returns nothing rather than throwing.
    expect(await collect(host.search("truth", { sectionIndex: 9 }))).toEqual(
      [],
    );
  });

  it("folds case by default and respects matchCase", async () => {
    const host = await openEpub();

    expect(await collect(host.search("CHAPTER 1"))).toHaveLength(1);
    expect(
      await collect(host.search("CHAPTER 1", { matchCase: true })),
    ).toEqual([]);
    expect(
      await collect(host.search("Chapter 1", { matchCase: true })),
    ).toHaveLength(1);
  });

  it("yields nothing for an empty query or a miss", async () => {
    const host = await openEpub();
    expect(await collect(host.search(""))).toEqual([]);
    expect(await collect(host.search("no such text anywhere"))).toEqual([]);
  });

  it("yields nothing for formats whose sections are not documents", async () => {
    // CBZ pages are images; there is no text layer to walk, and asking for one
    // must be a quiet no-op rather than a crash.
    const host = new FoliateHost({ mime: CBZ_MIME });
    await host.open(await fixtureBytes(SYNTHETIC_PANELS_CBZ));
    expect(await collect(host.search("anything"))).toEqual([]);
  });

  it("refuses to search before open()", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    await expect(collect(host.search("x"))).rejects.toThrowError(
      EngineNotReadyError,
    );
  });

  it("is lazy: stopping the iterator stops the work", async () => {
    const host = await openEpub();
    let seen = 0;
    for await (const _ of host.search("truth universally")) {
      seen += 1;
      break;
    }
    expect(seen).toBe(1);
    // The book is still usable afterwards — search never touched the position.
    expect(await collect(host.search("[2.40]"))).toHaveLength(1);
  });
});

describe("PdfHost.search (SPEC §13 M1: hits with locators)", () => {
  it("finds page text and addresses it by page, not CFI", async () => {
    const host = await openPdf();
    const hits = await collect(host.search("Page 2"));

    expect(hits).toHaveLength(1);
    expect(hits[0]?.locator).toEqual({ page: 2 });
    // `sectionIndex` is the 0-based page, matching Relocation.section.current.
    expect(hits[0]?.sectionIndex).toBe(1);
    expect(hits[0]?.excerpt.match).toBe("Page 2");
  });

  it("returns a locator goTo() accepts", async () => {
    const host = await openPdf();
    const [hit] = await collect(host.search("Page 3"));
    if (!hit) throw new Error("no hit");

    const relocations: number[] = [];
    host.on("relocate", (relocation) => {
      relocations.push(relocation.page as number);
    });
    await host.goTo(hit.locator);

    expect(host.page).toBe(3);
    expect(relocations).toEqual([3]);
  });

  it("walks every page in order and honours the page restriction", async () => {
    const host = await openPdf();
    const all = await collect(host.search("Page"));
    expect(all.map((hit) => hit.sectionIndex)).toEqual([0, 1, 2]);

    const onlyLast = await collect(host.search("Page", { sectionIndex: 2 }));
    expect(onlyLast.map((hit) => hit.locator)).toEqual([{ page: 3 }]);
  });

  it("folds case by default and respects matchCase", async () => {
    const host = await openPdf();
    expect(await collect(host.search("page 1"))).toHaveLength(1);
    expect(await collect(host.search("page 1", { matchCase: true }))).toEqual(
      [],
    );
  });

  it("yields nothing for an empty query and refuses before open()", async () => {
    const host = await openPdf();
    expect(await collect(host.search(""))).toEqual([]);

    const unopened = new PdfHost();
    await expect(collect(unopened.search("x"))).rejects.toThrowError(
      EngineNotReadyError,
    );
  });
});

describe("shared search options (src/search.ts)", () => {
  /**
   * Both hosts must agree on what a flag means, but they reach foliate-js
   * through different entry points — `searchMatcher` maps the flags itself,
   * `search` takes the mapped form. This pins our copy of that mapping to the
   * table foliate-js applies, so an upstream change fails here rather than
   * silently making PDF search stricter than EPUB search.
   */
  const cases: readonly (readonly [SearchOptions, string, string])[] = [
    [{}, "grapheme", "base"],
    [{ matchCase: true }, "grapheme", "case"],
    [{ matchDiacritics: true }, "grapheme", "accent"],
    [{ matchCase: true, matchDiacritics: true }, "grapheme", "variant"],
    [{ matchWholeWords: true }, "word", "base"],
  ];

  it.each(cases)(
    "maps %o to granularity/sensitivity the matcher would pick",
    (options, granularity, sensitivity) => {
      expect(stringSearchOptions(options, "en")).toEqual({
        locales: "en",
        granularity,
        sensitivity,
      });
    },
  );

  it("falls back to en when the book declares no language", () => {
    expect(stringSearchOptions({}, null).locales).toBe("en");
    expect(matcherOptions({}, undefined).defaultLocale).toBe("en");
    expect(matcherOptions({ matchWholeWords: true }, "fr")).toEqual({
      defaultLocale: "fr",
      matchCase: false,
      matchDiacritics: false,
      matchWholeWords: true,
    });
  });

  it("turns a section restriction into the indices to visit", () => {
    expect(searchRange(3, {})).toEqual([0, 1, 2]);
    expect(searchRange(3, { sectionIndex: 1 })).toEqual([1]);
    expect(searchRange(3, { sectionIndex: 3 })).toEqual([]);
    expect(searchRange(3, { sectionIndex: -1 })).toEqual([]);
    expect(searchRange(3, { sectionIndex: 1.5 })).toEqual([]);
  });
});
