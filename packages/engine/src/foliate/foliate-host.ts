/**
 * FoliateHost — EPUB/MOBI/AZW3/CBZ/FB2 implementation of `EngineHost`
 * (SPEC §5.1), backed by foliate-js.
 *
 * Split deliberately in two:
 *  - a **book layer** (open, metadata, CFI generation/resolution, relocation
 *    payloads) that needs a DOM but no layout, and is fully unit-testable;
 *  - a **render layer** (`attach`) that mounts foliate-js's `<foliate-view>`
 *    and needs a real layout engine.
 *
 * All four SPEC §5.2 invariants are enforced here: archives are inflated under
 * the §10.1 guards and re-encoded stored, so foliate-js's vendored unzipper is
 * handed something with nothing left to inflate (`open`), section documents
 * are re-published as policy-carrying `blob:` URLs (`open`, via
 * {@link guardBookResources}), and the content iframe is pinned to
 * `sandbox="allow-same-origin"` (`attach`, via {@link installSandboxGuard}).
 * `test/sandbox.tripwire.test.ts` fails the build if any of that drifts.
 */

import { makeComicBook } from "foliate-js/comic-book.js";
import { Overlayer } from "foliate-js/overlayer.js";
import {
  SectionProgress,
  type SectionProgressValue,
} from "foliate-js/progress.js";
import type {
  DrawAnnotationDetail,
  FoliateBook,
  FoliateRenderer,
  FoliateTarget,
  FoliateTocItem,
  View,
} from "foliate-js/view.js";
import { EngineError, EngineNotReadyError } from "../errors.js";
import { highlightColor } from "../highlight.js";
import { guardBookResources, installSandboxGuard } from "../sandbox/index.js";
import { matcherOptions, searchRange, toExcerpt } from "../search.js";
import type {
  Annotation,
  Appearance,
  BookHandle,
  BookSource,
  EngineEventMap,
  EngineHost,
  Flow,
  Locator,
  PageProvider,
  Relocation,
  SearchOptions,
  SearchResult,
  TocItem,
  Unsub,
} from "../types.js";
import type { ArchiveLimits } from "../zip/index.js";
import { buildRelocation, cfiFor, resolveLocator } from "./locator.js";
import { providerComicLoader } from "./page-provider.js";
import { isPageProvider, toFoliateFile } from "./source.js";

/** foliate-js progress weighting: bytes per location / per minute of reading. */
const SIZE_PER_LOCATION = 1500;
const SIZE_PER_TIME_UNIT = 1600;

/** Upper bound on {@link drainAnimationFrame}; a hidden tab never paints. */
const FRAME_DRAIN_TIMEOUT_MS = 100;

/**
 * Upper bound on {@link FoliateHost.close} waiting for an in-flight navigation.
 *
 * Long enough for a local blob: section to load and lay out, short enough that
 * a wedged load cannot hang teardown. A slow load that overruns this is torn
 * down anyway — the drain that follows still fences the common case.
 */
const NAVIGATION_SETTLE_TIMEOUT_MS = 2000;

/**
 * Wait for one animation frame in `window`, or give up.
 *
 * Every section load leaves work queued in foliate-js's paginator that it will
 * run on the next frame (`setStyles` → `requestAnimationFrame(() =>
 * this.#replaceBackground(this.#view.docBackground, …))`, paginator.js:1147),
 * and that callback dereferences the very field `destroy()` nulls out. Tearing
 * a reader down inside that window therefore throws from foliate's own frame
 * callback — asynchronously, so no `try`/`catch` around `close()` can see it,
 * and in an app it surfaces as an unhandled `TypeError` on every close-soon-
 * after-open (route change, reopening a book, closing during a page turn).
 *
 * Letting the queued frame run before teardown is the whole fix: callbacks run
 * in registration order, so once ours fires foliate's has already completed
 * against a live view. Bounded by a timer so a backgrounded tab cannot hang
 * `close()`, and skipped entirely where there is no frame loop (jsdom).
 */
