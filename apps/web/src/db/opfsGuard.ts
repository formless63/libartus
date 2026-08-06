/**
 * Startup guard for silent OPFS data loss (M2-7, SPEC §7.2).
 *
 * `opfsExec` is backed by sqlocal, which — when the page is *not* cross-origin
 * isolated or OPFS is otherwise unavailable — does NOT throw. It silently falls
 * back to an in-memory database: every write "succeeds" and nothing persists,
 * so the whole library evaporates on reload with no error anywhere. The
 * COOP/COEP headers that grant isolation exist (M2-2), but a proxy, an old
 * browser, or a private-mode quirk can still strip them. So at boot we probe the
 * two preconditions and surface a *visible* warning rather than trusting the
 * happy path.
 *
 * This module is pure: it reads a small `OpfsEnvironment` snapshot rather than
 * the globals directly, so it is unit-testable without a live browser (real OPFS
 * cannot run in the vitest env — M2-2 OPEN).
 */

/** The runtime facts that decide whether OPFS SQLite will actually persist. */
export interface OpfsEnvironment {
  /** `globalThis.crossOriginIsolated` — true only with COOP+COEP applied. */
  readonly crossOriginIsolated: boolean;
  /** Whether `navigator.storage.getDirectory` (the OPFS entry point) exists. */
  readonly hasStorageDirectory: boolean;
  /** Whether `SharedArrayBuffer` is exposed (gated behind isolation). */
  readonly hasSharedArrayBuffer: boolean;
}

export type OpfsStatus =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/** Snapshot the current global environment (call site: app boot, in a browser). */
export function readOpfsEnvironment(
  globals: typeof globalThis = globalThis,
): OpfsEnvironment {
  const nav =
    typeof globals.navigator === "undefined" ? undefined : globals.navigator;
  return {
    crossOriginIsolated: globals.crossOriginIsolated === true,
    hasStorageDirectory: typeof nav?.storage?.getDirectory === "function",
    hasSharedArrayBuffer: typeof globals.SharedArrayBuffer !== "undefined",
  };
}

/**
 * Decide whether OPFS-backed persistence is safe. On failure the `reason` is a
 * user-facing sentence explaining that data will not be saved — the app can show
 * it in a banner and still run (against the in-memory fallback) so the UI is not
 * dead, but the user is never misled into thinking their library is durable.
 */
export function checkOpfs(env: OpfsEnvironment): OpfsStatus {
  if (!env.crossOriginIsolated) {
    return {
      ok: false,
      reason:
        "This page is not cross-origin isolated (missing COOP/COEP headers), " +
        "so the library database cannot be saved to disk. Changes will be lost " +
        "when you close the tab.",
    };
  }
  if (!env.hasSharedArrayBuffer) {
    return {
      ok: false,
      reason:
        "SharedArrayBuffer is unavailable, so on-disk storage cannot start. " +
        "Changes will not be saved.",
    };
  }
  if (!env.hasStorageDirectory) {
    return {
      ok: false,
      reason:
        "This browser does not expose the Origin Private File System, so the " +
        "library cannot be saved. Changes will not persist.",
    };
  }
  return { ok: true };
}

/** Convenience: snapshot the live environment and evaluate it. */
export function checkLiveOpfs(
  globals: typeof globalThis = globalThis,
): OpfsStatus {
  return checkOpfs(readOpfsEnvironment(globals));
}
