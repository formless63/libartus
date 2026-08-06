/**
 * PdfHost — the PDF implementation of `EngineHost` (SPEC §5.1), backed by
 * pdf.js.
 *
 * Split the same way `FoliateHost` is: everything here is the **document
 * layer** — open, metadata, outline, page navigation, relocation payloads —
 * which needs no canvas and is therefore fully testable headlessly. The
 * **render layer** (rasterising a page onto a canvas inside the sandboxed
 * frame) is not in this task; see the note on {@link PdfHost.document}.
 *
 * A PDF addresses positions by page, not by CFI, so `Relocation.cfi` is absent
 * and `Relocation.page` is always present. The rest of the payload keeps the
 * same meaning it has for `FoliateHost`: `section` counts pages, and `fraction`
 * is the progress at the *start* of the current page, matching foliate-js's
 * start-of-position convention so stored progress compares across formats.
 */

import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
} from "pdfjs-dist/types/src/display/api.js";
import { EngineError, EngineNotReadyError } from "../errors.js";
import { readSourceBytes } from "../foliate/source.js";
import { searchRange, stringSearchOptions, toExcerpt } from "../search.js";
import type {
  Annotation,
  Appearance,
  BookHandle,
  BookSource,
  EngineEventMap,
  EngineHost,
  Flow,
  Locator,
  Relocation,
  SearchOptions,
  SearchResult,
  TocItem,
  Unsub,
} from "../types.js";
import { loadPdfjs, SAFE_DOCUMENT_PARAMETERS } from "./pdfjs.js";

type OutlineNode = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];

/** An explicit destination array; its first element addresses the page. */
type DestinationArray = readonly unknown[];

export interface PdfHostOptions {
  /** Element the renderer will mount into. Unused until the render layer lands. */
  readonly container?: HTMLElement;
  /**
   * Per-book opt-in for remote resource loading (SPEC §10.1). Declared so the
   * flag has one home across both hosts; PdfHost currently never loads remote
   * resources regardless, because {@link SAFE_DOCUMENT_PARAMETERS} withholds
   * every URL pdf.js would fetch from.
   */
  readonly allowRemoteResources?: boolean;
}

/**
 * `#page=N`, the pdf.js viewer's URL-fragment convention. Accepted by `goTo`
 * so a TOC href round-trips through the same call a stored locator uses.
 */
const PAGE_FRAGMENT = /^#?page=(\d+)$/i;

/** Page numbers are 1-based everywhere in the public surface. */
function pageHref(page: number): string {
  return `#page=${page}`;
}

/**
 * A page's text as one string.
 *
 * pdf.js hands back positioned runs, not lines: a single visual line can arrive
 * as several items and `hasEOL` is the only line-break signal. Joining runs and
 * breaking on `hasEOL` reconstructs something a text search can work on, and
 * keeps the whole page in one string so an excerpt has real context around the
 * hit. Marked-content boundaries carry no text and are skipped.
 */
async function pageText(page: PDFPageProxy): Promise<string> {
  const { items } = await page.getTextContent();
  let text = "";
  for (const item of items) {
    if (!("str" in item)) continue;
    text += item.str;
    if (item.hasEOL) text += "\n";
  }
  return text;
}

export class PdfHost implements EngineHost {
  readonly #options: PdfHostOptions;
  readonly #listeners = new Map<string, Set<(payload: unknown) => void>>();
  readonly #annotations = new Map<string, string>();

  #loadingTask: PDFDocumentLoadingTask | null = null;
  #document: PDFDocumentProxy | null = null;
  #handle: BookHandle | null = null;
  #page = 1;
  #flow: Flow = "paginated";
  #appearance: Appearance = {};

  constructor(options: PdfHostOptions = {}) {
    this.#options = options;
  }

  /**
   * Options this host was constructed with. `container` and
   * `allowRemoteResources` are carried for the render layer, which is the only
   * thing that can act on them; nothing in the document layer reads them.
   */
  get options(): PdfHostOptions {
    return this.#options;
  }

  /**
   * The pdf.js document, or `null` before `open()`.
   *
   * This is the hook the render layer will build on: rasterising a page means
   * `document.getPage(n).render({canvasContext, viewport})`, which needs a real
   * canvas and, per SPEC §5.2, has to happen inside the sandboxed frame rather
   * than in app context. Nothing in this class does that yet.
   */
  get document(): PDFDocumentProxy | null {
    return this.#document;
  }

  /** Current 1-based page. Meaningless before `open()`; defaults to 1. */
  get page(): number {
    return this.#page;
  }

  /** Page count, or 0 before `open()`. */
  get pageCount(): number {
    return this.#document?.numPages ?? 0;
  }

  /** Current flow. Survives `open()`/`close()` so the preference is sticky. */
  get flow(): Flow {
    return this.#flow;
  }

