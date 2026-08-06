/**
 * Minimal DOM for headless engine tests.
 *
 * The root vitest config runs the `node` environment, so tests install jsdom
 * globals explicitly instead of switching environments. jsdom has no layout
 * engine — `getBoundingClientRect()` returns zeros — so this supports the
 * layout-free half of the engine (parsing, CFI generation/resolution, progress)
 * and nothing that requires real pagination.
 */

import { JSDOM, VirtualConsole } from "jsdom";

/** jsdom globals foliate-js touches. Node's own Blob/File/URL are left alone. */
const GLOBAL_KEYS = [
  "window",
  "document",
  "DOMParser",
  "XMLSerializer",
  "Node",
  "NodeFilter",
  // epub.js walks XML processing instructions when rewriting section hrefs.
  "ProcessingInstruction",
  "NodeList",
  "Range",
  "Element",
  "HTMLElement",
  "customElements",
  "CustomEvent",
  "Event",
  "EventTarget",
  "getComputedStyle",
  "MutationObserver",
  "XPathResult",
  "DOMException",
] as const;

export interface DomHandle {
  readonly dom: JSDOM;
  readonly window: JSDOM["window"];
  readonly document: Document;
  restore(): void;
}

/** Install jsdom globals; call `restore()` in an `afterAll` hook. */
export function installDom(): DomHandle {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://endpaper.test/",
    // Custom elements that fail to upgrade under jsdom (foliate's renderer)
    // are an expected condition here and are asserted on directly; forwarding
    // their stack traces to stderr just makes a green run look broken.
    virtualConsole: new VirtualConsole().forwardTo(console, {
      jsdomErrors: "none",
    }),
  });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const target = globalThis as unknown as Record<string, unknown>;

  const set = (key: string, value: unknown): void => {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    target[key] = value;
  };

  for (const key of GLOBAL_KEYS) {
    set(key, (dom.window as unknown as Record<string, unknown>)[key]);
  }
  // jsdom ships no ResizeObserver; foliate-js constructs one eagerly.
  set(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  // `matchMedia` is deliberately *not* stubbed: foliate's paginator evaluates
  // it in a field initialiser, so leaving it absent makes the custom-element
  // upgrade fail fast. Stub it and `attach()` instead hangs forever waiting for
  // an iframe load event jsdom will never fire.

  return {
    dom,
    window: dom.window,
    document: dom.window.document,
    restore() {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete target[key];
      }
      dom.window.close();
    },
  };
}