function drainAnimationFrame(window: Window | null | undefined): Promise<void> {
  const request = window?.requestAnimationFrame;
  if (!window || typeof request !== "function") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, FRAME_DRAIN_TIMEOUT_MS);
    request.call(window, () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

/** Shape of foliate-js's `relocate` CustomEvent detail. */
interface FoliateRelocation extends SectionProgressValue {
  readonly cfi?: string;
  readonly range?: Range;
}

export interface FoliateHostOptions {
  /** MIME type `createEngine()` dispatched on. Drives foliate-js's own sniffing. */
  readonly mime: string;
  /** Element the renderer mounts into. Omit for headless/metadata-only use. */
  readonly container?: HTMLElement;
  /**
   * Per-book opt-in for remote resource loading (SPEC §5.2, §10.1). Off by
   * default; when set, the injected CSP relaxes `img`/`media`/`font` to
   * `https:` and nothing else.
   */
  readonly allowRemoteResources?: boolean;
  /** Override the SPEC §10.1 zip-bomb caps (tests only; defaults are normative). */
  readonly archiveLimits?: Partial<ArchiveLimits>;
  /**
   * Per-page byte cap for the streamed-comic path (SPEC §6.4). A fetched page
   * over this size is refused before it is rendered. Defaults to
   * {@link DEFAULT_MAX_PAGE_BYTES}.
   */
  readonly maxPageBytes?: number;
}

/** view.js registers `<foliate-view>` on evaluation, so it must load lazily. */
let viewModule: Promise<typeof import("foliate-js/view.js")> | null = null;
function loadFoliateView(): Promise<typeof import("foliate-js/view.js")> {
  viewModule ??= import("foliate-js/view.js");
  return viewModule;
}

function firstString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstString(item);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof value === "object" && value !== null && "name" in value) {
    return firstString((value as { name?: unknown }).name);
  }
  return null;
}

function toTocItems(
  items: readonly FoliateTocItem[] | null | undefined,
): TocItem[] {
  return (items ?? []).map((item) => ({
    label: item.label,
    href: item.href,
    subitems: toTocItems(item.subitems),
  }));
}

export class FoliateHost implements EngineHost {
  readonly #options: FoliateHostOptions;
  readonly #listeners = new Map<string, Set<(payload: unknown) => void>>();
  /** Stored by id, in insertion order; replayed onto every new overlay. */
  readonly #annotations = new Map<string, Annotation>();

  #book: FoliateBook | null = null;
  #progress: SectionProgress | null = null;
  #view: View | null = null;
  #flow: Flow = "paginated";
  #appearance: Appearance = {};
  #handle: BookHandle | null = null;
  #releaseResourceGuard: (() => void) | null = null;
  #releaseSandboxGuard: (() => void) | null = null;
  /**
   * The most recent navigation still potentially in flight. `close()` waits on
   * it so foliate's post-load frame work runs against a live view, not one it
   * is about to null (see {@link drainAnimationFrame}, {@link close}).
   */
  #navigation: Promise<unknown> = Promise.resolve();

  constructor(options: FoliateHostOptions) {
    this.#options = options;
  }

  /** Parsed book model, or `null` before `open()`. */
  get book(): FoliateBook | null {
    return this.#book;
  }

  /**
   * The content document currently rendered in the sandboxed iframe, or `null`
   * when nothing is attached.
   *
   * foliate-js mounts its renderer in a **closed** shadow root, so this is the
   * only handle the host side has on rendered content — and it is the one the
   * SPEC §5.2 tripwire needs, since `document.defaultView.frameElement` walks
   * back out to the iframe element itself (same-origin, by design). It is also
   * where the annotation overlay's rectangles are measured from.
   */
  get contentDocument(): Document | null {
    return this.#view?.renderer.getContents()[0]?.doc ?? null;
  }

