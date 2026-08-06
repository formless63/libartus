// @vitest-environment happy-dom
import type { PanelRelocation } from "@libartus/engine";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PanelModeControls } from "./PanelModeControls";

afterEach(cleanup);

const panel: PanelRelocation = {
  page: 1,
  panel: 2,
  panelCount: 4,
  rect: { x: 0, y: 0, width: 0.5, height: 0.5 },
  mode: "ltr",
  fullPage: false,
  fallback: false,
};

function noopProps() {
  return {
    onToggleMode: vi.fn(),
    onToggleFullPage: vi.fn(),
    onPrev: vi.fn(),
    onNext: vi.fn(),
  };
}

describe("PanelModeControls", () => {
  it("renders nothing when panels are unavailable (EPUB/PDF)", () => {
    const { container } = render(
      <PanelModeControls
        panelsAvailable={false}
        panelMode={false}
        fullPage={false}
        panel={null}
        {...noopProps()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("offers only the mode toggle before panel mode is entered", () => {
    render(
      <PanelModeControls
        panelsAvailable
        panelMode={false}
        fullPage={false}
        panel={null}
        {...noopProps()}
      />,
    );
    expect(screen.getByRole("button", { name: "Panel mode" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next panel" })).toBeNull();
  });

  it("toggles panel mode via the API callback", () => {
    const props = noopProps();
    render(
      <PanelModeControls
        panelsAvailable
        panelMode={false}
        fullPage={false}
        panel={null}
        {...props}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Panel mode" }));
    expect(props.onToggleMode).toHaveBeenCalledTimes(1);
  });

  it("wires prev/next/full-page to the PanelHost callbacks in panel mode", () => {
    const props = noopProps();
    render(
      <PanelModeControls
        panelsAvailable
        panelMode
        fullPage={false}
        panel={panel}
        {...props}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Previous panel" }));
    fireEvent.click(screen.getByRole("button", { name: "Next panel" }));
    fireEvent.click(screen.getByRole("button", { name: "Full page" }));
    expect(props.onPrev).toHaveBeenCalledTimes(1);
    expect(props.onNext).toHaveBeenCalledTimes(1);
    expect(props.onToggleFullPage).toHaveBeenCalledTimes(1);
  });

  it("announces the current panel via an aria-live region", () => {
    render(
      <PanelModeControls
        panelsAvailable
        panelMode
        fullPage={false}
        panel={panel}
        {...noopProps()}
      />,
    );
    expect(screen.getByText("Panel 2 of 4")).toBeTruthy();
  });

  it("reflects the full-page state (pressed + label) for splash / toggled pages", () => {
    render(
      <PanelModeControls
        panelsAvailable
        panelMode
        fullPage
        panel={{ ...panel, fullPage: true }}
        {...noopProps()}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Full page" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByText("Full page").length).toBeGreaterThan(0);
  });
});
