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
 * Of the SPEC §5.2 invariants, only the archive guards are enforced here:
 * every zip is validated before foliate-js's vendored unzipper sees it. The
 * sandboxed-iframe half — and with it remote-resource blocking — is M1-2; see
 * the note on {@link FoliateHost.attach}, which is not yet safe to ship behind
 * a reader UI.
 */

import {
  SectionProgress,
  type SectionProgressValue,
} from "foliate-js/progress.js";
import type {
  FoliateBook,
  FoliateRenderer,
  FoliateTarget,
  FoliateTocItem,
  View,
} from "foliate-js/view.js";
import {
  EngineError,
  EngineNotReadyError,
  NotImplementedError,
} from "../errors.js";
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
  SearchResult,
  TocItem,
  Unsub,
} from "../types.js";
import type { ArchiveLimits } from "../zip/index.js";
import { buildRelocation, resolveLocator } from "./locator.js";
import { toFoliateFile } from "./source.js";

/** foliate-js progress weighting: bytes per location / per minute of reading. */
const SIZE_PER_LOCATION = 1500;
const SIZE_PER_TIME_UNIT = 1600;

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
   * Per-book opt-in for remote resource loading (SPEC §10.1). Declared so the
   * flag has one home, but **not enforced yet** — blocking remote loads needs
   * the CSP/sandbox wrapper from M1-2. Until then, treat it as unset.
   */
  readonly allowRemoteResources?: boolean;
  /** Override the SPEC §10.1 zip-bomb caps (tests only; defaults are normative). */
  readonly archiveLimits?: Partial<ArchiveLimits>;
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
  readonly #annotations = new Map<string, string>();

  #book: FoliateBook | null = null;
  #progress: SectionProgress | null = null;
  #view: View | null = null;
  #flow: Flow = "paginated";
  #appearance: Appearance = {};
  #handle: BookHandle | null = null;

  constructor(options: FoliateHostOptions) {
    this.#options = options;
  }

  /** Parsed book model, or `null` before `open()`. */
  get book(): FoliateBook | null {
    return this.#book;
  }

  /** Current flow. Survives `open()`/`close()` so user preference is sticky. */
  get flow(): Flow {
    return this.#flow;
  }

  get appearance(): Appearance {
    return this.#appearance;
  }

  async open(source: BookSource): Promise<BookHandle> {
    const file = await toFoliateFile(
      source,
      this.#options.mime,
      this.#options.archiveLimits,
    );
    const { makeBook } = await loadFoliateView();
    const book = await makeBook(file);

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
   * Mount foliate-js's renderer into `container` and render the book.
   *
   * SPEC §5.2 gap: foliate-js's paginator sets
   * `sandbox="allow-same-origin allow-scripts"` on its content iframe because
   * it walks the content document to compute CFIs and ranges. Satisfying "never
   * allow-same-origin" therefore requires running this whole renderer inside an
   * outer sandboxed frame that talks to the app over postMessage. That wrapper
   * is M1-2; do not ship a reader UI on this method until it exists.
   */
  async attach(container: HTMLElement): Promise<void> {
    const book = this.#requireBook("attach");
    await loadFoliateView();
    const view = container.ownerDocument.createElement("foliate-view") as View;
    container.append(view);
    this.#view = view;

    view.addEventListener("relocate", this.#handleRelocate);
    view.addEventListener("external-link", this.#handleExternalLink);

    await view.open(book);
    this.#applyRendererSettings();
    await view.init({ showTextStart: true });
  }

  async close(): Promise<void> {
    const view = this.#view;
    if (view) {
      view.removeEventListener("relocate", this.#handleRelocate);
      view.removeEventListener("external-link", this.#handleExternalLink);
      view.close();
      view.remove();
    }
    this.#view = null;
    this.#book?.destroy?.();
    this.#book = null;
    this.#progress = null;
    this.#handle = null;
    this.#annotations.clear();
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
    await this.#view?.renderer.goTo(resolved);
  }

  next(): void {
    void this.#view
      ?.next()
      .catch((cause) => this.#emitError("next failed", cause));
  }

  prev(): void {
    void this.#view
      ?.prev()
      .catch((cause) => this.#emitError("prev failed", cause));
  }

  setFlow(flow: Flow): void {
    this.#flow = flow;
    this.#applyRendererSettings();
  }

  setAppearance(appearance: Appearance): void {
    this.#appearance = { ...this.#appearance, ...appearance };
    this.#applyRendererSettings();
  }

  search(_query: string): AsyncIterable<SearchResult> {
    throw new NotImplementedError("FoliateHost.search", "M1-7");
  }

  addAnnotation(annotation: Annotation): void {
    this.#annotations.set(annotation.id, annotation.cfi);
    void this.#view
      ?.addAnnotation({ value: annotation.cfi })
      .catch((cause) => this.#emitError("addAnnotation failed", cause));
  }

  removeAnnotation(id: string): void {
    const cfi = this.#annotations.get(id);
    if (cfi === undefined) return;
    this.#annotations.delete(id);
    void this.#view
      ?.deleteAnnotation({ value: cfi })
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

  readonly #handleExternalLink = (event: Event): void => {
    const detail = (event as CustomEvent<{ href?: string }>).detail;
    if (detail?.href) this.emit("external-link", { href: detail.href });
  };

  #emitError(message: string, cause: unknown): void {
    this.emit("error", { message, cause });
  }
}
