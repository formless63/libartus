/**
 * Downloaded-files list query (M2-11). Wraps {@link listStoredFiles} in TanStack
 * Query for the storage screen; delete mutations invalidate this and the books
 * list so both screens stay in sync.
 */

import type { Database } from "@libartus/data";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { listStoredFiles, type StoredFile } from "./storedFiles.js";

export const storedFilesQueryKeys = {
  all: ["stored-files"] as const,
} as const;

export function useStoredFiles(db: Database): UseQueryResult<StoredFile[]> {
  return useQuery({
    queryKey: storedFilesQueryKeys.all,
    queryFn: () => listStoredFiles(db),
  });
}
