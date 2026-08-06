import type { Source } from "@libartus/data";
import { useState } from "react";
import { BrowseScreen } from "./browse/BrowseScreen";
import { useDeviceDb } from "./db/DatabaseProvider";
import { LibraryScreen } from "./library/LibraryScreen";
import { openStoredBook } from "./library/openStoredBook";
import { webFileStore } from "./platform";
import { ReaderScreen } from "./reader/ReaderScreen";
import { SourcesScreen } from "./sources/SourcesScreen";
import { StorageScreen } from "./storage/StorageScreen";

interface OpenBook {
  readonly file: File;
  readonly mime: string;
}

/** Which non-reader screen is showing. Routing stays a conditional render — no
 *  router dependency — now spanning the M2-9..M2-11 source/browse/storage flows. */
type View =
  | { readonly name: "library" }
  | { readonly name: "sources" }
  | { readonly name: "browse"; readonly source: Source }
  | { readonly name: "storage" };

/**
 * Entry component (SPEC §8). The library is home; adding a source, browsing it,
 * downloading a book, and reading it are the M2 end-to-end flows this routes
 * between. Opening any book — side-loaded or downloaded — swaps in the reader.
 */
export function App() {
  const db = useDeviceDb();
  const [view, setView] = useState<View>({ name: "library" });
  const [book, setBook] = useState<OpenBook | null>(null);

  async function openStored(bookId: string) {
    const opened = await openStoredBook(db, webFileStore(), bookId);
    if (opened) setBook({ file: opened.file, mime: opened.mime });
  }

  if (book) {
    return (
      <ReaderScreen
        file={book.file}
        mime={book.mime}
        onClose={() => setBook(null)}
      />
    );
  }

  switch (view.name) {
    case "sources":
      return (
        <SourcesScreen
          db={db}
          onBack={() => setView({ name: "library" })}
          onBrowse={(source) => setView({ name: "browse", source })}
        />
      );
    case "browse":
      return (
        <BrowseScreen
          db={db}
          source={view.source}
          onBack={() => setView({ name: "sources" })}
          onReadBook={openStored}
        />
      );
    case "storage":
      return (
        <StorageScreen db={db} onBack={() => setView({ name: "library" })} />
      );
    default:
      return (
        <LibraryScreen
          onOpenFile={(file, mime) => setBook({ file, mime })}
          onOpenBookId={openStored}
          onOpenSources={() => setView({ name: "sources" })}
          onOpenStorage={() => setView({ name: "storage" })}
        />
      );
  }
}
