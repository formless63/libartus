/**
 * M2-15b — the foliate relayout-noise trap must be surgical.
 *
 * `installFoliateRelayoutGuard` swallows foliate-js's own async
 * relayout-on-a-dead-view errors (a `ResizeObserver`/frame callback firing after
 * the content document is detached, which no `try`/`catch` around our call can
 * catch). It must swallow *exactly* that and nothing else: a matched foliate
 * error is cancelled so it never becomes unhandled, and everything else — a
 * genuine app error, a foliate error that is not a dead-view dereference — is
 * left to propagate untouched.
 *
 * The window-error path is dispatchable directly, so the trap's matcher is
 * pinned here deterministically, without needing to race a real teardown.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installFoliateRelayoutGuard } from "../src/foliate/teardown-guard.js";
import { type DomHandle, installDom } from "./dom.js";

/** A stack frame inside foliate's vendored paginator, as the runner reports it. */
const PAGINATOR_FRAME =
  "    at #replaceBackground node_modules/.pnpm/foliate-js@1.0.1/node_modules/foliate-js/paginator.js:674:42";
const FXL_FRAME =
  "    at #render node_modules/.pnpm/foliate-js@1.0.1/node_modules/foliate-js/fixed-layout.js:118:20";

/** Dispatch a synthetic window `error` and report whether it was cancelled. */
function dispatchError(
  window: Window,
  message: string,
  stack: string | undefined,
): boolean {
  const error = new Error(message);
  if (stack !== undefined) error.stack = stack;
  const ErrorEventCtor = (
    window as unknown as { ErrorEvent: typeof ErrorEvent }
  ).ErrorEvent;
  const event = new ErrorEventCtor("error", {
    message,
    error,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("installFoliateRelayoutGuard", () => {
  let dom: DomHandle;
  beforeEach(() => {
    dom = installDom();
  });
  afterEach(() => {
    dom.restore();
  });

  it("swallows a foliate paginator dead-view relayout error", () => {
    installFoliateRelayoutGuard(dom.window as unknown as Window);
    const cancelled = dispatchError(
      dom.window as unknown as Window,
      "Failed to execute 'getComputedStyle' on 'Window': parameter 1 is not of type 'Element'.",
      `TypeError: ...\n${PAGINATOR_FRAME}`,
    );
    expect(cancelled).toBe(true);
  });

  it("swallows a foliate 'reading docBackground of null' error", () => {
    installFoliateRelayoutGuard(dom.window as unknown as Window);
    const cancelled = dispatchError(
      dom.window as unknown as Window,
      "Cannot read properties of null (reading 'docBackground')",
      `TypeError\n${PAGINATOR_FRAME}`,
    );
    expect(cancelled).toBe(true);
  });

  it("swallows a foliate fixed-layout dead-view error", () => {
    installFoliateRelayoutGuard(dom.window as unknown as Window);
    const cancelled = dispatchError(
      dom.window as unknown as Window,
      "Cannot destructure property 'documentElement' of 'this.document' as it is null.",
      `TypeError\n${FXL_FRAME}`,
    );
    expect(cancelled).toBe(true);
  });

  it("leaves a non-foliate error alone", () => {
    installFoliateRelayoutGuard(dom.window as unknown as Window);
    const cancelled = dispatchError(
      dom.window as unknown as Window,
      "Failed to execute 'getComputedStyle' on 'Window': parameter 1 is not of type 'Element'.",
      "TypeError\n    at render app/src/reader/Viewer.tsx:42:10",
    );
    // Same dead-view message, but the stack is our code, not foliate's.
    expect(cancelled).toBe(false);
  });

  it("leaves a foliate error that is not a dead-view dereference alone", () => {
    installFoliateRelayoutGuard(dom.window as unknown as Window);
    const cancelled = dispatchError(
      dom.window as unknown as Window,
      "some unrelated foliate failure",
      `Error\n${PAGINATOR_FRAME}`,
    );
    expect(cancelled).toBe(false);
  });

  it("is idempotent — installing twice does not double-handle", () => {
    const window = dom.window as unknown as Window;
    installFoliateRelayoutGuard(window);
    installFoliateRelayoutGuard(window);
    const cancelled = dispatchError(
      window,
      "Cannot read properties of null (reading 'expand')",
      `TypeError\n${PAGINATOR_FRAME}`,
    );
    expect(cancelled).toBe(true);
  });
});
