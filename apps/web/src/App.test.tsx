// @vitest-environment happy-dom
import type { Database } from "@endpaper/data";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import { DatabaseProvider } from "./db/DatabaseProvider";

// A DB stub that yields no rows, so the library renders its empty state without
// a live OPFS (impossible in this env — M2-2 OPEN). The query layer swallows the
// read error; the shell (heading + open-file control) still renders.
const emptyDb = {
  select: () => ({
    from: () => ({
      where: () => ({
        orderBy: () => ({ $dynamic: () => ({ all: async () => [] }) }),
      }),
    }),
  }),
} as unknown as Database;

function renderApp() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DatabaseProvider
        bootstrap={async () => ({
          db: emptyDb,
          opfs: { ok: true },
          applied: [],
        })}
      >
        <App />
      </DatabaseProvider>
    </QueryClientProvider>,
  );
}

describe("App", () => {
  it("renders the library screen with an open-file control", async () => {
    renderApp();
    await waitFor(() => expect(screen.getByText("Endpaper")).toBeTruthy());
    expect(
      screen.getByLabelText("Open book…", { selector: "input" }),
    ).toBeTruthy();
  });
});
