/**
 * SPEC §5.2 sandbox enforcement for foliate-js's content iframes.
 *
 * foliate-js creates its content iframe inside the renderer and sets
 * `sandbox="allow-same-origin allow-scripts"` on it (paginator.js:234,
 * fixed-layout.js:87). We must end up with exactly `allow-same-origin`, without
 * forking the package.
 *
 * Two mechanisms are ruled out by construction:
 *
 *  - **MutationObserver.** Every foliate renderer mounts its iframe inside
 *    `attachShadow({ mode: 'closed' })` (paginator.js:421, fixed-layout.js:36),
 *    so no observer we can install ever sees the element.
 *  - **Any asynchronous fix-up.** An iframe's sandboxing flags are snapshotted
 *    synchronously when navigation starts — i.e. during `iframe.src = …`, which
 *    foliate does in the same task as the element's creation. A microtask-late
 *    correction would apply to the *next* navigation, not the one carrying book
 *    content.
 *
 * So enforcement happens at creation: while a book is attached we own
 * `document.createElement`, and every iframe it hands out is born with the
 * SPEC §5.2 sandbox and locked so foliate's own `setAttribute` cannot loosen it.
 * The lock also re-asserts the attribute on every `src`/`srcdoc` write, which
 * covers the navigation snapshot even if something mutated the `sandbox`
 * DOMTokenList directly.
 */

import { CONTENT_SANDBOX, isContentSandbox } from "./policy.js";

const XHTML_NS = "http://www.w3.org/1999/xhtml";

/** Own-property descriptors used for the per-iframe lock. */
const LOCKED = { configurable: false, enumerable: false, writable: false };

const hardened = new WeakSet<Element>();

function isIframe(element: Element): element is HTMLIFrameElement {
  return (
    element.localName === "iframe" &&
    (element.namespaceURI === XHTML_NS || element.namespaceURI === null)
  );
}

/** Resolve an accessor from the prototype chain (jsdom and browsers differ). */
function inheritedDescriptor(
  target: object,
  key: string,
): PropertyDescriptor | undefined {
  for (
    let proto = Object.getPrototypeOf(target) as object | null;
    proto !== null;
    proto = Object.getPrototypeOf(proto) as object | null
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    if (descriptor) return descriptor;
  }
  return undefined;
}

/**
 * Force `iframe`'s sandbox to {@link CONTENT_SANDBOX} and make that permanent.
 *
 * Idempotent, and safe to call on an iframe foliate has already configured.
 */
export function hardenIframe(iframe: HTMLIFrameElement): HTMLIFrameElement {
  if (hardened.has(iframe)) return iframe;
  hardened.add(iframe);

  const nativeSet = iframe.setAttribute.bind(iframe);
  const nativeRemove = iframe.removeAttribute.bind(iframe);
  const enforce = (): void => {
    if (!isContentSandbox(iframe.getAttribute("sandbox"))) {
      nativeSet("sandbox", CONTENT_SANDBOX);
    }
  };
  enforce();

  Object.defineProperty(iframe, "setAttribute", {
    ...LOCKED,
    value(name: string, value: string): void {
      if (name.toLowerCase() === "sandbox") {
        // foliate-js asking for `allow-scripts`. Silently pinned instead.
        nativeSet("sandbox", CONTENT_SANDBOX);
        return;
      }
      // Any other attribute write may be the one that triggers navigation.
      enforce();
      nativeSet(name, value);
    },
  });

  Object.defineProperty(iframe, "removeAttribute", {
    ...LOCKED,
    value(name: string): void {
      if (name.toLowerCase() === "sandbox") {
        nativeSet("sandbox", CONTENT_SANDBOX);
        return;
      }
      nativeRemove(name);
    },
  });

  for (const key of ["src", "srcdoc"]) {
    const descriptor = inheritedDescriptor(iframe, key);
    const get = descriptor?.get;
    const set = descriptor?.set;
    if (!get || !set) continue;
    Object.defineProperty(iframe, key, {
      configurable: false,
      enumerable: false,
      get(): unknown {
        return get.call(iframe) as unknown;
      },
      set(value: unknown): void {
        enforce();
        set.call(iframe, value);
      },
    });
  }

  return iframe;
}

interface GuardState {
  refs: number;
  restore(): void;
}

const guards = new WeakMap<Document, GuardState>();

function patch(document: Document): GuardState {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const nativeCreate = document.createElement.bind(document);
  const nativeCreateNS = document.createElementNS.bind(document);

  const define = (key: string, value: unknown): void => {
    previous.set(key, Object.getOwnPropertyDescriptor(document, key));
    Object.defineProperty(document, key, {
      configurable: true,
      enumerable: false,
      writable: true,
      value,
    });
  };

  define("createElement", (tagName: string, options?: ElementCreationOptions) =>
    guardCreated(nativeCreate(tagName, options)),
  );
  define(
    "createElementNS",
    (
      namespace: string | null,
      name: string,
      options?: ElementCreationOptions,
    ) => guardCreated(nativeCreateNS(namespace, name, options) as Element),
  );

  return {
    refs: 0,
    restore() {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(document, key, descriptor);
        else Reflect.deleteProperty(document, key);
      }
    },
  };
}

function guardCreated(element: Element): Element {
  return isIframe(element) ? hardenIframe(element) : element;
}

/**
 * Take ownership of iframe creation in `document` for as long as book content
 * is rendered there. Reference-counted, so several attached hosts (or several
 * documents) compose; the returned disposer releases exactly one hold.
 */
export function installSandboxGuard(document: Document): () => void {
  let state = guards.get(document);
  if (!state) {
    state = patch(document);
    guards.set(document, state);
  }
  state.refs += 1;

  let released = false;
  const held = state;
  return () => {
    if (released) return;
    released = true;
    held.refs -= 1;
    if (held.refs > 0) return;
    guards.delete(document);
    held.restore();
  };
}

/** True while `document`'s iframe creation is guarded. Used by tests. */
export function isSandboxGuarded(document: Document): boolean {
  return guards.has(document);
}

/**
 * Every iframe under `root` (light DOM only — foliate's own renderer roots are
 * closed) whose sandbox is not exactly {@link CONTENT_SANDBOX}. Empty is the
 * only acceptable result; exported for audits and tests.
 */
export function findUnsandboxedIframes(root: ParentNode): HTMLIFrameElement[] {
  const found: HTMLIFrameElement[] = [];
  for (const element of root.querySelectorAll("iframe")) {
    if (!isContentSandbox(element.getAttribute("sandbox"))) found.push(element);
  }
  return found;
}
