import type { Source } from "@libartus/data";
import type { BookSource } from "@libartus/engine";
import { useMemo, useState } from "react";
import { BrowseScreen } from "./browse/BrowseScreen";
import { KomgaBrowseScreen } from "./browse/KomgaBrowseScreen";
import { createProxyHttpClient } from "./connectors/webHttpClient";
import { useDeviceDb } from "./db/DatabaseProvider";
import { LibraryScreen } from "./library/LibraryScreen";
import { openStoredBook } from "./library/openStoredBook";
import { webFileStore } from "./platform";
import { ReaderScreen } from "./reader/ReaderScreen";
import { proxyConfigForSource } from "./sources/proxiedSource";
import { SourcesScreen } from "./sources/SourcesScreen";
import { useSyncServerConfig } from "./sources/useSyncServerConfig";
import { StorageScreen } from "./storage/StorageScreen";

/** What the reader is opening: a downloaded file or a streamed comic (§6.4). */
interface OpenBook {
  readonly source: BookSource;
  readonly mime: string;
  readonly title: string;
}

/** Which non-reader screen is showing. Routing stays a conditional render — no
 *  router dependency — now spanning the M2-9..M2-11 source/browse/storage flows
 *  and the M5-5 proxied-browse path. */
type View =
  | { readonly name: "library" }
  | { readonly name: "sources" }
  | { readonly name: "browse"; readonly source: Source }
  | { readonly name: "storage" };

/**
 * Entry component (SPEC §8). The library is home; adding a source, browsing it
 * (directly or through the sync-server proxy), downloading or streaming a book,
 * and reading it are the end-to-end flows this routes between.
 */
export function App() {
  const db = useDeviceDb();
  const [view, setView] = useState<View>({ name: "library" });
  const [book, setBook] = useState<OpenBook | null>(null);
  const syncConfig = useSyncServerConfig(db).data;

  async function openStored(bookId: string) {
    const opened = await openStoredBook(db, webFileStore(), bookId);
    if (opened) {
      setBook({
        source: opened.file,
        mime: opened.mime,
        title: opened.file.name,
      });
    }
  }

  function openStream(source: BookSource, mime: string, title: string) {
    setBook({ source, mime, title });
  }

  if (book) {
    return (
      <ReaderScreen
        book={book.source}
        mime={book.mime}
        title={book.title}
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
        <BrowseView
          db={db}
          source={view.source}
          sync={syncConfig}
          onBack={() => setView({ name: "sources" })}
          onReadBook={openStored}
          onReadStream={openStream}
        />
      );
    case "storage":
      return (
        <StorageScreen db={db} onBack={() => setView({ name: "library" })} />
      );
    default:
      return (
        <LibraryScreen
          onOpenFile={(file, mime) =>
            setBook({ source: file, mime, title: file.name })
          }
          onOpenBookId={openStored}
          onOpenSources={() => setView({ name: "sources" })}
          onOpenStorage={() => setView({ name: "storage" })}
        />
      );
  }
}

interface BrowseViewProps {
  readonly db: ReturnType<typeof useDeviceDb>;
  readonly source: Source;
  readonly sync: ReturnType<typeof useSyncServerConfig>["data"];
  readonly onBack: () => void;
  readonly onReadBook: (bookId: string) => void;
  readonly onReadStream: (
    book: BookSource,
    mime: string,
    title: string,
  ) => void;
}

/**
 * Pick the right browse surface for a source: a proxied Komga source browses
 * natively through the sync-server proxy (M4-5); a proxied OPDS source browses
 * with the proxied HTTP client; everything else uses the direct/dev client.
 */
function BrowseView({
  db,
  source,
  sync,
  onBack,
  onReadBook,
  onReadStream,
}: BrowseViewProps) {
  const proxy = useMemo(
    () => (sync ? proxyConfigForSource(source, sync) : undefined),
    [source, sync],
  );

  if (proxy && source.kind === "komga") {
    return (
      <KomgaBrowseScreen
        source={source}
        proxy={proxy}
        onBack={onBack}
        onReadStream={onReadStream}
      />
    );
  }

  return (
    <BrowseScreen
      db={db}
      source={source}
      http={proxy ? createProxyHttpClient(proxy) : undefined}
      onBack={onBack}
      onReadBook={onReadBook}
    />
  );
}
