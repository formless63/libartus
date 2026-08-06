import type { EngineHost, Locator, SearchResult } from "@libartus/engine";
import { useEffect, useRef, useState } from "react";

export interface SearchPanelProps {
  readonly engine: EngineHost;
  /** Called with the picked hit's locator; the panel does not call `goTo` itself. */
  readonly onResultSelected: (locator: Locator) => void;
  readonly onClose: () => void;
}

const DEBOUNCE_MS = 250;

/**
 * A result tagged with a stable id, since `SearchResult` itself carries none
 * and `locator` alone can repeat (PDF hits on the same page share `{page}`).
 */
interface FoundResult {
  readonly id: string;
  readonly result: SearchResult;
}

/**
 * Reader search panel (SPEC §5.1 `search`, §8, §13 M1 "search returns hits
 * with locators").
 *
 * `EngineHost.search` returns an `AsyncIterable<SearchResult>` and is lazy by
 * construction — there is no cancellation token to reach for, so "cancel a
 * stale iteration" just means "stop consuming it": a generation counter tags
 * every query, the consuming loop bails the moment its generation goes stale,
 * and returning out of a `for await` body makes the runtime call the
 * iterator's own `return()`, so the abandoned iteration is actually stopped
 * rather than merely ignored.
 */
export function SearchPanel({
  engine,
  onResultSelected,
  onClose,
}: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly FoundResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const generationRef = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === "") {
      generationRef.current += 1;
      setResults([]);
      setIsSearching(false);
      return;
    }

    const timer = window.setTimeout(() => {
      const generation = ++generationRef.current;
      setIsSearching(true);
      setResults([]);
      let next = 0;
      void (async () => {
        for await (const result of engine.search(trimmed)) {
          if (generationRef.current !== generation) return; // stale — stop consuming
          const id = `${generation}:${next++}`;
          setResults((previous) => [...previous, { id, result }]);
        }
        if (generationRef.current === generation) setIsSearching(false);
      })();
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [engine, query]);

  return (
    <section
      id="reader-search-panel"
      aria-label="Search"
      className="flex flex-col border-t border-[var(--ep-border)]"
    >
      <div className="flex items-center gap-2 p-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search this book…"
          aria-label="Search this book"
          className="flex-1 rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close search"
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          ×
        </button>
      </div>

      {isSearching && (
        <p role="status" className="px-2 pb-1 text-sm">
          Searching…
        </p>
      )}
      {!isSearching && query.trim() !== "" && results.length === 0 && (
        <p className="px-2 pb-1 text-sm text-[var(--ep-muted)]">No results.</p>
      )}

      <ul className="flex max-h-64 flex-col gap-1 overflow-auto px-2 pb-2">
        {results.map(({ id, result }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => {
                onResultSelected(result.locator);
                onClose();
              }}
              className="block w-full rounded border border-[var(--ep-border)] px-2 py-1 text-left text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              <span>{result.excerpt.pre}</span>
              <mark>{result.excerpt.match}</mark>
              <span>{result.excerpt.post}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
