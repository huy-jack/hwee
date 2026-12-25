import { useRef } from "react";

const FAR = 88, /** The browser goes back and forward from the edges. */ EDGE = 24;
/** On a touch screen: a row that you push to the left does `act`. A scroll stays a scroll, and a tap a tap. */
export function useSwipe(act: (() => void) | null) {
  const at = useRef<{ x: number; y: number; on: boolean; by: number } | null>(null), swiped = useRef(false);
  const draw = (row: HTMLElement, by: number) => { row.classList.toggle("pushed", by < 0); row.classList.toggle("far", by <= -FAR); row.style.setProperty("--by", `${by}px`); };
  if (!act) return {};
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { swiped.current = false; at.current = e.pointerType === "touch" && e.isPrimary && e.clientX > EDGE && e.clientX < innerWidth - EDGE ? { x: e.clientX, y: e.clientY, on: false, by: 0 } : null; },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const a = at.current;
      if (!a) return;
      const x = e.clientX - a.x, y = Math.abs(e.clientY - a.y);
      if (!a.on) { if (y > 10 || x > 10) { at.current = null; return; } if (x > -10) return; a.on = true; e.currentTarget.setPointerCapture(e.pointerId); }
      a.by = Math.min(0, x); draw(e.currentTarget, a.by);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => { const a = at.current; at.current = null; if (!a?.on) return; swiped.current = true; draw(e.currentTarget, 0); if (a.by <= -FAR) act(); },
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => { at.current = null; draw(e.currentTarget, 0); },
    /** The end of a swipe is not a tap on the row. */ onClickCapture: (e: React.MouseEvent) => { if (swiped.current) { swiped.current = false; e.preventDefault(); e.stopPropagation(); } },
  };
}