  get appearance(): Appearance {
    return this.#appearance;
  }

  async open(source: BookSource): Promise<BookHandle> {
    const bytes = await readSourceBytes(source);
    // pdf.js takes ownership of the buffer it is handed (it transfers it to the
    // worker), so copy rather than detaching an array the caller still holds.
    const data = new Uint8Array(bytes.length);
    data.set(bytes);

    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument({ ...SAFE_DOCUMENT_PARAMETERS, data });
    let document: PDFDocumentProxy;
    try {
      document = await task.promise;
    } catch (cause) {
      await task.destroy().catch(() => {});
      throw new EngineError("could not open PDF", { cause });
    }

    this.#loadingTask = task;
    this.#document = document;
    this.#page = 1;

    const { info } = await document.getMetadata();
    const metadata = info as Partial<
      Record<"Title" | "Author" | "Language", string>
    >;
    this.#handle = {
      // pdf.js's fingerprint is a stable hash of the document's identity, which
      // is the closest thing a PDF has to the EPUB identifier.
      identifier: document.fingerprints[0] ?? null,
      title: metadata.Title || null,
      author: metadata.Author || null,
      language: metadata.Language || null,
      sectionCount: document.numPages,
      // Every PDF page is a fixed canvas; reflow is not a thing here.
      fixedLayout: true,
      toc: await this.#readOutline(document),
    };
    return this.#handle;
  }

  async close(): Promise<void> {
    const task = this.#loadingTask;
    this.#loadingTask = null;
    this.#document = null;
    this.#handle = null;
    this.#page = 1;
    this.#annotations.clear();
    // Destroying the loading task (not the document proxy) is what tears down
    // the worker as well as the parsed document.
    await task?.destroy();
  }

  /**
   * Resolve a locator to a 1-based page without navigating, so a stored
   * position can be validated (and tested) without a renderer. Returns `null`
   * when it cannot be resolved, mirroring `resolveLocator` on the foliate side.
   */
  async resolvePage(target: Locator): Promise<number | null> {
    const document = this.#requireDocument("resolvePage");
    const total = document.numPages;

    if (typeof target === "object") {
      if ("page" in target) {
        return Number.isInteger(target.page) &&
          target.page >= 1 &&
          target.page <= total
          ? target.page
          : null;
      }
      const { fraction } = target;
      if (!Number.isFinite(fraction)) return null;
      const clamped = Math.min(1, Math.max(0, fraction));
      // `fraction` is the start of a position, so the page it lands in is the
      // one whose [start, end) band contains it; 1.0 belongs to the last page.
      return Math.min(total, Math.floor(clamped * total) + 1);
    }

    const fragment = PAGE_FRAGMENT.exec(target.trim());
    if (fragment) {
      const page = Number(fragment[1]);
      return page >= 1 && page <= total ? page : null;
    }
    return this.#resolveNamedDestination(document, target);
  }

  /** The `relocate` payload for a page, without navigating there. */
  relocationAt(page: number): Relocation {
    const document = this.#requireDocument("relocationAt");
    const total = document.numPages;
    return {
      page,
      fraction: total === 0 ? 0 : (page - 1) / total,
      section: { current: page - 1, total },
      // A PDF's "locations" are exactly its pages, so the estimate is exact.
      totalEstimate: total,
    };
  }

  /**
   * Navigate. Unresolvable locators throw rather than silently landing on page
   * 1: a stored position that no longer exists is a bug the caller should see.
   */
  async goTo(target: Locator): Promise<void> {
    const page = await this.resolvePage(target);
    if (page === null) {
      throw new EngineError(`goTo: cannot resolve ${JSON.stringify(target)}`);
    }
    this.#setPage(page);
  }

  next(): void {
    if (this.#document) this.#setPage(this.#page + 1);
  }

  prev(): void {
    if (this.#document) this.#setPage(this.#page - 1);
  }

  setFlow(flow: Flow): void {
    this.#flow = flow;
  }

  setAppearance(appearance: Appearance): void {
    this.#appearance = { ...this.#appearance, ...appearance };
  }

  /**
   * Full-text search over the document's extracted text (SPEC §5.1, §13 M1).
   *
   * A PDF has no CFIs, which is why `SearchResult.locator` is the `Locator`
   * union: hits come back as `{page}` and feed straight into `goTo`, exactly as
   * `Relocation` already reports PDF positions.
   *
   * The matcher is foliate-js's pure-string `search` (see `src/search.ts`), so
   * case/diacritic/whole-word behaviour is identical to the EPUB side; only the
   * text extraction differs. Each page is searched as a single joined string,
   * which keeps a hit's excerpt in page context and sidesteps pdf.js's
   * arbitrary splitting of a line into text items.
   *
   * Lazy per page: pages are fetched and released as the iterator is pulled, so
   * searching a large PDF does not materialise the whole document's text.
   */
  async *search(
    query: string,
    options: SearchOptions = {},
  ): AsyncIterable<SearchResult> {
    const document = this.#requireDocument("search");
    if (query === "") return;

    const { search } = await import("foliate-js/search.js");
    const searchOptions = stringSearchOptions(options, this.#handle?.language);

    for (const index of searchRange(document.numPages, options)) {
      const page = await document.getPage(index + 1);
      let text: string;
      try {
        text = await pageText(page);
      } finally {
        // Page objects hold parsed operator lists; a search that walks the
        // whole document would otherwise keep every one of them alive.
        page.cleanup();
      }
      for (const { excerpt } of search([text], query, searchOptions)) {
        yield {
          locator: { page: index + 1 },
          sectionIndex: index,
          excerpt: toExcerpt(excerpt),
        };
      }
    }
  }

  /**
   * Recorded, not rendered: highlight overlays need the render layer, so this
   * keeps the annotation set so a later `attach()` can replay it.
   */
  addAnnotation(annotation: Annotation): void {
    this.#annotations.set(annotation.id, annotation.cfi);
  }

  removeAnnotation(id: string): void {
    this.#annotations.delete(id);
  }

  /** Annotation ids currently held, in insertion order. */
  get annotationIds(): readonly string[] {
    return [...this.#annotations.keys()];
  }

  on<K extends keyof EngineEventMap>(
    event: K,
    callback: (payload: EngineEventMap[K]) => void,
  ): Unsub {
    let set = this.#listeners.get(event);
    if (!set) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    const listener = callback as (payload: unknown) => void;
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** Dispatch to `on()` subscribers. Public so tests can drive the event path. */
  emit<K extends keyof EngineEventMap>(
    event: K,
    payload: EngineEventMap[K],
  ): void {
    for (const listener of this.#listeners.get(event) ?? []) listener(payload);
  }

  /**
   * Move to `page`, clamped, and announce it.
   *
   * Until the render layer exists the host *is* the position authority, so
   * relocation is emitted from navigation. Once pages are actually painted,
   * this should follow what is on screen instead — as `FoliateHost` already
   * does — so a partially-visible page reports honestly.
   */
  #setPage(page: number): void {
    const total = this.pageCount;
    const next = Math.min(Math.max(page, 1), Math.max(total, 1));
    if (next === this.#page) return;
    this.#page = next;
    this.emit("relocate", this.relocationAt(next));
  }

  #requireDocument(operation: string): PDFDocumentProxy {
    const document = this.#document;
    if (!document) throw new EngineNotReadyError(operation);
    return document;
  }

  async #resolveNamedDestination(
    document: PDFDocumentProxy,
    name: string,
  ): Promise<number | null> {
    try {
      const destination = (await document.getDestination(
        name,
      )) as DestinationArray | null;
      if (!destination) return null;
      return await this.#destinationPage(document, destination);
    } catch {
      return null;
    }
  }

  /** Explicit destinations start with either a page ref or a page index. */
  async #destinationPage(
    document: PDFDocumentProxy,
    destination: DestinationArray,
  ): Promise<number | null> {
    const target = destination[0];
    // Remote/embedded destinations use a plain 0-based page index.
    if (typeof target === "number") {
      return target >= 0 && target < document.numPages ? target + 1 : null;
    }
    if (typeof target !== "object" || target === null) return null;
    try {
      return (await document.getPageIndex(target as never)) + 1;
    } catch {
      return null;
    }
  }

  async #readOutline(document: PDFDocumentProxy): Promise<TocItem[]> {
    let outline: OutlineNode[] | null;
    try {
      outline = await document.getOutline();
    } catch {
      return [];
    }
    if (!outline) return [];

    const convert = async (nodes: OutlineNode[]): Promise<TocItem[]> => {
      const items: TocItem[] = [];
      for (const node of nodes) {
        const href = await this.#outlineHref(document, node);
        if (href === null) continue;
        items.push({
          label: node.title,
          href,
          subitems: await convert(node.items),
        });
      }
      return items;
    };
    return convert(outline);
  }

  /**
   * A TOC href is `#page=N` so that feeding it straight back to `goTo` works.
   * External links keep their URL: the UI decides whether to surface them, and
   * the engine never navigates one itself (SPEC §10.1).
   */
  async #outlineHref(
    document: PDFDocumentProxy,
    node: OutlineNode,
  ): Promise<string | null> {
    if (node.url) return node.url;
    const { dest } = node;
    if (typeof dest === "string") {
      const page = await this.#resolveNamedDestination(document, dest);
      return page === null ? null : pageHref(page);
    }
    if (Array.isArray(dest)) {
      const page = await this.#destinationPage(document, dest);
      return page === null ? null : pageHref(page);
    }
    return null;
  }
}
