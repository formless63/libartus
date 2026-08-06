// @vitest-environment happy-dom
import type { EngineHost, SearchResult } from "@libartus/engine";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchPanel } from "./SearchPanel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function makeResult(match: string, page: number): SearchResult {
  return {
    locator: { page },
    sectionIndex: page,
    excerpt: { pre: "before ", match, post: " after" },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Advances the fake debounce timer and lets a `for await…of` over a
 * synchronous-yielding async generator settle. Wrapped in `act()`: the
 * `setResults` calls happen inside a detached async IIFE (not inside any
 * `fireEvent`), so without `act()` React's scheduler queues the DOM commit on
 * a real macrotask that these tests — running under fake timers — never let
 * the event loop reach.
 */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

describe("SearchPanel", () => {
  it("debounces typing into a single engine.search call for the final query", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    async function* searchImpl(q: string) {
      calls.push(q);
      yield makeResult(q, 1);
    }
    const engine = {
      search: vi.fn((q: string) => searchImpl(q)),
    } as unknown as EngineHost;

    render(
      <SearchPanel
        engine={engine}
        onResultSelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Search this book");

    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.change(input, { target: { value: "ab" } });
    fireEvent.change(input, { target: { value: "abc" } });

    expect(engine.search).not.toHaveBeenCalled();

    await settle();

    expect(calls).toEqual(["abc"]);
  });

  it("renders excerpts for streamed results", async () => {
    vi.useFakeTimers();
    async function* searchImpl() {
      yield makeResult("hit-one", 1);
      yield makeResult("hit-two", 2);
    }
    const engine = {
      search: vi.fn(() => searchImpl()),
    } as unknown as EngineHost;

    render(
      <SearchPanel
        engine={engine}
        onResultSelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Search this book"), {
      target: { value: "hit" },
    });
    await settle();

    expect(screen.getByText("hit-one")).toBeTruthy();
    expect(screen.getByText("hit-two")).toBeTruthy();
  });

  it("selecting a result calls onResultSelected with its locator and closes the panel", async () => {
    vi.useFakeTimers();
    async function* searchImpl() {
      yield makeResult("target", 3);
    }
    const engine = {
      search: vi.fn(() => searchImpl()),
    } as unknown as EngineHost;
    const onResultSelected = vi.fn();
    const onClose = vi.fn();

    render(
      <SearchPanel
        engine={engine}
        onResultSelected={onResultSelected}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByLabelText("Search this book"), {
      target: { value: "target" },
    });
    await settle();

    fireEvent.click(
      screen.getByText("target").closest("button") as HTMLElement,
    );

    expect(onResultSelected).toHaveBeenCalledWith({ page: 3 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("discards results from a stale query once a newer one has been typed", async () => {
    vi.useFakeTimers();
    const gate = deferred<void>();
    let callCount = 0;
    const engine = {
      search: vi.fn(() => {
        callCount += 1;
        const isFirstCall = callCount === 1;
        return (async function* () {
          if (isFirstCall) {
            await gate.promise; // stall the first query's stream
            yield makeResult("stale", 1);
          } else {
            yield makeResult("fresh", 2);
          }
        })();
      }),
    } as unknown as EngineHost;

    render(
      <SearchPanel
        engine={engine}
        onResultSelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Search this book");

    fireEvent.change(input, { target: { value: "first" } });
    await settle(); // fires the first search; it stalls on the gate

    fireEvent.change(input, { target: { value: "second" } });
    await settle(); // fires the second search, which resolves immediately

    expect(screen.getByText("fresh")).toBeTruthy();

    await act(async () => {
      gate.resolve(); // let the stale generator finally produce its (too-late) result
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

    expect(screen.queryByText("stale")).toBeNull();
    expect(screen.getByText("fresh")).toBeTruthy();
  });

  it("clearing the query cancels the pending debounce and clears results", async () => {
    vi.useFakeTimers();
    async function* searchImpl() {
      yield makeResult("hit", 1);
    }
    const engine = {
      search: vi.fn(() => searchImpl()),
    } as unknown as EngineHost;

    render(
      <SearchPanel
        engine={engine}
        onResultSelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Search this book");
    fireEvent.change(input, { target: { value: "hit" } });
    await settle();
    expect(screen.getByText("hit")).toBeTruthy();

    fireEvent.change(input, { target: { value: "" } });
    await settle();

    expect(screen.queryByText("hit")).toBeNull();
    expect(engine.search).toHaveBeenCalledTimes(1);
  });
});
