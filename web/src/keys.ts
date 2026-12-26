import { connect } from "./live.ts";
import { refreshList, setDone } from "./api.ts";
import { boxes } from "./boxes.ts";
import { canEnd, endSession } from "./actions.tsx";
import { cancelEdit } from "./edit.tsx";
import { isFocused, isListHidden, leaveReview, showList, toggleFocus } from "./layout.tsx";
import { $, command, dialog, isFocusKey, isLogin } from "./lib.ts";
import { answerOrReply, closeReply } from "./list.tsx";
import { turnPage } from "./motion.ts";
import { togglePalette } from "./palette.tsx";
import { lastPage, pick, pickables, route } from "./route.ts";
import { keepCursor } from "./runs.tsx";
import { answerByKey, canShowKeys, keysPanel } from "./shortcuts.tsx";
import { toggleSide } from "./side.tsx";
import { hushSpeech } from "./speak.tsx";
import { canBeDone, get, isDone, set, toast } from "./state.ts";
import { talkDown, talkUp } from "./talk.ts";
import { toggleTerminal } from "./terminal.tsx";

/* What counts for the whole page: keys, files you paste or drop, and coming back to the page. */

const empty = (at: Element) => [boxes.session, boxes.home, boxes.reply].some((box) => box?.text === at && box.isEmpty());
/** Text is chosen, so Ctrl+C copies it. */
const chosen = (at: Element) => Boolean(getSelection()?.toString()) || ((at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement) && at.selectionStart !== at.selectionEnd);
/** You have control of Claude's browser, and every key goes there. */
const inBrowser = () => Boolean(document.activeElement?.closest('#screen[data-control="you"]'));
/** The key you hold to speak comes first of all: while you hold it, or choose a new one, no other key does its work. */
addEventListener("keydown", (e) => { talkDown(e, () => (e.isComposing || inBrowser() ? null : attachTo())); }, true);
addEventListener("keyup", talkUp, true);
/** Before every other key handler, because Enter in an empty prompt box opens the chosen session. */
addEventListener("keydown", (e) => {
  const at = document.activeElement ?? document.body, { view, setPage, reply, picked, sessions } = get(), search = at.id === "search";
  if (e.isComposing || e.metaKey || dialog().open || isLogin() || inBrowser()) return;
  const done = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.key === "?" && !e.ctrlKey && !e.altKey && empty(at) && canShowKeys()) { done(); return keysPanel(); }
  if (e.shiftKey) return;
  // The place of the key and not its letter: with Option, a Mac types another sign. Its number in the list, from the top.
  if (e.altKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code)) {
    done();
    const to = pickables()[Number(e.code.at(-1)) - 1];
    if (!to || e.repeat) return;
    return $("a", to)!.click();
  }
  if (e.altKey) return;
  if (e.key === "Escape" && !e.ctrlKey) {
    if ([boxes.session, boxes.reply, boxes.home].some((box) => box?.hush())) return done();
    if ($(".menu:not([hidden])") || search || at.closest(".remark")) return;
    if (hushSpeech()) return done();
    if (reply) { done(); closeReply(); }
    else if (view?.edit && !(get().review && get().review!.kind !== "side")) { done(); cancelEdit(); }
    else if (get().review && get().review!.kind !== "side") { done(); leaveReview(); } // the narrow sidebar is a part of the page, so Esc does not stop at it
    else if (view && isFocused()) { done(); if (isListHidden()) toggleFocus(); else showList(false); }
    else if (view) { done(); location.hash = "#/"; }
    else if (setPage) { done(); location.hash = lastPage; }
    return;
  }
  // As in the terminal: Left in an empty message box goes back to all sessions, in one step. Everything that uses Left itself keeps it. Not while the key is held down.
  if (e.key === "ArrowLeft" && view && !e.ctrlKey && !e.repeat && (at === document.body || (at === boxes.session?.text && boxes.session.isEmpty()) || at.matches(":is(#main, #side) :is(a, button, summary)"))) { done(); location.hash = "#/"; return; }
  if (view && e.ctrlKey && e.key.toLowerCase() === "c") {
    const stop = $("#act .stop");
    if (stop && !chosen(at)) { done(); if (!e.repeat) stop.click(); }
    return;
  }
  const pages = e.ctrlKey ? 0 : { PageDown: 1, PageUp: -1 }[e.key];
  if (view && pages && (at === document.body || at === boxes.session?.text)) { done(); const log = $("#log")!; return log.scrollBy(0, pages * (log.clientHeight - 60)); }
  const inList = Boolean(at.closest("#list :is([data-id], h2)")), prompt = at === boxes.home?.text && boxes.home.isEmpty();
  if (view || setPage ? !inList : !(inList || prompt || search || at === document.body)) return;
  const nodes = pickables(), now = nodes.findIndex((n) => n.dataset.id === picked);
  if (!nodes.length) return;
  const step = e.ctrlKey ? 0 : { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) {
    done();
    const next = nodes[Math.min(nodes.length - 1, Math.max(0, now + step))];
    pick(next.dataset.id!, true);
    if (inList) $("a", next)!.focus();
  } else if (view || setPage || now < 0) return;
  else if (e.key === "x" && e.ctrlKey && !search) {
    done();
    const s = sessions.find((x) => x.id === picked);
    if (s && canEnd(s)) endSession(s); else toast(s?.control === "view" ? "Close this one in its own program." : "This session is already stopped.");
  } else if (e.key === "d" && e.ctrlKey && !search) {
    done();
    const s = sessions.find((x) => x.id === picked);
    if (!s || e.repeat) return;
    if (canBeDone(s)) void setDone(s, !isDone(s)); else toast(s.status === "busy" ? "Claude still works in this one." : "This one waits for you.");
  } else if (e.ctrlKey || at.closest("#list button")) return; // a button does its own work
  else if (e.key === "Enter" || (e.key === "ArrowRight" && !search)) { done(); $("a", nodes[now])!.click(); }
  else if (e.key === " " && !search) { done(); answerOrReply(picked); }
}, true);
addEventListener("keydown", (e) => {
  if (e.isComposing || isLogin() || inBrowser()) return;
  if (isFocusKey(e) && get().view && !dialog().open) { e.preventDefault(); if (!e.repeat) toggleFocus(); return; }
  // The same key as in VS Code, on a Mac too. In the terminal itself its frame hears it.
  if (e.code === "Backquote" && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && get().view?.session && !dialog().open) { e.preventDefault(); if (!e.repeat) toggleTerminal(); return; }
  if (!command(e)) return;
  const key = e.key.toLowerCase(), at = document.activeElement ?? document.body, { view, setPage, reply } = get();
  if (key === "k") { e.preventDefault(); togglePalette(); }
  else if (key === "b" && get().view && !dialog().open) { e.preventDefault(); showList(isListHidden()); }
  else if (key === "." && get().view?.session && !dialog().open) { e.preventDefault(); if (!e.repeat) toggleSide(); }
  else if ((key === "enter" || key === "backspace") && !e.repeat && !setPage && !reply && !(view && at.closest("#list"))) {
    const box = dialog().open ? null : view ? boxes.session : boxes.home;
    const typed = (box && !box.isEmpty()) || (box?.text !== at && at.matches("textarea, select, input:not([type=radio], [type=checkbox])"));
    if (!typed && answerByKey(key === "enter")) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
}, true);
// Not `pick`: the focus can also come back while the list is being drawn.
addEventListener("focusin", (e) => { const id = (e.target as Element).closest?.<HTMLElement>("#list [data-id]")?.dataset.id; if (id && !get().view && id !== get().picked) set({ picked: id }); });
addEventListener("mousedown", keepCursor);

/* ---------- files pasted or dropped anywhere on the page go to the message box on the screen ---------- */
const attachTo = () => (isLogin() || dialog().open || get().setPage ? null : get().view ? boxes.session : boxes.reply ?? boxes.home);
function receive(e: Event, data: DataTransfer) {
  const box = attachTo();
  if (box) box.take([...data.files]); else toast("There is no message box here for files.");
  e.preventDefault();
}
addEventListener("paste", (e) => {
  const d = e.clipboardData!;
  if (!d.files.length || (d.types.includes("text/plain") && d.types.includes("text/html"))) return; // Word and Excel add a picture of the text
  receive(e, d);
});
const dragged = (e: DragEvent) => e.dataTransfer?.types.includes("Files"), mark = (on: boolean) => document.body.classList.toggle("drag", on);
addEventListener("dragover", (e) => { if (dragged(e)) { e.preventDefault(); mark(Boolean(attachTo())); } });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) mark(false); });
addEventListener("drop", (e) => { mark(false); if (dragged(e)) receive(e, e.dataTransfer!); });

/** On a phone both message boxes are one line, until you tap them. They close after the tap is done, or the thing under the finger moves away. Your message is gone by then, so "Send" closes the box too. */
addEventListener("pointerup", (e) => {
  // Asked now: a button such as the microphone changes its icon at once, and an icon that is gone is in no box.
  const at = e.target as Element, over = at.closest?.("#dialog, #toast"), sends = at.closest?.("#foot .send"), foot = at.closest?.("#foot"), compose = at.closest?.("#compose");
  setTimeout(() => {
    if (dialog().open || over) return;
    if (sends || !foot) boxes.session?.shrink?.();
    if (!compose && boxes.home?.isEmpty() && get().homeOpen) set({ homeOpen: false });
  }, 200);
});
document.fonts.addEventListener("loadingdone", () => { for (const box of [boxes.session, boxes.home, boxes.reply]) box?.grow(); }); // another font has other line breaks
document.addEventListener("visibilitychange", () => { if (!document.hidden) { void refreshList(); if (get().view) connect(); } });
addEventListener("hashchange", () => turnPage(route));
