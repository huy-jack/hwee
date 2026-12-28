import { attempt, call, refreshList, setPin } from "./api.ts";
import { store } from "./lib.ts";
import { get, isPinned, sawUntil, set, toast, useApp } from "./state.ts";
import type { Control, Holder, Session, Stops } from "./types.ts";
import { Choice, confirmDialog } from "./ui.tsx";
import { hears, notifiesHere, pushPanel } from "./push.tsx";

/* What you can do with a session, in the list and in the session itself. */
export const hrefOf = (s: Pick<Session, "id" | "profile">) => `#/s/${s.profile}/${s.id}`;
const HOLDER: Record<Control, string> = { full: "Open here", background: "Runs in the background", view: "", resume: "Stopped" };
/** "Claude Desktop", "a terminal in herdr". */
export const appOf = (h?: Holder) => (!h ? "another program" : !h.terminal ? h.app : h.app ? `a terminal in ${h.app}` : "a terminal");
export const holderOf = (s: Session) => HOLDER[s.control] || `Open in ${appOf(s.held)}`;
/** On a row, where it must be short. */
export const holderSign = (h?: Holder) => (h?.terminal ? "In a terminal" : `In ${appOf(h)}`);
export function PinChoice({ s }: { s: Session }) {
  const on = useApp(() => isPinned(s.id));
  return <Choice sign="pin" label={on ? "Unpin" : "Pin to the top"} fn={() => void setPin(s, !on)} />;
}
/** A terminal session has no such notice: only its terminal knows when Claude finishes. */
export function TellChoice({ s }: { s: Session }) {
  const on = useApp((x) => x.tells.includes(s.id));
  if (s.control === "view") return null;
  const flip = (button: HTMLButtonElement) => void attempt(button, async () => {
    await call(`/api/sessions/${s.id}/tell`, { on: !on });
    const { tells } = get();
    set({ tells: on ? tells.filter((x) => x !== s.id) : [...tells, s.id] });
    if (!on && !(await notifiesHere())) pushPanel(); // else nothing would arrive here
  });
  return <Choice sign="bell" label="Tell me when Claude finishes" note={store.get("push:done", "") === "yes" && hears(s.profile) ? "This device tells you for every session already" : "On every device that has notifications on"} fn={flip} on={on} />;
}
type There = Pick<Session, "id" | "profile" | "title" | "status" | "also">;
/** What the other program loses. It is asked to end, as closing its window does. */
export const losses = (s: Pick<Session, "status">, h: Holder) => [
  s.status === "busy" && "Claude is working there now, and that work stops.", s.status === "needs-you" && "Claude waits for your answer there. It can ask again after that.",
  "Text that you typed there and did not send is lost.", `Commands that it runs in the background stop too.${h.terminal ? " The terminal itself stays open." : ""}`].filter(Boolean).join(" ");
/** Closes the session where it is open now, then opens it here. */
export function takeOver(s: Session, button: HTMLButtonElement | null = null) {
  const h = s.held, go = () => attempt(button, async () => {
    try { await call(`/api/sessions/${s.id}/takeover`, { profile: s.profile, mode: store.get("mode", "default"), pid: h?.pid }); } finally { await refreshList(); }
    if (get().view?.id !== s.id) location.hash = hrefOf(s);
  });
  if (h) confirmDialog(`Take over from ${appOf(h)}?`, `It closes there, and the same conversation opens here. ${losses(s, h)}`, "Take over", go);
  else confirmDialog("Take over this session?", s.status === "busy" ? "Claude is working now. Taking over stops that work, then opens the conversation here." : "It stops in the background and opens here with the same conversation.", "Take over", go);
}
const ended = (text: string, id: string) => toast(`${text} It is ${isPinned(id) ? "still pinned at the top" : "under Earlier"}.`);
/** Closes it in the other program only. When it is open here too, it stays open here. */
export function endThere(s: There, h: Holder) {
  confirmDialog(`Close it in ${appOf(h)}?`, s.also ? `The conversation stays open here. Text that you typed there and did not send is lost.` : `"${s.title}" closes there. The conversation is saved, and you can continue it from Earlier. ${losses(s, h)}`, "Close it there",
    () => attempt(null, async () => { try { await call(`/api/sessions/${s.id}/end`, { profile: s.profile, pid: h.pid }); if (s.also) toast(`Closed in ${appOf(h)}.`); else ended("Closed.", s.id); } finally { await refreshList(); } }));
}
/** Open in a program that this page can close. */
export const canEnd = (s: Session) => s.control === "full" || s.control === "background" || Boolean(s.held);

/** What you lose, for the question before it closes. */
export function lost({ status, work }: Stops): string {
  const runs = work.length === 1 ? `"${work[0]}" still runs, and it stops.` : work.length ? `${work.length} tasks still run in the background, and they stop.` : "";
  return [status === "busy" ? "Claude is working now, and that work stops." : status === "needs-you" ? "Claude waits for your answer." : "", runs].filter(Boolean).join(" ") || "Claude stops.";
}
/** One where nothing runs closes at once: your next message opens it again. Else it asks first. */
export async function closeSession(s: Pick<Session, "id" | "title" | "status" | "answeredAt">) {
  const close = async (path: string) => { const r = await call<{ closed?: boolean; stops?: Stops }>(`/api/sessions/${s.id}/${path}`, {}); if (r.closed !== false) { sawUntil(s.id, s.answeredAt); ended("Closed.", s.id); } return r; };
  const ask = (stops: Stops) => confirmDialog(`Close "${s.title}"?`, `${lost(stops)} The conversation is saved. Your next message opens it again.`, "Close session", () => attempt(null, async () => { try { await close("close"); } finally { await refreshList(); } }));
  if (s.status !== "idle") return ask({ status: s.status, work: [] });
  await attempt(null, async () => {
    try { const { stops } = await close("closeidle"); if (stops) ask(stops); } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      ask({ status: s.status, work: [] }); // the session service is from before 1.27, and goes on through an update: it cannot look first
    } finally { await refreshList(); }
  });
}
export function endSession(s: Session) {
  if (s.control === "view") { if (s.held) endThere(s, s.held); return; }
  if (s.control !== "background") return void closeSession(s);
  confirmDialog(`Stop "${s.title}"?`, `${s.status === "busy" ? "Claude is working now, and that work stops." : "Claude stops."} The conversation is saved. You can continue it from Earlier.`, "Stop session",
    () => attempt(null, async () => { try { await call(`/api/sessions/${s.id}/stop`, { profile: s.profile }); ended("Stopped.", s.id); } finally { await refreshList(); } }));
}
