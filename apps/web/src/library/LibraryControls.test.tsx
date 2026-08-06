// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryControls } from "./LibraryControls";

afterEach(cleanup);

function setup(overrides: Partial<Parameters<typeof LibraryControls>[0]> = {}) {
  const props = {
    filter: "",
    sort: "added" as const,
    order: "desc" as const,
    groupBySeries: false,
    onFilterChange: vi.fn(),
    onSortChange: vi.fn(),
    onOrderChange: vi.fn(),
    onGroupChange: vi.fn(),
    ...overrides,
  };
  render(<LibraryControls {...props} />);
  return props;
}

describe("LibraryControls", () => {
  it("emits filter text", () => {
    const props = setup();
    fireEvent.change(screen.getByLabelText("Filter"), {
      target: { value: "dune" },
    });
    expect(props.onFilterChange).toHaveBeenCalledWith("dune");
  });

  it("emits the chosen sort column", () => {
    const props = setup();
    fireEvent.change(screen.getByLabelText("Sort by"), {
      target: { value: "title" },
    });
    expect(props.onSortChange).toHaveBeenCalledWith("title");
  });

  it("toggles sort order", () => {
    const props = setup({ order: "asc" });
    fireEvent.click(screen.getByRole("button", { name: /Sort direction/ }));
    expect(props.onOrderChange).toHaveBeenCalledWith("desc");
  });

  it("toggles group-by-series", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(props.onGroupChange).toHaveBeenCalledWith(true);
  });
});
