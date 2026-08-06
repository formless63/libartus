// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PanelZones } from "./PanelZones";

afterEach(cleanup);

function props() {
  return {
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onFullPageStart: vi.fn(),
    onFullPageEnd: vi.fn(),
  };
}

const leftZone = () =>
  screen.getByRole("button", { name: "Previous or next panel (left zone)" });
const rightZone = () =>
  screen.getByRole("button", { name: "Previous or next panel (right zone)" });

describe("PanelZones (mirrored tap-zones, SPEC §8)", () => {
  it("advances on the right zone and retreats on the left in LTR", () => {
    const p = props();
    render(<PanelZones mode="ltr" {...p} />);
    fireEvent.click(rightZone());
    fireEvent.click(leftZone());
    expect(p.onNext).toHaveBeenCalledTimes(1);
    expect(p.onPrev).toHaveBeenCalledTimes(1);
  });

  it("mirrors zones in RTL: right retreats, left advances", () => {
    const p = props();
    render(<PanelZones mode="rtl" {...p} />);
    fireEvent.click(rightZone());
    fireEvent.click(leftZone());
    expect(p.onPrev).toHaveBeenCalledTimes(1);
    expect(p.onNext).toHaveBeenCalledTimes(1);
  });

  it("shows full page while held and returns to the panel on release (long-press)", () => {
    vi.useFakeTimers();
    try {
      const p = props();
      render(<PanelZones mode="ltr" longPressMs={500} {...p} />);
      const zone = rightZone();
      fireEvent.pointerDown(zone);
      vi.advanceTimersByTime(500);
      expect(p.onFullPageStart).toHaveBeenCalledTimes(1);
      fireEvent.pointerUp(zone);
      expect(p.onFullPageEnd).toHaveBeenCalledTimes(1);
      // The completed long-press must not also fire as a page turn.
      fireEvent.click(zone);
      expect(p.onNext).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a quick press (no hold) as a tap, not a full-page toggle", () => {
    vi.useFakeTimers();
    try {
      const p = props();
      render(<PanelZones mode="ltr" longPressMs={500} {...p} />);
      const zone = rightZone();
      fireEvent.pointerDown(zone);
      vi.advanceTimersByTime(100);
      fireEvent.pointerUp(zone);
      fireEvent.click(zone);
      expect(p.onFullPageStart).not.toHaveBeenCalled();
      expect(p.onNext).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
