/**
 * M2-15 — teardown must not strand foliate's post-load frame work.
 *
 * foliate-js's paginator queues a background-repaint frame on every section
 * load (`setStyles` → `requestAnimationFrame(() => …#replaceBackground…)`,
 * paginator.js:1147) that dereferences the renderer's live view and content
 * document. `FoliateHost.close()` drains one frame before it destroys the view,
 * which fences a load that has already settled — but a navigation still *in
 * flight* at close time queues that frame *after* the drain, so it runs against
 * a view `close()` has nulled or a document mid-navigation. It surfaces async,
 * outside any `try`/`catch`, as either a read off a null view or
 * `getComputedStyle` on a detached/absent node — exactly the CI flake this
 * guards. The fix (foliate-host.ts `#settleNavigation`) waits for the in-flight
 * load first, so the frame it queues is back inside the drain's reach.
 *
 * The oracle is a window-level error trap: paginator runs in the host realm, so
 * a surviving callback throws there. The trap is scoped to foliate's own file
 * and only fails on *its* noise; anything else is re-surfaced untouched. A
 * functional check rides along so a regression can't pass by simply never
 * rendering.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FoliateHost } from "../../src/foliate/foliate-host.js";
import { EPUB_MIME, minimalEpubBytes } from "./support/fixtures.js";

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Errors thrown from foliate's paginator during a run, if any. Matched by
 * filename/stack: Vite pre-bundles `foliate-js/paginator.js` into a
 * `deps/paginator-<hash>.js` chunk, so the source name never appears — but
 * "paginator" is foliate's alone in this tree, so it stays specific.
 */
const foliateErrors: string[] = [];
const mentionsPaginator = (...parts: (string | undefined)[]): boolean =>
  parts.some((part) => /\bpaginator[-.]/.test(part ?? ""));

function onError(event: ErrorEvent): void {
  if (mentionsPaginator(event.filename, event.error?.stack)) {
    foliateErrors.push(event.message);
  }
}
function onRejection(event: PromiseRejectionEvent): void {
  const reason = event.reason as { stack?: string } | undefined;
  if (mentionsPaginator(reason?.stack))
    foliateErrors.push(String(event.reason));
}

// Capture phase, so this trap sees the error ahead of any runner-installed
// handler that might stop its propagation.
beforeEach(() => {
  foliateErrors.length = 0;
  window.addEventListener("error", onError, true);
  window.addEventListener("unhandledrejection", onRejection, true);
});
afterEach(() => {
  window.removeEventListener("error", onError, true);
  window.removeEventListener("unhandledrejection", onRejection, true);
});

describe("SPEC §5.1 — teardown during an in-flight section load", () => {
  it("strands no foliate frame callback when closed mid-navigation", async () => {
    const bytes = await minimalEpubBytes();
    let rendered = 0;

    // Close across the whole in-flight-load window: `i % 14` ms walks teardown
    // from "before the load event" to "after it, mid-relayout". Pre-fix this
    // stranded ~one paginator frame every few iterations.
    for (let i = 0; i < 40; i++) {
      const container = document.createElement("div");
      container.style.cssText = "width:620px;height:800px;position:relative;";
      document.body.append(container);

      const host = new FoliateHost({ mime: EPUB_MIME });
      await host.open(bytes);
      await host.attach(container);
      // The first section really did render — the regression can't hide behind
      // an empty view.
      if (host.contentDocument?.body.textContent?.includes("[1.1]")) rendered++;

      // Force a ch1 -> ch2 load and DO NOT await it: the iframe is mid-load
      // when close() lands.
      void host.goTo({ fraction: 0.99 }).catch(() => {});
      await wait(i % 14);
      await host.close();

      // Teardown is complete and idempotent-clean.
      expect(host.contentDocument).toBeNull();
      container.remove();
    }

    // Let any callback that outlived a close() fire and be trapped.
    await wait(400);

    expect(rendered).toBe(40);
    expect(foliateErrors).toEqual([]);
  }, 60000);
});
