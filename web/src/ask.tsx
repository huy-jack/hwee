import { useEffect, useRef, useState } from "react";
import { dialog } from "./lib.ts";

/* A question in the place of the thing it is about, not in a window of its own. Used by the Server panel and by the pictures of a session. */

/** What Esc, or Back on a phone, takes away first. The latest is the first to go. */
const steps: (() => boolean)[] = [];
export const stepBack = (): boolean => steps.at(-1)?.() ?? false;
/** `fn` says if there was something to take away. */
export function useBack(on: boolean, fn: () => boolean) {
  const last = useRef(fn); last.current = fn;
  useEffect(() => {
    if (!on) return;
    const box = dialog(), me = () => last.current(), stop = (e: Event) => { if (e.target === box && steps.at(-1) === me && me()) { e.preventDefault(); e.stopImmediatePropagation(); } }; // the window hears it only after this
    // A page can stop "cancel" only once: Chrome closes the window at the next Esc. So the key itself is stopped. Back on a phone has no key.
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing && box.open && steps.at(-1) === me && me()) { e.preventDefault(); e.stopImmediatePropagation(); } };
    steps.push(me); box.addEventListener("cancel", stop, true); addEventListener("keydown", key, true);
    return () => { steps.splice(steps.indexOf(me), 1); box.removeEventListener("cancel", stop, true); removeEventListener("keydown", key, true); };
  }, [on]);
}

export type Question = { /** Where it shows. */ at: string; text: string; yes: string; no?: string; fn: () => unknown };
export type Asks = { now: Question | null; set: (q: Question | null) => void };
/** What is under your pointer just moved, so a press is not taken for a moment: it was meant for something else. 500 ms is a slow double click. */
let moved = 0;
export const move = () => { moved = Date.now(); };
export const isSteady = () => Date.now() - moved >= 500;
/** The focus goes back to what the question was about, never to a button of the next one. */
const leave = () => document.querySelector(".asked")?.parentElement?.focus({ preventScroll: true });
export function useAsks(): Asks {
  const [now, put] = useState<Question | null>(null), set = (q: Question | null) => { move(); if (!q) leave(); put(q); };
  useBack(now !== null, () => { if (!document.querySelector(".asked")) return false; /* what it was about can be gone */ set(null); return true; });
  return { now, set };
}
export function Asked({ asks: { now, set }, at }: { asks: Asks; at: string }) {
  const box = useRef<HTMLDivElement>(null), q = now?.at === at ? now : null;
  useEffect(() => { if (q) { box.current!.focus({ preventScroll: true }); box.current!.scrollIntoView({ block: "nearest" }); } }, [q]);
  return q && <div ref={box} className="asked" role="group" aria-label={q.text} tabIndex={-1}><p>{q.text}</p>
    <div className="actions"><button className="btn" type="button" onClick={() => set(null)}>{q.no ?? "Cancel"}</button><button className="btn primary" type="button" onClick={() => { if (isSteady()) { set(null); q.fn(); } }}>{q.yes}</button></div></div>;
}
