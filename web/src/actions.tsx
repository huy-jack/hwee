import { attempt, call, refreshList, setDone, setPin } from "./api.ts";
import { store } from "./lib.ts";
import { canBeDone, get, isDone, isPinned, set, toast, useApp } from "./state.ts";
import type { Control, Holder, Session } from "./types.ts";
import { Choice, confirmDialog } from "./ui.tsx";
import { hears, notifiesHere, pushPanel } from "./push.tsx";

/* What you can do with a session, in the list and in the session itself. */
export const hrefOf = (s: Session) => `#/s/${s.profile}/${s.id}`;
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
/** `then` runs when you marked it. */
export function DoneChoice({ s, then }: { s: Session; then?: () => void }) {
  const on = useApp(() => isDone(s));
  return canBeDone(s) && <Choice sign={on ? "inbox" : "check"} label={on ? "Back to the list" : "Done"} note={on ? undefined : "Goes to the end of the list. It comes back when something new happens"} fn={() => { void setDone(s, !on); if (!on) then?.(); }} />;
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
const losses = (s: There, h: Holder) => [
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
/** Closes it in the other program only. When it is open here too, it stays open here. */
export function endThere(s: There, h: Holder) {
  confirmDialog(`Close it in ${appOf(h)}?`, s.also ? `The conversation stays open here. Text that you typed there and did not send is lost.` : `"${s.title}" closes there. The conversation is saved, and you can continue it from Earlier. ${losses(s, h)}`, "Close it there",
    () => attempt(null, async () => { try { await call(`/api/sessions/${s.id}/end`, { profile: s.profile, pid: h.pid }); toast(s.also ? `Closed in ${appOf(h)}.` : "Closed. It is under Earlier."); } finally { await refreshList(); } }));
}
/** Open in a program that this page can close. */
export const canEnd = (s: Session) => s.control === "full" || s.control === "background" || Boolean(s.held);
export function endSession(s: Session) {
  if (s.control === "view") { if (s.held) endThere(s, s.held); return; }
  const background = s.control === "background";
  confirmDialog(`${background ? "Stop" : "Close"} "${s.title}"?`, `${s.status === "busy" ? "Claude is working now, and that work stops." : "Claude stops."} The conversation is saved. You can continue it from Earlier.`, background ? "Stop session" : "Close session",
    () => attempt(null, async () => { try { await call(`/api/sessions/${s.id}/${background ? "stop" : "close"}`, { profile: s.profile }); toast(background ? "Stopped. It is under Earlier." : "Closed. It is under Earlier."); } finally { await refreshList(); } }));
}
