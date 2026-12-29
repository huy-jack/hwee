import { Fragment, useEffect, useRef } from "react";
import { boxes } from "./boxes.ts";
import { $, fine, slim, store } from "./lib.ts";
import { glide } from "./motion.ts";
import { sideAgain, sidePanel } from "./side.tsx";
import { get, setNow, useApp } from "./state.ts";

/* ---------- the place in the conversation ---------- */
const log = () => $("#log")!;
export const isNear = () => { const l = $("#log"); return !l || l.scrollHeight - l.scrollTop - l.clientHeight < 120; };
export function toBottom(now = false) {
  const l = log();
  l.scrollTop = l.scrollHeight;
  if (now) requestAnimationFrame(() => { l.scrollTop = l.scrollHeight; });
}

/** To the mark above the first new part. When all of it fits on the screen, this is the end. */
export function toFirstNew() {
  const l = log(), go = () => { const mark = $("#log > .since"); if (mark) l.scrollTop += mark.getBoundingClientRect().top - l.getBoundingClientRect().top - 12; else l.scrollTop = l.scrollHeight; };
  go(); requestAnimationFrame(go);
}

/** Draws more above what you read, and what you read stays at its place. Safari does not do this by itself. */
export function keepPlace(draw: () => void) {
  const l = log(), top = l.getBoundingClientRect().top, node = [...l.children].find((n) => !n.classList.contains("earlier") && n.getBoundingClientRect().bottom > top), was = node?.getBoundingClientRect().top;
  l.style.overflowAnchor = "none"; // else Chrome moves it too
  draw();
  if (node?.isConnected) l.scrollTop += node.getBoundingClientRect().top - was!;
  l.style.overflowAnchor = "";
}

/** Something in the conversation gets another height, long after its message came in. You stay at the end if you were there, and what you read stays at its place. */
export function keepStill(node: HTMLElement, draw: () => void) {
  const l = node.closest<HTMLElement>("#log, .panel");
  if (!l) return draw();
  const end = l.id === "log" && isNear(), above = node.getBoundingClientRect().bottom <= l.getBoundingClientRect().top, was = node.offsetHeight;
  l.style.overflowAnchor = "none";
  draw();
  if (end) toBottom(); else if (above) l.scrollTop += node.offsetHeight - was;
  l.style.overflowAnchor = "";
}

/** To keep your place is nice to have, the new content is not: when `hold` fails before it draws, this draws. The error goes on, so the console has it. */
function drawAnyway(draw: () => void, hold: (draw: () => void) => void) {
  let drawn = false;
  try { hold(() => { drawn = true; draw(); }); } finally { if (!drawn) draw(); }
}
/** Something comes in between the parts of a text. When that text goes on above the top of the screen, the first part that you see stays at its place. A card is such a part. */
export const keepLine = (text: HTMLElement, draw: () => void) => drawAnyway(draw, (draw) => {
  const l = text.closest<HTMLElement>("#log"), top = l?.getBoundingClientRect().top ?? 0, box = text.getBoundingClientRect();
  if (!l || isNear() || box.top >= top || box.bottom <= top) return keepStill(text, draw);
  // The draw can take a part away. Then the next one counts, and at last what comes after this text. A place for cards that starts above the screen says nothing about the cards that you see.
  const spots = ".setspot, .filespot", parts = [...text.querySelectorAll(":scope > *, .filecard")], after = [...l.children].filter((n) => n.getBoundingClientRect().top >= box.bottom);
  const seen = [...parts.filter((n) => !n.matches(spots)), ...parts.filter((n) => n.matches(spots) && n.getBoundingClientRect().top >= top), ...after].flatMap((node) => { const r = node.getBoundingClientRect(); return r.bottom > top && r.height > 0 ? [{ node, was: r.top }] : []; });
  l.style.overflowAnchor = "none";
  draw();
  const still = seen.find(({ node }) => node.isConnected && node.getClientRects().length > 0);
  if (still) l.scrollTop += still.node.getBoundingClientRect().top - still.was;
  l.style.overflowAnchor = "";
});

/** The same for all texts that change together. One by one, the browser would lay out a long conversation again for each of them: 5 seconds for 100 texts. */
export const keepLines = (texts: HTMLElement[], draw: () => void) => drawAnyway(draw, (draw) => {
  const l = $("#log");
  if (!l) return draw();
  const top = l.getBoundingClientRect().top, over = isNear() ? texts[0] : texts.find((t) => { const box = t.getBoundingClientRect(); return box.top < top && box.bottom > top; });
  if (over) keepLine(over, draw); else keepPlace(draw);
});

