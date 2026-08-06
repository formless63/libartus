// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RelocationDisplay } from "./RelocationDisplay";

afterEach(cleanup);

describe("RelocationDisplay", () => {
  it("renders a placeholder when there is no relocation yet", () => {
    render(<RelocationDisplay relocation={null} />);
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("renders fraction as a percent and the section counter", () => {
    render(
      <RelocationDisplay
        relocation={{ fraction: 0.25, section: { current: 1, total: 4 } }}
      />,
    );
    expect(screen.getByText(/25%/)).toBeTruthy();
    expect(screen.getByText(/section 2\/4/)).toBeTruthy();
  });

  it("includes the page number for paged formats", () => {
    render(
      <RelocationDisplay
        relocation={{
          fraction: 0,
          page: 3,
          section: { current: 2, total: 10 },
        }}
      />,
    );
    expect(screen.getByText(/page 3/)).toBeTruthy();
  });
});