  /**
   * The overlay `<svg>` covering the rendered section, or `null` when nothing
   * is attached. Painted highlights are its children.
   *
   * It lives in the *host* document, not the book's: foliate's renderer appends
   * it as a sibling of the content iframe and positions it over the frame, so
   * the highlight layer is never subject to the book's CSP and no element the
   * app creates is ever inserted into a book document. Exposed because the
   * renderer's shadow root is closed, so this is the only handle on it.
   */
  get overlayElement(): SVGSVGElement | null {
    return this.#view?.renderer.getContents()[0]?.overlayer?.element ?? null;
  }

  /** Annotation ids currently held, in insertion order. */
  get annotationIds(): readonly string[] {
    return [...this.#annotations.keys()];
  }

  /** Current flow. Survives `open()`/`close()` so user preference is sticky. */
  get flow(): Flow {
    return this.#flow;
  }

  get appearance(): Appearance {
    return this.#appearance;
  }

  async open(source: BookSource): Promise<BookHandle> {
    // A streamed comic (SPEC §6.4) has no downloadable file; it is built into
    // the same fixed-layout comic book from a lazy page provider. Every other
    // source is read whole and handed to foliate's format sniffing.
    const book = isPageProvider(source)
      ? await this.#openPageProvider(source)
      : await this.#openFile(source);

    // SPEC §5.2: no renderer may see a section URL that has not been proven
    // blob:-delivered and given a CSP. Installed before the book is reachable.
    this.#releaseResourceGuard?.();
    this.#releaseResourceGuard = guardBookResources(book, {
      allowRemoteResources: this.#options.allowRemoteResources,
    });

