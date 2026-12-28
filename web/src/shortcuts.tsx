import { Fragment } from "react";
import { boxes } from "./boxes.ts";
import { $, fine, FOCUS_KEY, KEY, MAC, viewer } from "./lib.ts";
import { get, toast } from "./state.ts";
import { talkKeyName, talkSends } from "./talk.ts";
import { panel, Soft } from "./ui.tsx";

/* Working without a mouse: the list of all keys, and what the keys do to a request that waits for you. */

const keys = (): [title: string, rows: [what: string, ...keys: string[]][]][] => [
  ["Everywhere", [["Find a session or an action", `${KEY}K`], ["Open a session, in the order of the list", `${MAC ? "⌥" : "Alt "}1 – 9`], [talkSends() ? "Hold it to speak, release it to send" : "Hold it to speak", talkKeyName()], ["Discard what you speak", "Esc"], ["All keys, in an empty message box", "?"]]],
  ["All sessions", [["Choose", "↑", "↓"], ["Open", "→", "Enter"], ["Reply, or see the whole request", "Space"], ["Stop or close", "Ctrl X"]]],
  ["A request that waits, with an empty message box", [["Allow once, or send your answers", `${KEY}Enter`], ["Deny, or skip the question", `${KEY}Backspace`]]],
  ["In a session", [["Back to all sessions, with an empty message box", "←"], ["Back one step", "Esc"], ["Stop what Claude does now", "Ctrl C"], ["Use the grey suggested message", "Tab", "→"], ["Earlier prompts, in an empty message box", "↑", "↓"], ["Scroll the conversation", "Page Up", "Page Down"], ["Next permission mode, from the message box", "Shift Tab"], ["Show or hide the session list", `${KEY}B`], ["Show or hide the details", `${KEY}.`], ["Show or hide the terminal", "Ctrl `"], ["Leave the terminal, or the browser that you control", "Shift Esc"], ["Focus mode, only the conversation", FOCUS_KEY]]],
];
export const keysPanel = () => void panel("Keys", <>
  {keys().map(([title, rows]) => <Fragment key={title}><h4>{title}</h4><dl>{rows.map(([what, ...keys]) => <Fragment key={what}><dt>{what}</dt><dd>{keys.map((k, i) => <Fragment key={k}>{i > 0 && " "}<kbd>{k}</kbd></Fragment>)}</dd></Fragment>)}</dl></Fragment>)}
  <Soft>Changes, pull requests, tasks, model and the rest are in {KEY}K.</Soft>
</>);

/** Requests that just came, went or moved do not take a key for a moment: it was meant for another one. */
let moved = 0;
export const askMoved = () => { moved = Date.now(); };

/** The buttons of a request lie over its end. This goes on to the next part under them. Gives false when nothing is under them. */
function showCovered(card: HTMLElement): boolean {
  const what = [...card.querySelectorAll<HTMLElement>(":scope > :is(pre, .md)")].at(-1), bar = card.querySelector<HTMLElement>(":scope > .actions");
  if (!what || !bar || what.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top + 2) return false;
  let box: HTMLElement | null = card;
  while (box && (box.scrollHeight - box.clientHeight < 3 || getComputedStyle(box).overflowY === "visible")) box = box.parentElement;
  const was = box?.scrollTop;
  box?.scrollBy(0, Math.max(40, bar.getBoundingClientRect().top - Math.max(0, box.getBoundingClientRect().top) - 40));
  return box?.scrollTop !== was;
}
let shown = 0;
/** What you allow, you have seen. A press on Allow first goes on to the part of the request that the buttons cover. */
export function sawAll(button: HTMLElement): boolean {
  if (Date.now() - shown < 700) return false; // the second tap of a double tap
  const more = showCovered(button.closest<HTMLElement>(".ask")!);
  if (more) { shown = Date.now(); toast("There was more to read. Press Allow again when you saw all."); }
  return !more;
}
/** Brings a part of the request on the screen that you did not see yet. Gives false when there is none. */
function showMore(card: HTMLElement): boolean {
  if (showCovered(card)) return true;
  const rest = [...card.querySelectorAll<HTMLElement>("pre"), card].find((x) => x.scrollHeight - x.clientHeight > 2 && x.scrollHeight - x.scrollTop - x.clientHeight > 2 && getComputedStyle(x).overflowY !== "visible");
  const at = card.getBoundingClientRect(), box = card.closest("#list, #dialog")?.getBoundingClientRect(), top = Math.max(0, box?.top ?? 0), bottom = Math.min(innerHeight, box?.bottom ?? innerHeight);
  if (at.bottom > bottom + 2 || (at.top < top - 2 && at.height <= bottom - top)) { card.scrollIntoView({ block: at.height > bottom - top ? "end" : "nearest" }); return true; }
  rest?.scrollBy(0, Math.max(40, rest.clientHeight - 40));
  return Boolean(rest);
}
/** Presses Allow or Deny of the first request on the screen. Gives false when there is none, so the key keeps its own work. */
export function answerByKey(allow: boolean): boolean {
  const { view, picked, sessions } = get(), open = $<HTMLDialogElement>("#dialog")!.open;
  if (viewer().open) return false;
  const card = open ? $("#dialog [data-request]") : view ? $("#foot [data-request]") : sessions.find((s) => s.id === picked)?.ask ? document.getElementById(`s-${picked}`) : null;
  if (!card) return false;
  if (Date.now() - moved < 700) return true;
  if (card.matches(".shut")) { card.querySelector<HTMLButtonElement>(".fold")!.click(); return true; } // first you see what you answer
  // What you allow, you have seen: a long request first goes on to its next part. A question checks its answers itself.
  if (allow && !card.matches("form") && showMore(card)) return true;
  const buttons = [...card.querySelectorAll<HTMLButtonElement>(".actions button")];
  shown = 0; // the key already looked
  (allow ? buttons.at(-1) : buttons[0])?.click(); // a card with only "Review" or "Answer" opens the whole request
  return true;
}

/** Opens the choice under the message box, so the arrow keys and Enter work in it. */
export function openPick(label: string) {
  const select = pickOf(label);
  select?.focus();
  select?.addEventListener("change", () => (get().view ? boxes.session : boxes.home)?.text.focus(), { once: true }); // and you go on writing
  try { select?.showPicker(); } catch { /* the arrow keys change it also when it is closed */ }
}
export const pickOf = (label: string) => $<HTMLSelectElement>(`${get().view ? "#foot" : "#compose"} select[aria-label="${label}"]`);
/** On a phone "?" is only a letter. */
export const canShowKeys = fine;
