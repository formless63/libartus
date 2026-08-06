// @vitest-environment happy-dom
import type { Book, Database } from "@endpaper/data";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mock the data repository so the hook is tested for wiring (key + queryFn),
// not the drizzle SQL it would run — the DB itself is exercised in
// packages/data's own suite.
const listBooks = vi.fn();
vi.mock("@endpaper/data", () => ({
  listBooks: (...a: unknown[]) => listBooks(...a),
}));

const { useBooks } = await import("./useBooks");

afterEach(() => {
  listBooks.mockReset();
});

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const fakeDb = {} as Database;
const sample: Book[] = [
  {
    id: "1",
    sourceId: null,
    externalId: null,
    title: "Sample",
    authors: ["Auth"],
    series: null,
    seriesIndex: null,
    mime: "application/epub+zip",
    coverPath: null,
    addedAt: 1,
  },
];

describe("useBooks", () => {
  it("resolves with the repository result and passes options through", async () => {
    listBooks.mockResolvedValue(sample);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { result } = renderHook(
      () => useBooks(fakeDb, { filter: "sam", sort: "title" }),
      { wrapper: wrapper(client) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(sample);
    expect(listBooks).toHaveBeenCalledWith(fakeDb, {
      filter: "sam",
      sort: "title",
    });
  });
});
