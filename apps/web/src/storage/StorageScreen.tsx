/**
 * Storage screen (M2-11, SPEC §8). Lists downloaded files with size and a delete
 * that removes the OPFS blob and the `files`/`books` rows (`deleteStoredBook`),
 * keeping the library and storage views in sync via query invalidation.
 */

import type { Database } from "@libartus/data";
import { bookQueryKeys } from "@libartus/ui";
import { useQueryClient } from "@tanstack/react-query";
import { webFileStore } from "../platform.js";
import { deleteStoredBook, formatBytes } from "./storedFiles.js";
import { storedFilesQueryKeys, useStoredFiles } from "./useStoredFiles.js";

export interface StorageScreenProps {
  readonly db: Database;
  readonly onBack: () => void;
}

export function StorageScreen({ db, onBack }: StorageScreenProps) {
  const queryClient = useQueryClient();
  const query = useStoredFiles(db);
  const files = query.data ?? [];
  const total = files.reduce((sum, f) => sum + f.bytes, 0);

  async function handleDelete(bookId: string) {
    await deleteStoredBook(db, webFileStore(), bookId);
    await queryClient.invalidateQueries({ queryKey: storedFilesQueryKeys.all });
    await queryClient.invalidateQueries({ queryKey: bookQueryKeys.all });
  }

  return (
    <main className="flex h-screen flex-col">
      <header className="flex items-center gap-4 border-b border-[var(--ep-border)] p-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          ← Library
        </button>
        <h1 className="text-xl font-semibold">Storage</h1>
        <span className="ml-auto text-sm text-[var(--ep-muted)]">
          {files.length} file{files.length === 1 ? "" : "s"} ·{" "}
          {formatBytes(total)}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {query.isLoading ? (
          <p role="status">Loading…</p>
        ) : files.length === 0 ? (
          <p className="text-[var(--ep-muted)]">
            No downloaded files. Add a source and download a book to see it
            here.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {files.map((file) => (
              <li
                key={file.fileId}
                className="flex flex-wrap items-center gap-3 rounded border border-[var(--ep-border)] p-3"
              >
                <span className="font-medium">{file.title}</span>
                <span className="text-xs text-[var(--ep-muted)]">
                  {formatBytes(file.bytes)}
                </span>
                <button
                  type="button"
                  onClick={() => handleDelete(file.bookId)}
                  className="ml-auto rounded border border-[var(--ep-border)] px-2 py-1 text-sm text-red-600 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