/** Your press swaps a part for one of another height, and later back. At the end of the conversation a shorter part makes the browser scroll up. Gives how far: with this as `back`, the second press brings you to the same place. */
export function swapPart(node: HTMLElement, draw: () => void, back = 0): number {
  const l = node.closest<HTMLElement>("#log, .panel");
  if (!l) { draw(); return 0; }
  const top = l.scrollTop, near = l.scrollHeight - top - l.clientHeight < 120; // you scrolled away since then: that is your place now
  l.style.overflowAnchor = "none";
  draw();
  if (back && near) l.scrollTop = top + back;
  const up = top - l.scrollTop;
  l.style.overflowAnchor = "";
  return Math.max(0, up);
}

/* ---------- the width of the panels, saved on this device ---------- */
type Size = "list" | "tree" | "review" | "details";
const root = document.documentElement;
/** `list`, `tree` and `details`, the narrow right sidebar, are pixels. `review` is the part of the width that the review gets, in percent. */
export function setSize(name: Size, n: number | null) {
  store.set(`size:${name}`, n === null ? "" : String(Math.round(n)));
  if (name === "review") for (const [k, v] of [["--chat", 100 - n!], ["--review", n]] as const) { if (n === null) root.style.removeProperty(k); else root.style.setProperty(k, `${v}fr`); }
  else if (n === null) root.style.removeProperty(`--${name}`); else root.style.setProperty(`--${name}`, `${Math.round(n)}px`);
}
for (const name of ["list", "tree", "review", "details"] as const) { const n = Number(store.get(`size:${name}`, "")); if (n) setSize(name, n); }

type SplitterProps = { label: string; /** The id of the panel. */ controls?: string; range: () => [number, number]; now: () => number; set: (px: number) => void; reset: () => void; hide: () => void; flip?: boolean };
/** The line between two panels, with the keys of the W3C "window splitter": arrows, Home, End, and Enter to hide. A double click brings the first width back. */
export function Splitter({ label, controls, range, now, set, reset, hide, flip = false }: SplitterProps) {
  const ref = useRef<HTMLDivElement>(null);
  const tell = () => { const node = ref.current; if (!node) return; const [min, max] = range(); node.ariaValueNow = String(Math.round(Math.min(1, Math.max(0, (now() - min) / (max - min || 1))) * 100)); };
  const to = (px: number) => { const [min, max] = range(); set(Math.min(max, Math.max(min, px))); tell(); };
  useEffect(() => { const frame = requestAnimationFrame(tell); return () => cancelAnimationFrame(frame); }, []);
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    const node = e.currentTarget, from = e.clientX, was = now(), stop = () => { node.onpointermove = null; document.body.classList.remove("resizing"); };
    node.setPointerCapture(e.pointerId); document.body.classList.add("resizing");
    node.onpointermove = (m) => {
      if (Math.abs(m.clientX - from) < 3 && !node.classList.contains("on")) return;
      const px = was + (m.clientX - from) * (flip ? -1 : 1);
      if (px < range()[0] * .6) { stop(); set(was); hide(); } else to(px);
    };
    node.onpointerup = node.onpointercancel = node.onlostpointercapture = stop;
  };
  const key = (e: React.KeyboardEvent) => {
    const [min, max] = range(), step = { ArrowLeft: -24, ArrowRight: 24 }[e.key];
    if (step) to(now() + step * (flip ? -1 : 1)); else if (e.key === "Home") to(min); else if (e.key === "End") to(max); else if (e.key === "Enter") hide(); else return;
    e.preventDefault(); e.stopPropagation();
  };
  return <div ref={ref} className={flip ? "sep flip" : "sep"} tabIndex={0} role="separator" aria-orientation="vertical" aria-label={label} aria-valuemin={0} aria-valuemax={100} title="Drag to resize. Double-click for the normal width." aria-controls={controls}
    onFocus={tell} onDoubleClick={() => { reset(); tell(); }} onPointerDown={drag} onKeyDown={key} />;
}

