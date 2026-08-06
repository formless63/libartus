import type { ReadingMode } from "@libartus/engine";
import { useRef } from "react";
import { panelZoneDirection } from "./panelTransform";

/**
 * Full-bleed tap/click zones for panel mode (SPEC §8): a forward and a backward
 * zone, mirrored for RTL via {@link panelZoneDirection}. A tap advances
 * (`panelNext`/`panelPrev`); a long-press shows the whole page while held and
 * returns to the panel on release (SPEC §8 "long-press = toggle full page").
 *
 * Long-press is a convenience gesture only; the keyboard/AT path is the explicit
 * "Full page" control in {@link PanelModeControls}, so the zones stay pure
 * pointer sugar. Tap fires on click (which keyboard activation also raises), and
 * a completed long-press suppresses the trailing synthetic click so a hold never
 * doubles as a page turn.
 */
export interface PanelZonesProps {
  readonly mode: ReadingMode;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onFullPageStart: () => void;
  readonly onFullPageEnd: () => void;
  readonly longPressMs?: number;
}

const DEFAULT_LONG_PRESS_MS = 500;

export function PanelZones({
  mode,
  onPrev,
  onNext,
  onFullPageStart,
  onFullPageEnd,
  longPressMs = DEFAULT_LONG_PRESS_MS,
}: PanelZonesProps) {
  const timerRef = useRef<number | null>(null);
  const heldRef = useRef(false);
  const suppressClickRef = useRef(false);

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function onPointerDown() {
    heldRef.current = false;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      heldRef.current = true;
      onFullPageStart();
    }, longPressMs);
  }

  function endPointer() {
    clearTimer();
    if (heldRef.current) {
      heldRef.current = false;
      suppressClickRef.current = true;
      onFullPageEnd();
    }
  }

  function activate(side: "left" | "right") {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (panelZoneDirection(side, mode) === "next") onNext();
    else onPrev();
  }

  const zoneClass =
    "absolute inset-y-0 w-1/2 cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ep-accent)]";

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      <button
        type="button"
        aria-label="Previous or next panel (left zone)"
        className={`${zoneClass} pointer-events-auto left-0`}
        onPointerDown={onPointerDown}
        onPointerUp={endPointer}
        onPointerLeave={endPointer}
        onPointerCancel={endPointer}
        onClick={() => activate("left")}
      />
      <button
        type="button"
        aria-label="Previous or next panel (right zone)"
        className={`${zoneClass} pointer-events-auto right-0`}
        onPointerDown={onPointerDown}
        onPointerUp={endPointer}
        onPointerLeave={endPointer}
        onPointerCancel={endPointer}
        onClick={() => activate("right")}
      />
    </div>
  );
}
