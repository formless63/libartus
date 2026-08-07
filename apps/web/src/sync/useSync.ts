/**
 * TanStack Query wiring for the sync engine (M5-4, SPEC §7.3/§8).
 *
 * `useSyncNow` runs a full push/pull for every local book against the configured
 * sync server; `useLastSynced` surfaces the last-synced timestamp; `useSyncOnFocus`
 * fires a debounced sync when the tab regains focus. The reader-position-change
 * trigger is deliberately left to the reader (see this file's OPEN note): the
 * reader does not yet persist positions to the device DB, so there is nothing to
 * debounce here until that lands.
 */

import type { Database } from "@libartus/data";
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { getSyncServerConfig } from "../sources/syncServer.js";
import { getDeviceId } from "./deviceId.js";
import { createSyncClient } from "./syncClient.js";
import {
  dataSyncRepo,
  getLastSyncedAt,
  type SyncResult,
  setLastSyncedAt,
  syncAll,
} from "./syncEngine.js";

export const syncQueryKeys = {
  lastSynced: ["sync", "last-synced"] as const,
} as const;

/** Thrown by {@link useSyncNow} when no sync server is configured. */
export class SyncNotConfiguredError extends Error {
  constructor() {
    super("No sync server is configured. Connect one in Sources first.");
    this.name = "SyncNotConfiguredError";
  }
}

/**
 * A mutation that syncs every local book with the configured sync server. The
 * bearer sent is the sync-server device token from settings (§10.2) — never a
 * book-server credential. On success it records the sync time and invalidates
 * {@link syncQueryKeys.lastSynced}. In-progress / error state come from the
 * returned mutation (`isPending`, `error`).
 */
export function useSyncNow(
  db: Database,
): UseMutationResult<SyncResult, Error, void> {
  const queryClient = useQueryClient();
  return useMutation<SyncResult, Error, void>({
    mutationFn: async () => {
      const config = await getSyncServerConfig(db);
      if (!config) throw new SyncNotConfiguredError();
      const client = createSyncClient({
        baseUrl: config.url,
        token: config.token,
      });
      const deviceId = await getDeviceId(db);
      const result = await syncAll(client, dataSyncRepo(db), deviceId);
      await setLastSyncedAt(db);
      return result;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: syncQueryKeys.lastSynced,
      });
    },
  });
}

/** The epoch-ms timestamp of the last successful sync, or `undefined`. */
export function useLastSynced(
  db: Database,
): UseQueryResult<number | undefined> {
  return useQuery({
    queryKey: syncQueryKeys.lastSynced,
    queryFn: () => getLastSyncedAt(db),
  });
}

/**
 * Trigger a sync when the tab regains focus (SPEC §13 M5 "on app focus"),
 * debounced so a burst of focus/visibility events fires at most one sync. No-op
 * while `enabled` is false (e.g. no sync server configured) or a sync is already
 * in flight.
 */
export function useSyncOnFocus(
  sync: UseMutationResult<SyncResult, Error, void>,
  enabled: boolean,
  debounceMs = 1000,
): void {
  // Keep the latest mutation/enabled in refs so the listener effect can stay
  // mounted for the component's life without re-subscribing on every render.
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function trigger() {
      if (!enabledRef.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        if (enabledRef.current && !syncRef.current.isPending) {
          syncRef.current.mutate();
        }
      }, debounceMs);
    }
    window.addEventListener("focus", trigger);
    document.addEventListener("visibilitychange", trigger);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", trigger);
      document.removeEventListener("visibilitychange", trigger);
    };
  }, [debounceMs]);
}