/* ---------- the session list can hide ---------- */
const has = (name: string) => document.body.classList.contains(name);
/** While you review, the list has its own choice: below 1700 px there is no room for three. The narrow sidebar needs less. */
const wide = matchMedia("(min-width: 1700px)"), roomy = matchMedia("(min-width: 1360px)");
const tight = () => (has("reviewing") && !wide.matches) || (has("sided") && !roomy.matches);
const listKey = () => (has("reviewing") ? "panel:list:review" : has("sided") && !roomy.matches ? "panel:list:side" : "panel:list");
const listHidden = () => (store.get(listKey(), "") || (tight() ? "hidden" : "shown")) === "hidden";
/** Only the conversation and the message box, in every session on this device until you leave it. A phone always looks like that. */
export const isFocused = () => store.get("panel:focus", "") === "on" && has("detail") && !has("onset") && !slim();
/** In focus mode the list shows only until you choose a session, and nothing you open there counts as your choice for the normal page. */
let peeks = false;
/** The choice, not what is on the screen: that changes a moment later. */
export const isListHidden = () => has("detail") && !has("onset") && (isFocused() ? !peeks : listHidden());
export function placeList() { document.body.classList.toggle("focused", isFocused()); document.body.classList.toggle("nolist", isListHidden()); }
/** Another page or session is on the screen. */
export function placePage() { peeks = false; placeList(); }
function slideIn(on: boolean) { const side = $("#side")!; side.classList.toggle("comes", on); side.onanimationend = () => side.classList.remove("comes"); }
export function showList(on: boolean) {
  if (!get().view || slim()) return;
  if (isFocused()) peeks = on; else store.set(listKey(), on ? "shown" : "hidden");
  const place = () => { placeList(); (on ? $("#hide") : $(".top .show"))?.focus(); };
  slideIn(on);
  if (on) place(); else glide("list", place);
}
for (const m of [wide, roomy, matchMedia("(max-width: 800px)")]) m.addEventListener("change", placeList);

/** The session where focus mode began, and if the right sidebar was open there. */
let began = { key: 0, side: false };
export function toggleFocus() {
  const v = get().view, r = get().review, on = !isFocused();
  if (!v || slim()) return;
  if (on) began = { key: v.key, side: r?.kind === "side" || r?.back !== undefined };
  store.set("panel:focus", on ? "on" : ""); peeks = false;
  /** Asks again how it is: this can run after the next press. */
  const place = () => {
    const near = isNear();
    if (isFocused()) closeReview(); else { placeList(); if (!get().review) sideAgain(v, began.key === v.key ? began.side : undefined); }
    if (near) toBottom(true);
    if (!document.activeElement?.getClientRects().length) (fine() && boxes.session ? boxes.session.text : $("#topaction button"))?.focus(); // it was in a part that is gone
  };
  slideIn(!on && has("nolist") && !isListHidden());
  if (on) glide("focus", place); else place();
}

export function closeReview() {
  document.body.classList.remove("reviewing", "sided"); placeList();
  if (get().review) setNow({ review: null });
}
/** If the right sidebar opens by itself with a session: what you did last on this device. */
export const setSide = (to: "open" | "closed") => { if (!isFocused()) store.set("panel:side", to); };
/** One step back, after a press of the user. What came from the right sidebar goes back to it. Else the panel slides out. A focus that was in it goes to the row or the button that opens it, or the keys start again at the top of the page. */
export function leaveReview() {
  const r = get().review, inside = $("#review")!.contains(document.activeElement);
  if (!r) return;
  if (r.back !== undefined) {
    sidePanel();
    if (inside) ((r.back && $(`#review [data-go="${CSS.escape(r.back)}"]`)) || $(`#views [data-kind="${r.kind}"]`) || $("#review .panel"))!.focus();
    return;
  }
  if (r.kind === "side") setSide("closed");
  glide("review", () => { closeReview(); if (inside) $(`#views [data-kind="${r.kind}"]`)?.focus(); });
}
matchMedia("(min-width: 1100px)").addEventListener("change", (e) => { if (!e.matches) closeReview(); });
const both = () => $("#main")!.offsetWidth + $("#review")!.offsetWidth;
export function Review() {
  const shown = useApp((s) => s.review);
  return <aside id="review" aria-label={shown?.kind === "side" ? "Details" : "Review"} hidden={!shown} data-kind={shown?.kind ?? ""} data-still={shown?.still || undefined}>{shown && <>
    {shown.kind === "side" ? <Splitter key="details" label="Details width" controls="review" flip range={() => [260, Math.min(600, both() / 2)]} now={() => $("#review")!.offsetWidth} set={(px) => setSize("details", px)} reset={() => setSize("details", null)} hide={leaveReview} />
      : <Splitter key="review" label="Review width" controls="review" flip range={() => [both() * .3, both() * .75]} now={() => $("#review")!.offsetWidth} set={(px) => setSize("review", px / both() * 100)} reset={() => setSize("review", null)} hide={leaveReview} />}
    <Fragment key={shown.key}>{shown.body}</Fragment></>}</aside>;
}
