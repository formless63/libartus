import { useState } from "react";
import { OpenFileButton } from "./library/OpenFileButton";
import { ReaderScreen } from "./reader/ReaderScreen";

interface OpenBook {
  readonly file: File;
  readonly mime: string;
}

/**
 * Entry component. Routing is a conditional render (no router dependency —
 * the app is two screens at this size; revisit if a third screen needs deep
 * links).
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

  return (
    <main className="flex flex-col items-start gap-4 p-8">
      <h1 className="text-2xl font-semibold">Endpaper</h1>
      <OpenFileButton onOpen={(file, mime) => setBook({ file, mime })} />
    </main>
  );
}
