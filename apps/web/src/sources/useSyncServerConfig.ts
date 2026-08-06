/**
 * Sync-server config query (M5-5). Wraps {@link getSyncServerConfig} in TanStack
 * Query so the sources UI reacts when the connection is set or cleared. Local
 * `settings` read; mutations invalidate `syncServerQueryKeys.all`.
 */

import type { Database } from "@libartus/data";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { getSyncServerConfig, type SyncServerConfig } from "./syncServer.js";

export const syncServerQueryKeys = {
  all: ["sync-server"] as const,
} as const;

export function useSyncServerConfig(
  db: Database,
): UseQueryResult<SyncServerConfig | undefined> {
  return useQuery({
    queryKey: syncServerQueryKeys.all,
    queryFn: () => getSyncServerConfig(db),
  });
}
