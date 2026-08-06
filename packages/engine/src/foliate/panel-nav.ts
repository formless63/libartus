/**
 * Panel-aware navigation for the comic host — the engine half of SPEC §8's
 * panel mode ("advance = next panel else next page; long-press = toggle full
 * page"), built on the SPEC §5.3 panelizer.
 *
 * Framework-free and renderer-free: this controller owns only panel *state* and
 * *caching*. It never touches foliate-js or the DOM — the comic host injects a
 * {@link PanelPageSource} (encoded bytes per page), an {@link ImageDecoder}, a
 * `turnPage` callback that drives the host's own page-level `next`/`prev`, and
 * an `emit` sink that publishes to `on('panel', …)`. That keeps it unit-testable
 * headlessly (no jsdom, no foliate) and lets the UI consume only the emitted
 * {@link PanelRelocation} — a normalised rect to zoom to, plus current/total —
 * without running the panelizer or importing engine internals.
 *
 * Design for the UI consumer (the separate ui-dev task): the UI subscribes to
 * `panel`, applies a CSS transform to `rect`, and shows `panel`/`panelCount`.
 * It computes no geometry and never sees a pixel buffer.
 */

import {
  type ImageDataLike,
  type PanelizeOptions,
  type PanelizeResult,
  type PanelRect,
  panelCacheKey,
  panelize,
  type ReadingMode,
} from "../panelizer/index.js";
import type { EngineHost, PanelHost, PanelRelocation } from "../types.js";
import type { ImageDecoder } from "./decode-image.js";

export type { ImageDecoder } from "./decode-image.js";

/**
 * Narrow an {@link EngineHost} to a {@link PanelHost}. `createEngine` returns
 * the base contract; only the comic host adds panel navigation, so the UI tests
 * for it before entering panel mode.
 */
export function isPanelHost(host: EngineHost): host is EngineHost & PanelHost {
  return (
    typeof (host as Partial<PanelHost>).panelNext === "function" &&
    typeof (host as Partial<PanelHost>).enablePanelMode === "function"
  );
}

/** The whole page, as a single normalised rect. */
const FULL_PAGE_RECT: PanelRect = { x: 0, y: 0, width: 1, height: 1 };

/**
 * Encoded comic pages, indexed 0-based. The comic host implements this over
 * whichever path opened the book — a decoded CBZ archive or a streamed
 * {@link PageProvider} — so the navigator is identical for both.
 */
export interface PanelPageSource {
  /** Total comic pages (equal to the book's section count). */
  pageCount(): number;
  /** Encoded image bytes of page `index` (0-based). */
  pageBytes(index: number): Promise<Uint8Array>;
}

/** Everything the navigator needs from its host, injected so it stays pure. */
export interface PanelNavigatorDeps {
  readonly source: PanelPageSource;
  readonly decode: ImageDecoder;
  /**
   * Current reading direction, read fresh on every panelise so an RTL/appearance
   * change is honoured without rebuilding the navigator.
   */
  readonly mode: () => ReadingMode;
  /** Drive the host's page-level navigation across a page boundary. */
  readonly turnPage: (direction: 1 | -1) => void;
  /** Publish the current panel to `on('panel', …)` subscribers. */
  readonly emit: (payload: PanelRelocation) => void;
  /** Panelizer tunables; `mode` is supplied separately via {@link mode}. */
  readonly options?: Omit<PanelizeOptions, "mode">;
}

type Edge = "first" | "last";

/**
 * Panel-step state machine over a comic's pages.
 *
 * Panels for a page are computed lazily on first visit and cached under the
 * SPEC §5.3 §8 key shape (`sha256(imageBytes):ALGO_VERSION`), extended with the
 * reading mode since order is mode-dependent, so a re-visit — or a page that
 * repeats byte-for-byte — never re-decodes or re-detects.
 */
export class PanelNavigator {
  readonly #deps: PanelNavigatorDeps;
  /** Cache of results, keyed `${sha256(bytes):ALGO_VERSION}#${mode}`. */
  readonly #cache = new Map<string, Promise<PanelizeResult>>();

  #enabled = false;
  #fullPage = false;
  /** Current comic page (0-based), kept in step with the host's relocations. */
  #page = 0;
  /** Current panel within {@link #page} (0-based). */
  #panelIndex = 0;
  /** Which edge of the *next* page a pending page-turn should land on. */
  #pendingEdge: Edge | null = null;
  /**
   * Monotonic token: every async emit captures it and bails if superseded, so a
   * fast reader's stale panelise never clobbers a newer position.
   */
  #generation = 0;

  constructor(deps: PanelNavigatorDeps) {
    this.#deps = deps;
  }

  /** Whether panel mode is active (page-level nav is used when it is not). */
  get enabled(): boolean {
    return this.#enabled;
  }

  /** Whether full-page (skip-panels) mode is active. */
  get fullPage(): boolean {
    return this.#fullPage;
  }

  /** Turn panel mode on, landing on the current page's first panel. */
  async enable(): Promise<void> {
    this.#enabled = true;
    await this.#land("first");
  }

  /** Turn panel mode off. Page-level `next`/`prev` take over in the host. */
  disable(): void {
    this.#enabled = false;
  }

