// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App", () => {
  it("renders the library screen with an open-file control", () => {
    render(<App />);
    expect(screen.getByText("Endpaper")).toBeTruthy();
    expect(
      screen.getByLabelText("Open book…", { selector: "input" }),
    ).toBeTruthy();
  });
});
