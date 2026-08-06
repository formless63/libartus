// @vitest-environment happy-dom
import type { SelectionInfo } from "@endpaper/engine";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANNOTATION_COLORS } from "./annotationColors";
import { HighlightMenu } from "./HighlightMenu";

afterEach(cleanup);

const selection: SelectionInfo = {
  text: "a selected phrase",
  cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
  rect: { x: 12, y: 34, width: 100, height: 20 },
};

describe("HighlightMenu", () => {
  it("offers exactly the four allowlisted colours as menu items", () => {
    render(
      <HighlightMenu
        selection={selection}
        onPick={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(ANNOTATION_COLORS.length);
    expect(items).toHaveLength(4);
  });

  it("positions itself below SelectionInfo.rect without reaching into the iframe", () => {
    render(
      <HighlightMenu
        selection={selection}
        onPick={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    const menu = screen.getByRole("menu", { name: "Highlight" });
    expect(menu.style.left).toBe("12px");
    expect(menu.style.top).toBe("58px"); // rect.y + rect.height + 4
  });

  it("calls onPick with the chosen colour when a swatch is clicked", () => {
    const onPick = vi.fn();
    render(
      <HighlightMenu
        selection={selection}
        onPick={onPick}
        onDismiss={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("menuitem", {
        name: `Highlight ${ANNOTATION_COLORS[1]}`,
      }),
    );
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(ANNOTATION_COLORS[1]);
  });

  it("calls onDismiss from the close control", () => {
    const onDismiss = vi.fn();
    render(
      <HighlightMenu
        selection={selection}
        onPick={vi.fn()}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.click(screen.getByLabelText("Dismiss highlight menu"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
