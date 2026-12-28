import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call } from "./api.ts";
import { joined, shortPath } from "./lib.ts";
import { get, pullsIn, set, useApp } from "./state.ts";
import type { Recall, Session } from "./types.ts";

/* What a session was about, when its name does not say it. Beside a row for the mouse and the keys, in the "More" panel for a finger. */
const WAIT = 500, GAP = 6, MAX = 60;
/** A session that went on has a new answer, so the time of its last change is a part of the key. */
const known = new Map<string, Recall>();
const keyOf = (s: Session) => `${s.profile} ${s.id} ${s.updatedAt}`;
async function load(s: Session): Promise<Recall> {
  const key = keyOf(s), hit = known.get(key);
  if (hit) return hit;
  const found = await call<Recall>(`/api/sessions/${s.id}/recall?profile=${s.profile}`);
  known.set(key, found);
  if (known.size > MAX) known.delete(known.keys().next().value!);
  return found;
}
/** While it loads, and when that fails, it shows what the list knows. */
export function RecallLines({ s }: { s: Session }) {
  const [found, setFound] = useState<Recall | undefined>(() => known.get(keyOf(s))), pulls = pullsIn(s).map((p) => `#${p.number}`).join(", ");
  // Not again for each change of a session that works: this is about the past.
  useEffect(() => { let on = true; load(s).then((r) => { if (on) setFound(r); }, () => {}); return () => { on = false; }; }, [s.id]);
  return <dl className="recall">
    {found?.first && <div><dt>You began with</dt><dd>{found.first}</dd></div>}
    {found?.last && <div><dt>You wrote last</dt><dd>{found.last}</dd></div>}
    <div><dt>Where</dt><dd>{joined(shortPath(s.cwd), found?.branch)}</dd></div>
    {(found?.ticket || pulls) && <div><dt>Work</dt><dd>{joined(found?.ticket, pulls)}</dd></div>}
  </dl>;
}

let timer: ReturnType<typeof setTimeout>, waits = "";
/** True: there was one, and it is gone now. */
export function hideRecall(): boolean {
  clearTimeout(timer); waits = "";
  const was = get().recall !== "";
  if (was) set({ recall: "" });
  return was;
}
const later = (id: string) => { hideRecall(); waits = id; timer = setTimeout(() => { waits = ""; if (!document.querySelector("dialog[open]") && document.getElementById(`s-${id}`)) set({ recall: id }); }, WAIT); };
/** For the link of a row. A finger has the panel. */
export const recalls = (id: string) => ({
  onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === "mouse" && !e.buttons) later(id); },
  onPointerLeave: () => void hideRecall(),
  onFocus: (e: React.FocusEvent) => { if (e.currentTarget.matches(":focus-visible")) later(id); },
  onBlur: () => void hideRecall(),
});
// You go on with something else. Esc is in keys.ts: it closes only the card.
addEventListener("keydown", (e) => { if (e.key !== "Escape") hideRecall(); }, true);
for (const what of ["pointerdown", "resize", "hashchange"]) addEventListener(what, () => void hideRecall(), true);
addEventListener("scroll", (e) => { if ((e.target as Element).id !== "list") return; if (waits) later(waits); else hideRecall(); }, true); // the list stops under the mouse: the wait begins again. Not when a conversation grows

export function RecallCard() {
  const id = useApp((x) => x.recall), s = useApp((x) => (x.recall ? x.sessions.find((y) => y.id === x.recall) : undefined)), ref = useRef<HTMLDivElement>(null);
  /** Beside the row when the list is a sidebar. Else under it, or above it near the end of the screen: it never lies on the row itself. */
  const put = () => {
    const card = ref.current, row = document.getElementById(`s-${id}`)?.getBoundingClientRect();
    if (!card || !row) return;
    const beside = row.right + GAP + card.offsetWidth < innerWidth, below = row.bottom + GAP + card.offsetHeight < innerHeight;
    card.style.left = `${beside ? row.right + GAP : row.left + 28}px`;
    card.style.top = `${beside ? Math.max(8, Math.min(row.top, innerHeight - card.offsetHeight - 8)) : below ? row.bottom + GAP : Math.max(8, row.top - GAP - card.offsetHeight)}px`;
  };
  useLayoutEffect(put); // the list can move under it
  useEffect(() => { if (!ref.current) return; const size = new ResizeObserver(put); size.observe(ref.current); return () => size.disconnect(); }, [id, Boolean(s)]);
  return s ? <div key={id} ref={ref} className="recallcard" role="tooltip"><b>{s.title}</b><RecallLines s={s} /></div> : null;
}
