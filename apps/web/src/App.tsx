import { useState } from "react";
import { LibraryScreen } from "./library/LibraryScreen";
import { ReaderScreen } from "./reader/ReaderScreen";

interface OpenBook {
  readonly file: File;
  readonly mime: string;
}

/**
 * Entry component. Routing is a conditional render (no router dependency — the
 * app is two screens at this size; revisit if a third screen needs deep links).
 * The library is home (M2-8); opening a file swaps in the reader, and closing
 * it returns here. Data/query/DB providers are mounted above this in `main.tsx`.
 */
export function App() {
  const [book, setBook] = useState<OpenBook | null>(null);

  if (book) {
    return (
      <ReaderScreen
        file={book.file}
        mime={book.mime}
        onClose={() => setBook(null)}
      />
    );
  }

  return <LibraryScreen onOpenFile={(file, mime) => setBook({ file, mime })} />;
}