  /**
   * Toggle full-page mode. In full-page mode the emitted rect is the whole page
   * and `advance` turns the page; the current panel index is preserved so
   * turning it back off resumes where it left off.
   */
  async setFullPage(on: boolean): Promise<void> {
    if (on === this.#fullPage) return;
    this.#fullPage = on;
    if (this.#enabled) await this.#emitCurrent();
  }

  async toggleFullPage(): Promise<void> {
    await this.setFullPage(!this.#fullPage);
  }

  /**
   * Advance: next panel within the page, else the next page's first panel.
   * In full-page mode, always turns the page (SPEC §8).
   */
  async next(): Promise<void> {
    if (!this.#enabled) return;
    if (this.#fullPage) {
      this.#deps.turnPage(1);
      return;
    }
    const generation = ++this.#generation;
    const page = this.#page;
    const result = await this.panelsForPage(page);
    if (generation !== this.#generation) return;
    if (this.#panelIndex < result.panels.length - 1) {
      this.#panelIndex += 1;
      this.#deps.emit(this.#payload(page, this.#panelIndex, result));
    } else {
      // Past the last panel: hand off to the host's page turn, whose relocation
      // calls back into onPageSettled to land the next page's first panel.
      this.#pendingEdge = "first";
      this.#deps.turnPage(1);
    }
  }

  /**
   * Retreat: previous panel within the page, else the previous page's last
   * panel. In full-page mode, always turns the page back.
   */
  async prev(): Promise<void> {
    if (!this.#enabled) return;
    if (this.#fullPage) {
      this.#deps.turnPage(-1);
      return;
    }
    const generation = ++this.#generation;
    const page = this.#page;
    const result = await this.panelsForPage(page);
    if (generation !== this.#generation) return;
    if (this.#panelIndex > 0) {
      this.#panelIndex -= 1;
      this.#deps.emit(this.#payload(page, this.#panelIndex, result));
    } else {
      this.#pendingEdge = "last";
      this.#deps.turnPage(-1);
    }
  }

  /**
   * The host calls this from its `relocate` handler whenever a comic page
   * settles. It syncs the current page and, in panel mode, emits the landing
   * panel — the first panel for a forward turn or external navigation, the last
   * for a backward turn.
   */
  onPageSettled(pageIndex: number): Promise<void> {
    this.#page = pageIndex;
    if (!this.#enabled) return Promise.resolve();
    const edge = this.#pendingEdge ?? "first";
    this.#pendingEdge = null;
    return this.#land(edge);
  }

  /** Re-emit the current panel — used when the reading mode changes. */
  refresh(): Promise<void> {
    if (!this.#enabled) return Promise.resolve();
    return this.#emitCurrent();
  }

  /**
   * The current panel as a {@link PanelRelocation}, computing (and caching) the
   * page's panels if needed. Lets the UI paint an initial position without a
   * navigation event.
   */
  async panelsForCurrentPage(): Promise<PanelRelocation> {
    const page = this.#page;
    const result = await this.panelsForPage(page);
    return this.#payload(page, this.#panelIndex, result);
  }

  /**
   * Panelize page `index`, cached. The cache key is the SPEC §5.3 §8 shape over
   * the encoded bytes, suffixed with the reading mode (order is mode-dependent),
   * so the same bytes in the same mode are decoded and detected once.
   */
  panelsForPage(index: number): Promise<PanelizeResult> {
    return this.#deps.source.pageBytes(index).then(async (bytes) => {
      const key = `${await panelCacheKey(bytes)}#${this.#deps.mode()}`;
      const cached = this.#cache.get(key);
      if (cached) return cached;
      const pending = this.#detect(bytes);
      this.#cache.set(key, pending);
      // A failed decode must not poison the cache for a later retry.
      pending.catch(() => {
        if (this.#cache.get(key) === pending) this.#cache.delete(key);
      });
      return pending;
    });
  }

  async #detect(bytes: Uint8Array): Promise<PanelizeResult> {
    const image: ImageDataLike = await this.#deps.decode(bytes);
    return panelize(image, { ...this.#deps.options, mode: this.#deps.mode() });
  }

  /** Compute the current page's panels and land on `edge`. */
  async #land(edge: Edge): Promise<void> {
    const generation = ++this.#generation;
    const page = this.#page;
    const result = await this.panelsForPage(page);
    if (generation !== this.#generation) return;
    this.#panelIndex =
      edge === "first" ? 0 : Math.max(result.panels.length - 1, 0);
    this.#deps.emit(this.#payload(page, this.#panelIndex, result));
  }

  /** Re-emit the current page/panel without moving. */
  async #emitCurrent(): Promise<void> {
    const generation = ++this.#generation;
    const page = this.#page;
    const result = await this.panelsForPage(page);
    if (generation !== this.#generation) return;
    this.#deps.emit(this.#payload(page, this.#panelIndex, result));
  }

  #payload(
    page: number,
    panelIndex: number,
    result: PanelizeResult,
  ): PanelRelocation {
    const panels = result.panels;
    const count = Math.max(panels.length, 1);
    const index = Math.min(Math.max(panelIndex, 0), count - 1);
    const rect = this.#fullPage
      ? FULL_PAGE_RECT
      : (panels[index] ?? FULL_PAGE_RECT);
    return {
      page: page + 1,
      panel: index + 1,
      panelCount: count,
      rect,
      mode: result.mode,
      fullPage: this.#fullPage,
      fallback: result.fallback === "full-page",
    };
  }
}
