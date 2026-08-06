/**
 * Driving a real `FoliateHost` render, and reading back where it ended up.
 *
 * Two things about the real renderer shape this helper, and neither shows up
 * under jsdom:
 *
 *  - **One navigation is several relocations.** foliate re-lays-out as content
 *    expands (fonts, `ResizeObserver`), and a section change emits the trailing
 *    blank page, the load, and the new position. Taking the *first* relocation
 *    after `next()` lands on an intermediate state; {@link Reader.perform} waits
 *    for the flurry to go quiet and returns the last one.
 *  - **Position is not readable off the screen.** foliate lays a whole section
 *    out in CSS columns inside an over-wide iframe and scrolls the container, so
 *    geometry inside the content document describes the section, not the page.
 *    The relocation CFI is a *range* CFI spanning exactly the rendered page, so
 *    resolving it against the live document is what "what is on screen" means
 *    here.
 */

import { FoliateHost } from "../../../src/foliate/foliate-host.js";
import type { Relocation } from "../../../src/types.js";
import { EPUB_MIME } from "./fixtures.js";

/** Viewport the tests paginate into. Fixed so page boundaries are stable. */
const VIEWPORT = { width: 620, height: 800 };

/** Poll interval while waiting for the renderer to settle. */
const POLL_MS = 40;

/**
 * Quiet period that counts as "settled".
 *
 * Must exceed foliate's own post-turn navigation lock (`#turnPage`'s
 * `await wait(100)`), which silently drops anything that arrives while held.
 * `EngineHost.next()/prev()` return `void` (SPEC §5.1) so there is nothing to
 * await — serialising nav belongs to the UI reducer (SPEC §5.4), and a test
 * driving the host directly has to respect the same lock.
 */
const QUIET_MS = 200;

/** Upper bound on a single navigation. */
const SETTLE_TIMEOUT_MS = 8000;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface Reader {
  readonly host: FoliateHost;
  readonly container: HTMLElement;
  /** Every relocation the host has emitted, oldest first. */
  readonly relocations: Relocation[];
  /** The most recent relocation. Throws before the first render. */
  last(): Relocation;
  /** Run `act`, wait for the renderer to settle, return the final relocation. */
  perform(act: () => void): Promise<Relocation>;
  /** `perform` around `next()`/`prev()`. */
  turn(direction: "next" | "prev"): Promise<Relocation>;
  dispose(): Promise<void>;
}

/** Open `bytes` and render them into a laid-out container. */
export async function openReader(
  bytes: Uint8Array<ArrayBuffer>,
  options: { mime?: string; allowRemoteResources?: boolean } = {},
): Promise<Reader> {
  const container = document.createElement("div");
  container.style.cssText = `width:${VIEWPORT.width}px;height:${VIEWPORT.height}px;position:relative;`;
  document.body.append(container);

  const host = new FoliateHost({
    mime: options.mime ?? EPUB_MIME,
    ...(options.allowRemoteResources === undefined
      ? {}
      : { allowRemoteResources: options.allowRemoteResources }),
  });
  const relocations: Relocation[] = [];
  host.on("relocate", (relocation) => relocations.push(relocation));

  await host.open(bytes);
  await host.attach(container);

  const last = (): Relocation => {
    const relocation = relocations.at(-1);
    if (!relocation) throw new Error("the renderer emitted no relocation");
    return relocation;
  };

  const perform = async (act: () => void): Promise<Relocation> => {
    const before = relocations.length;
    act();
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    let seen = before;
    let quiet = 0;
    while (Date.now() < deadline) {
      await wait(POLL_MS);
      if (relocations.length !== seen) {
        seen = relocations.length;
        quiet = 0;
        continue;
      }
      if (seen === before) continue;
      quiet += POLL_MS;
      if (quiet >= QUIET_MS) return last();
    }
    throw new Error("timed out waiting for the renderer to settle");
  };

  return {
    host,
    container,
    relocations,
    last,
    perform,
    turn: (direction) =>
      perform(() => {
        host[direction]();
      }),
    async dispose() {
      await host.close();
      container.remove();
    },
  };
}

/** The live content document, or a hard failure — every caller needs one. */
export function requireContentDocument(host: FoliateHost): Document {
  const doc = host.contentDocument;
  if (!doc) throw new Error("no content document is attached");
  return doc;
}

/** The iframe element hosting `doc`, reached back out through its window. */
export function contentFrame(doc: Document): HTMLIFrameElement {
  const frame = doc.defaultView?.frameElement;
  if (frame?.localName !== "iframe") {
    throw new Error("content document is not in an iframe");
  }
  return frame as HTMLIFrameElement;
}

/**
 * Resolve a CFI against the live content document, exactly as `goTo` would.
 *
 * The `instanceof` is deliberately against the *content window's* `Range`: the
 * iframe is a separate realm, so the host's own `Range` never matches anything
 * built inside the book document. Nothing in `src/` does a cross-realm
 * `instanceof` today, and nothing should start (SPEC §5.1 `SelectionInfo`).
 */
export function resolveRange(host: FoliateHost, cfi: string): Range {
  const target = host.resolveLocator(cfi);
  if (!target?.anchor) {
    throw new Error(`cfi did not resolve to an anchor: ${cfi}`);
  }
  const doc = requireContentDocument(host);
  const anchor = target.anchor(doc);
  const contentRealm = doc.defaultView as Window & typeof globalThis;
  if (!(anchor instanceof contentRealm.Range)) {
    throw new Error(`cfi did not resolve to a range: ${cfi}`);
  }
  return anchor;
}

/** Every `[section.paragraph]` marker in `text`, in order. */
export function markers(text: string): string[] {
  return [...text.matchAll(/\[\d+\.\d+\]/g)].map((match) => match[0]);
}

/**
 * The `[section.paragraph]` markers of every paragraph the page touches.
 *
 * Read per paragraph rather than off the range's own text: a page boundary
 * falls mid-paragraph, so the range starts *after* the marker of the paragraph
 * it opens in and `range.toString()` would silently drop it.
 */
export function markersOnPage(
  host: FoliateHost,
  relocation: Relocation,
): string[] {
  if (!relocation.cfi) throw new Error("relocation carried no CFI");
  const range = resolveRange(host, relocation.cfi);
  const found: string[] = [];
  for (const paragraph of requireContentDocument(host).querySelectorAll("p")) {
    if (!range.intersectsNode(paragraph)) continue;
    const [marker] = markers(paragraph.textContent ?? "");
    if (marker) found.push(marker);
  }
  return found;
}

/** `[3.12]` → `[3, 12]`, so page order can be compared numerically. */
export function markerOrder(marker: string): [number, number] {
  const [section = "0", paragraph = "0"] = marker.slice(1, -1).split(".");
  return [Number(section), Number(paragraph)];
}
