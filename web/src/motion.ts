import { slim } from "./lib.ts";

/* The times and the movements are in the last part of `public/app.css`. A browser without view transitions just shows the new screen. */
const root = document.documentElement, still = matchMedia("(prefers-reduced-motion: reduce)");
/** Moves from the old screen to the new one that `change` draws. `change` runs a moment later, not at once. */
export function glide(kind: "in" | "out" | "list" | "review" | "focus", change: () => void) {
  if (still.matches || lookOf("motion") === "off" || !document.startViewTransition) return change();
  root.dataset.glide = kind;
  const move = document.startViewTransition(change), done = () => { if (move === last) delete root.dataset.glide; };
  last = move;
  move.ready.catch(() => {}); // a newer movement takes its place, or the page is not visible
  move.finished.then(done, done);
}
let last: ViewTransition | null = null;

/* On a phone a page comes in from the right and goes out again, but only after a tap: the swipe of the iPhone has its own movement. */
let tapped = "", from = 0;
const depth = () => { const [, page, key] = location.hash.split("/"); return !page ? 0 : page === "settings" && key ? 2 : 1; };
addEventListener("click", (e) => { const to = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#/"]')?.hash; tapped = to && to !== location.hash ? to : ""; }, true);
export const arrived = () => { from = depth(); };
/** The app opens at "/", so the first page has an empty hash: as empty as `tapped` when nothing was tapped. */
export function turnPage(show: () => void) {
  const way = tapped && tapped === location.hash && slim() ? depth() - from : 0;
  tapped = "";
  if (way) glide(way > 0 ? "in" : "out", show); else show();
}
// Without a touch listener, Safari on a phone does not show a pressed button.
addEventListener("touchstart", () => {}, { passive: true });
