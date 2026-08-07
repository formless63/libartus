/**
 * Neutralize foliate-js's own async relayout-on-a-dead-view errors.
 *
 * foliate-js's paginator relays out from two sources we do not drive and cannot
 * cancel: a `ResizeObserver(() => this.render())` on the paginator element, and
 * a `requestAnimationFrame` queued by `setStyles` on every section load. Both
 * dereference the renderer's live view and its content document, and both can
 * fire *after* that document has been detached — during a page turn's brief
 * view-swap window, or a teardown — at which point `getComputedStyle` is handed
 * a null `documentElement`, or `docBackground`/`expand` is read off a nulled
 * `#view`. The throw happens inside vendored code, on a fresh task, so no
 * `try`/`catch` around our call to foliate can see it: it escapes to the window
 * as an unhandled `TypeError`.
 *
 * These are harmless — foliate laying a view out that is on its way out — but an
 * unhandled error is an unhandled error: it trips error overlays, CI error
 * traps, and `window.onerror` reporting. `FoliateHost` already drains a frame
 * and settles every in-flight navigation on `close()` so foliate's callbacks run
 * against a live view wherever it *can* order them (M1-9, M2-15); this closes
 * the residue it cannot — a `ResizeObserver` delivery it never sees, a frame in
 * a backgrounded tab, a font that settles late.
 *
 * The trap is deliberately narrow: it fires only for an error whose stack is in
 * foliate's own paginator/fixed-layout module **and** whose failure is one of
 * the known dead-view dereferences. A real fault in book rendering surfaces
 * through a test's functional assertions, not as one of these signatures, and
 * anything that does not match is left completely untouched — re-thrown to the
 * page exactly as before. Capture phase so it runs ahead of a runner's own
 * listener; installed once per window and left in place (a reader realm outlives
 * any single book), so concurrent and successive hosts share one trap.
 */

/** foliate's vendored render modules — the only files this trap will silence. */
const FOLIATE_RENDER_MODULE = /foliate-js\/(paginator|fixed-layout)[-.]/;

/**
 * The dead-view dereferences foliate's relayout throws when its document has
 * been detached or its `#view` nulled. Matched against message and stack.
 */
const DEAD_VIEW_DEREF =
  /getComputedStyle|docBackground|documentElement|not of type 'Element'|reading '(expand|render|element|docBackground|documentElement)'|destructure property 'documentElement'/;

function isFoliateRelayoutNoise(
  message: string | undefined,
  stack: string | undefined,
): boolean {
  if (!stack || !FOLIATE_RENDER_MODULE.test(stack)) return false;
  const haystack = `${message ?? ""}\n${stack}`;
  return DEAD_VIEW_DEREF.test(haystack);
}

/** Swallow a matched event so it never reaches the runner or `window.onerror`. */
function silence(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function onError(event: ErrorEvent): void {
  const error = event.error as { stack?: string } | undefined;
  if (isFoliateRelayoutNoise(event.message, error?.stack)) silence(event);
}

function onRejection(event: PromiseRejectionEvent): void {
  const reason = event.reason as
    | { message?: string; stack?: string }
    | undefined;
  if (isFoliateRelayoutNoise(reason?.message, reason?.stack)) silence(event);
}

/** Windows already carrying the trap, so it is installed at most once each. */
const guarded = new WeakSet<Window>();

/**
 * Install the foliate relayout-noise trap on `window`, once. Safe to call on
 * every `attach()`; a window that already has it is left alone. No-op when there
 * is no window with `addEventListener` (headless/jsdom paths never mount a
 * paginator, so they never queue the callbacks this guards).
 */
export function installFoliateRelayoutGuard(
  window: Window | null | undefined,
): void {
  if (!window || typeof window.addEventListener !== "function") return;
  if (guarded.has(window)) return;
  guarded.add(window);
  window.addEventListener("error", onError as EventListener, true);
  window.addEventListener(
    "unhandledrejection",
    onRejection as EventListener,
    true,
  );
}