    this.#book = book;
    this.#progress = new SectionProgress(
      book.sections.map((section) => ({
        size: section.size,
        linear: section.linear,
      })),
      SIZE_PER_LOCATION,
      SIZE_PER_TIME_UNIT,
    );

    const metadata = book.metadata ?? {};
    this.#handle = {
      identifier: metadata.identifier ?? null,
      title: metadata.title ?? null,
      author: firstString(metadata.author),
      language: firstString(metadata.language),
      sectionCount: book.sections.length,
      fixedLayout: book.rendition?.layout === "pre-paginated",
      toc: toTocItems(book.toc),
    };

    if (this.#options.container) await this.attach(this.#options.container);
    return this.#handle;
  }

  /**
   * Read a downloadable source into a foliate book: run the §10.1 archive
   * guards and re-encode (`toFoliateFile`), then let foliate sniff the format.
   */
  async #openFile(source: BookSource): Promise<FoliateBook> {
    const file = await toFoliateFile(
      source,
      this.#options.mime,
      this.#options.archiveLimits,
    );
    const { makeBook } = await loadFoliateView();
    return makeBook(file);
  }

  /**
   * Build a fixed-layout comic book over a lazy {@link PageProvider} (SPEC
   * §6.4). Nothing is fetched here: each page is pulled on first load, then
   * size-bounded and image-sniffed, and the following page is prefetched. The
   * resulting book is otherwise indistinguishable from a downloaded CBZ, so the
   * render, resource-guard, and progress layers are unchanged.
   */
  async #openPageProvider(provider: PageProvider): Promise<FoliateBook> {
    const loader = providerComicLoader(provider, {
      maxPageBytes: this.#options.maxPageBytes,
    });
    return makeComicBook(loader, { name: "comic.cbz" });
  }

  /**
   * Mount foliate-js's renderer into `container` and render the book.
   *
   * The sandbox guard is installed **synchronously, before anything else can
   * run** (SPEC §5.2): foliate's renderer creates its content iframe inside a
   * closed shadow root and navigates it in the same task, and an iframe's
   * sandboxing flags are snapshotted when navigation starts — so ownership of
   * `document.createElement` has to predate the first `await` here.
   * {@link close} releases it.
   */
  async attach(container: HTMLElement): Promise<void> {
    const book = this.#requireBook("attach");
    this.#releaseSandboxGuard?.();
    // foliate's renderer builds its iframe with the *module-global* document,
    // which is only usually the container's — guard both.
    const documents = new Set<Document>([container.ownerDocument]);
    const ambient: Document | undefined = globalThis.document;
    if (ambient) documents.add(ambient);
    const releases = [...documents].map(installSandboxGuard);
    this.#releaseSandboxGuard = () => {
      for (const release of releases) release();
    };

    await loadFoliateView();
    const view = container.ownerDocument.createElement("foliate-view") as View;
    container.append(view);
    this.#view = view;

    view.addEventListener("relocate", this.#handleRelocate);
    view.addEventListener("external-link", this.#handleExternalLink);
    // Without these two the annotation store is record-only: foliate resolves
    // and tracks annotations itself but paints nothing unless a `draw-annotation`
    // listener asks it to, and it re-populates a fresh overlay with search hits
    // only — stored highlights are the host's to replay (`create-overlay`).
    view.addEventListener("draw-annotation", this.#handleDrawAnnotation);
    view.addEventListener("create-overlay", this.#handleCreateOverlay);

    await view.open(book);
    this.#applyRendererSettings();
    await view.init({ showTextStart: true });
    // A reader that restored annotations before the renderer existed still gets
    // them: the first section's overlay is created during init(), and anything
    // added earlier is replayed by #handleCreateOverlay.
  }

  async close(): Promise<void> {
    const view = this.#view;
    this.#view = null;
    try {
      if (view) {
        view.removeEventListener("relocate", this.#handleRelocate);
        view.removeEventListener("external-link", this.#handleExternalLink);
        view.removeEventListener("draw-annotation", this.#handleDrawAnnotation);
        view.removeEventListener("create-overlay", this.#handleCreateOverlay);
        // A navigation still in flight has foliate mid-load: its `onLoad` will
        // queue a background-repaint frame (paginator.js `setStyles`) *after*
        // the drain below, which then dereferences the view/doc this teardown
        // nulls — surfacing async as `getComputedStyle` on a detached node or a
        // read off a null view. Letting the load finish against the live view
        // first moves that frame ahead of the drain, which then catches it.
        await this.#settleNavigation(view.ownerDocument.defaultView);
        await drainAnimationFrame(view.ownerDocument.defaultView);
        view.close();
        view.remove();
      }
    } catch (cause) {
      // A renderer that failed to mount must not strand the sandbox guard on
      // the host document; report and carry on tearing down.
      this.#emitError("close: renderer teardown failed", cause);
    }
    this.#releaseSandboxGuard?.();
    this.#releaseSandboxGuard = null;
    this.#releaseResourceGuard?.();
    this.#releaseResourceGuard = null;
    this.#book?.destroy?.();
    this.#book = null;
    this.#progress = null;
    this.#handle = null;
    this.#annotations.clear();
    this.#navigation = Promise.resolve();
  }

  /**
   * Wait for the last-issued navigation to settle, bounded so a wedged load
   * cannot hang {@link close}. Rejections are irrelevant here — `next`/`prev`
   * already report them and the caller of a failed `goTo` already saw it; all
   * teardown needs is for foliate to be done touching the live view.
   */
  async #settleNavigation(window: Window | null | undefined): Promise<void> {
    const pending = this.#navigation.catch(() => {});
    const setTimer = window?.setTimeout ?? globalThis.setTimeout;
    await Promise.race([
      pending,
      new Promise<void>((resolve) => {
        setTimer.call(
          window ?? globalThis,
          resolve,
          NAVIGATION_SETTLE_TIMEOUT_MS,
        );
      }),
    ]);
  }

  /**
   * Resolve a locator to `{index, anchor}` without navigating. Shared with
   * {@link goTo}; exposed so stored positions can be validated (and tested)
   * without a renderer.
   */
  resolveLocator(target: Locator): FoliateTarget | null {
    return resolveLocator(
      this.#requireBook("resolveLocator"),
      target,
      this.#progress,
    );
  }

  /**
   * Build the `relocate` payload for a position, using the same `SectionProgress`
   * instance and the same CFI construction (`section.cfi` + `CFI.fromRange`)
   * that foliate-js's renderer uses. That equivalence is what lets the SPEC §13
   * CFI round-trip be asserted without a layout engine.
   */
  relocationAt(index: number, range?: Range, pageFraction = 0): Relocation {
    const book = this.#requireBook("relocationAt");
    return buildRelocation({
      book,
      progress: this.#progress,
      index,
      fractionInSection: 0,
      range,
      pageFraction,
      paged: book.rendition?.layout === "pre-paginated",
    });
  }

  /**
   * Navigate. Resolution happens here rather than inside foliate-js's `View` so
   * an unresolvable locator fails loudly; history is the UI reducer's job
   * (SPEC §5.4), so the renderer is driven directly.
   */
  async goTo(target: Locator): Promise<void> {
    const book = this.#requireBook("goTo");
    const resolved = resolveLocator(book, target, this.#progress);
    if (!resolved)
      throw new EngineError(`goTo: cannot resolve ${JSON.stringify(target)}`);
    const navigation = this.#view?.renderer.goTo(resolved);
    // Tracked for teardown even though the caller awaits: `close()` can land
    // while this navigation is still loading a section (route change mid-turn).
    this.#navigation = Promise.resolve(navigation).catch(() => {});
    await navigation;
  }

  next(): void {
    const navigation = this.#view
      ?.next()
      .catch((cause) => this.#emitError("next failed", cause));
    if (navigation) this.#navigation = navigation;
  }

  prev(): void {
    const navigation = this.#view
      ?.prev()
      .catch((cause) => this.#emitError("prev failed", cause));
    if (navigation) this.#navigation = navigation;
  }

  setFlow(flow: Flow): void {
    this.#flow = flow;
    this.#applyRendererSettings();
  }

  setAppearance(appearance: Appearance): void {
    this.#appearance = { ...this.#appearance, ...appearance };
    this.#applyRendererSettings();
  }

  /**
   * Full-text search over the book (SPEC §5.1, §13 M1).
   *
   * Runs on the **book layer**, not the renderer: each section is parsed with
   * `createDocument()` — a detached, never-rendered `DOMParser` document, with
   * no window, no scripts and no resource loads — walked for matches, and
   * dropped. So search works before `attach()`, works headlessly, does not
   * disturb the reading position, and never brings book markup near the host's
   * DOM as a string (SPEC §5.2/§10.1: `DOMParser` is neither `innerHTML` nor
   * `eval`, and the document it produces is inert).
   *
   * Lazy: results are yielded section by section as the iterator is pulled, so
   * a UI can stream hits and a caller that stops early stops the work. CFIs are
   * built by the same {@link cfiFor} the renderer's relocations use, which is
   * what makes `goTo(result.locator)` land on the hit. Formats with no
   * `createDocument` (CBZ pages are images) simply yield nothing.
   */
  async *search(
    query: string,
    options: SearchOptions = {},
  ): AsyncIterable<SearchResult> {
    const book = this.#requireBook("search");
    if (query === "") return;

    // Deferred so a reader that never searches never parses the matcher, and so
    // `text-walker.js`'s ambient-`document` use happens only once a DOM exists.
    const [{ searchMatcher }, { textWalker }] = await Promise.all([
      import("foliate-js/search.js"),
      import("foliate-js/text-walker.js"),
    ]);
    const match = searchMatcher(
      textWalker,
      matcherOptions(options, this.#handle?.language),
    );

    for (const index of searchRange(book.sections.length, options)) {
      const section = book.sections[index];
      if (!section?.createDocument) continue;
      const doc = await section.createDocument();
      for (const { range, excerpt } of match(doc, query)) {
        yield {
          locator: cfiFor(book, index, range),
          sectionIndex: index,
          excerpt: toExcerpt(excerpt),
        };
      }
    }
  }

  /**
   * Record a highlight and paint it.
   *
   * The record is the durable half — it outlives the section the highlight is
   * in, and {@link #handleCreateOverlay} replays it whenever a section's overlay
   * is (re)built, which is what keeps highlights alive across `next()`/`prev()`
   * and reopens. The `view.addAnnotation` call is the immediate half: it draws
   * now if the annotation's section is the one on screen, and is a no-op
   * otherwise.
   */
  addAnnotation(annotation: Annotation): void {
    this.#annotations.set(annotation.id, annotation);
    this.#drawAnnotation(annotation);
  }

  removeAnnotation(id: string): void {
    const annotation = this.#annotations.get(id);
    if (!annotation) return;
    this.#annotations.delete(id);
    void this.#view
      ?.deleteAnnotation({ value: annotation.cfi })
      .catch((cause) => this.#emitError("removeAnnotation failed", cause));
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

  #requireBook(operation: string): FoliateBook {
    const book = this.#book;
    if (!book) throw new EngineNotReadyError(operation);
    return book;
  }

  #applyRendererSettings(): void {
    const renderer: FoliateRenderer | undefined = this.#view?.renderer;
    if (!renderer) return;
    renderer.setAttribute("flow", this.#flow);
    const { gap, margin } = this.#appearance;
    if (gap !== undefined) renderer.setAttribute("gap", String(gap));
    if (margin !== undefined) renderer.setAttribute("margin", String(margin));
  }

  /**
   * foliate-js's `relocate` detail is already a `SectionProgress` result plus a
   * CFI, so this narrows it to the SPEC §5.1 shape rather than recomputing.
   */
  readonly #handleRelocate = (event: Event): void => {
    const detail = (event as CustomEvent<Partial<FoliateRelocation>>).detail;
    const book = this.#book;
    if (!book || !detail) return;
    this.emit("relocate", {
      cfi: detail.cfi,
      fraction: detail.fraction ?? 0,
      section: detail.section ?? { current: 0, total: book.sections.length },
      ...(detail.location ? { totalEstimate: detail.location.total } : {}),
      ...(book.rendition?.layout === "pre-paginated" && detail.section
        ? { page: detail.section.current + 1 }
        : {}),
    });
  };

  /**
   * Hand a stored annotation to the renderer. `color` rides along untouched by
   * foliate-js (it only reads `value`) and comes back on `draw-annotation`.
   */
  #drawAnnotation(annotation: Annotation): void {
    void this.#view
      ?.addAnnotation({ value: annotation.cfi, color: annotation.color })
      .catch((cause) => this.#emitError("addAnnotation failed", cause));
  }

  /**
   * Paint one highlight.
   *
   * `Overlayer.highlight` builds `<rect>`s with `createElementNS` and
   * `setAttribute` — no markup string is ever parsed, which is the SPEC §5.2
   * companion rule (§10.1) applied to drawing over book text. The only value
   * that crosses from stored data into the DOM is the colour, and
   * {@link highlightColor} has already reduced that to a literal CSS colour.
   */
  readonly #handleDrawAnnotation = (event: Event): void => {
    const detail = (event as CustomEvent<DrawAnnotationDetail>).detail;
    if (!detail) return;
    detail.draw(Overlayer.highlight, {
      color: highlightColor(detail.annotation.color),
    });
  };

  /**
   * Repopulate a freshly created overlay.
   *
   * foliate-js builds a new `Overlayer` on every section load and re-adds only
   * its own search results to it, so without this a highlight would vanish the
   * moment the reader turned past its section and never come back. Every stored
   * annotation is offered; the ones that resolve to another section find no
   * overlay there and are quietly skipped by foliate-js.
   *
   * Safe despite firing *before* the overlay is attached to the renderer:
   * `view.addAnnotation` awaits before it looks the overlay up, and foliate-js
   * finishes attaching synchronously — its own search-result replay relies on
   * the same ordering.
   */
  readonly #handleCreateOverlay = (): void => {
    for (const annotation of this.#annotations.values()) {
      this.#drawAnnotation(annotation);
    }
  };

  readonly #handleExternalLink = (event: Event): void => {
    const detail = (event as CustomEvent<{ href?: string }>).detail;
    if (detail?.href) this.emit("external-link", { href: detail.href });
  };

  #emitError(message: string, cause: unknown): void {
    this.emit("error", { message, cause });
  }
}
