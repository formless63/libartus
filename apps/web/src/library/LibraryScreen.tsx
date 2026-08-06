/**
 * Library home screen (SPEC §8, M2-8). Reads the device DB through
 * `useBooks` (TanStack Query) and renders the virtualized `LibraryGrid` with
 * live sort / filter / series-grouping controls. This is the app's home; the
 * open-file → reader flow stays reachable via the header button.
 *
 * DECISION: opening a side-loaded file opens the reader *directly* and does not
 * add a row to the library — persisting a side-loaded book (OPFS copy + sha256 +
 * `files`/`books` rows) is M2-9 work. Noted so the flow is intentional, not an
 * oversight.
 */

import type { BookSort, SortOrder } from "@libartus/data";
import { bookQueryKeys, LibraryGrid, WebCoverCache } from "@libartus/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useDeviceDb } from "../db/DatabaseProvider";
import { seedBooks } from "../db/seed";
import { LibraryControls } from "./LibraryControls";
import { OpenFileButton } from "./OpenFileButton";
import { useBooks } from "./useBooks";

export interface LibraryScreenProps {
  readonly onOpenFile: (file: File, mime: string) => void;
  /** Open a stored library book by id (resolves OPFS bytes → reader). */
  readonly onOpenBookId: (bookId: string) => void;
  /** Navigate to the sources screen (M2-9). */
  readonly onOpenSources: () => void;
  /** Navigate to the storage screen (M2-11). */
  readonly onOpenStorage: () => void;
}

/** A cover cache instance, or `undefined` where Cache Storage is unavailable. */
function useCoverCache(): WebCoverCache | undefined {
  return useMemo(() => {
    if (typeof caches === "undefined") return undefined;
    try {
      return new WebCoverCache();
    } catch {
      return undefined;
    }
  }, []);
}

export function LibraryScreen({
  onOpenFile,
  onOpenBookId,
  onOpenSources,
  onOpenStorage,
}: LibraryScreenProps) {
  const db = useDeviceDb();
  const queryClient = useQueryClient();
  const coverCache = useCoverCache();

  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<BookSort>("added");
  const [order, setOrder] = useState<SortOrder>("desc");
  const [groupBySeries, setGroupBySeries] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const trimmed = filter.trim();
  const query = useBooks(db, {
    filter: trimmed === "" ? undefined : trimmed,
    sort,
    order,
  });
  const books = query.data ?? [];

  async function handleSeed() {
    setSeeding(true);
    try {
      await seedBooks(db, 200);
      await queryClient.invalidateQueries({ queryKey: bookQueryKeys.all });
    } finally {
      setSeeding(false);
    }
  }

  return (
    <main className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-4 border-b border-[var(--ep-border)] p-3">
        <h1 className="text-xl font-semibold">Libartus</h1>
        <OpenFileButton onOpen={onOpenFile} />
        <button
          type="button"
          onClick={onOpenSources}
          className="rounded border border-[var(--ep-border)] px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          Sources
        </button>
        <button
          type="button"
          onClick={onOpenStorage}
          className="rounded border border-[var(--ep-border)] px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          Storage
        </button>
        {import.meta.env.DEV && (
          <button
            type="button"
            onClick={handleSeed}
            disabled={seeding}
            className="rounded border border-[var(--ep-border)] px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
          >
            {seeding ? "Seeding…" : "Seed 200 books"}
          </button>
        )}
      </header>

      <LibraryControls
        filter={filter}
        sort={sort}
        order={order}
        groupBySeries={groupBySeries}
        onFilterChange={setFilter}
        onSortChange={setSort}
        onOrderChange={setOrder}
        onGroupChange={setGroupBySeries}
      />

      {query.isError && (
        <p role="alert" className="px-3 text-red-600">
          Could not load the library:{" "}
          {query.error instanceof Error ? query.error.message : "unknown error"}
        </p>
      )}

      <div className="min-h-0 flex-1">
        <LibraryGrid
          items={books}
          groupBySeries={groupBySeries}
          onOpenBook={(item) => onOpenBookId(item.id)}
          coverCache={coverCache}
          emptyLabel={
            query.isLoading ? "Loading…" : "No books yet. Use “Open book…”."
          }
        />
      </div>
    </main>
  );
}
