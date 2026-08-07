/**
 * M2-15b — no async continuation the host queued may outlive `close()`.
 *
 * M1-9 drained one animation frame on close; M2-15 awaited the in-flight
 * navigation first. Both fence foliate-js's own post-load frame work; neither
 * covers the panel navigator added afterwards (M4-4a, SPEC §8). `enablePanelMode`
 * and `panelNext` start an async panelise (image decode + panel detection) that,
 * on completion, calls back into the host — `emit('panel', …)`, and past a page
 * edge `turnPage` → `next()`/`prev()`. A `close()` landing while that decode is
 * in flight used to let the continuation run against a torn-down host: a panel
 * event pushed to listeners that already went away, a page turn driven into a
 * nulled renderer.
 *
 * The decode seam is injectable (`FoliateHostOptions.decodeImage`), so a slow
 * decoder pins the race open deterministically: the panelise cannot finish
 * before a prompt `close()` does. The oracle is strict — **zero** panel activity
 * of any kind after `close()` resolves.
 */

import { describe, expect, it } from "vitest";
import { decodeImageBitmap } from "../../src/foliate/decode-image.js";
import { FoliateHost } from "../../src/foliate/foliate-host.js";
import type { ImageDataLike } from "../../src/panelizer/index.js";
import { CBZ_MIME, syntheticPanelsCbzBytes } from "./support/fixtures.js";

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** A decoder that will not settle until well after a prompt `close()` has. */
function slowDecoder(
  delayMs: number,
): (bytes: Uint8Array) => Promise<ImageDataLike> {
  return async (bytes) => {
    await wait(delayMs);
    return decodeImageBitmap(bytes);
  };
}

function mkContainer(): HTMLElement {
  const container = document.createElement("div");
  container.style.cssText = "width:620px;height:800px;position:relative;";
  document.body.append(container);
  return container;
}

describe("SPEC §8 — panel navigation must not outlive teardown", () => {
  it("emits no panel after close(), across the whole decode window", async () => {
    const bytes = await syntheticPanelsCbzBytes();
    const decodeMs = 120;

    // Walk close() from before the decode starts to deep inside it.
    for (let i = 0; i < 8; i++) {
      const container = mkContainer();
      const host = new FoliateHost({
        mime: CBZ_MIME,
        container,
        decodeImage: slowDecoder(decodeMs),
      });

      const panels: unknown[] = [];
      const errors: unknown[] = [];
      host.on("panel", (payload) => panels.push(payload));
      host.on("error", (event) => errors.push(event));

      await host.open(bytes);
      expect(host.panelsAvailable).toBe(true);

      // Enter panel mode: landing on the current page runs the slow panelise,
      // whose completion emits the landing panel. It cannot finish before a
      // prompt close(), so pre-fix that emit lands on a disposed host.
      host.enablePanelMode(true);

      await wait(i * (decodeMs / 6));
      await host.close();

      // The host is disposed; nothing it queued may still fire.
      const panelsAtClose = panels.length;
      await wait(decodeMs + 250);

      expect(panels.length).toBe(panelsAtClose);
      expect(errors).toEqual([]);
      expect(host.contentDocument).toBeNull();
      container.remove();
    }
  }, 60000);

  it("close() is idempotent under concurrent and repeated calls", async () => {
    const bytes = await syntheticPanelsCbzBytes();
    const container = mkContainer();
    const host = new FoliateHost({
      mime: CBZ_MIME,
      container,
      decodeImage: slowDecoder(80),
    });
    const errors: unknown[] = [];
    host.on("error", (event) => errors.push(event));

    await host.open(bytes);
    host.enablePanelMode(true);

    // Two concurrent closes plus a later one must all resolve, run teardown
    // once, and leave the host cleanly disposed.
    await Promise.all([host.close(), host.close()]);
    await host.close();
    await wait(350);

    expect(host.disposed).toBe(true);
    expect(host.contentDocument).toBeNull();
    expect(errors).toEqual([]);
    container.remove();
  }, 30000);
});
