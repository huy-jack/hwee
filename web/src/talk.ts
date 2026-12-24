import type { Box } from "./boxes.ts";
import { MAC, store } from "./lib.ts";
import { set, toast } from "./state.ts";
import { ends, FIRST_KEY, isAlone, isKey, keyFrom, keyName, starts } from "./talkkey.ts";

/** A phone has no key to hold, so it gets a button. Without a secure address there is no microphone, and the message box stays. */
export const PHONE = "(max-width: 800px) and (pointer: coarse)";
export const canTalk = () => Boolean(navigator.mediaDevices);
export function setTalks(talks: boolean) { store.set("phonebox", talks ? "talk" : "write"); set({ talks }); }

/* Hold a key, speak, release it. Which key, and what happens after it, belong to this device. */

export const talkKey = () => { const key = store.get("talkkey", FIRST_KEY); return isKey(key) ? key : FIRST_KEY; };
export const talkKeyName = (key = talkKey()) => keyName(key, MAC);
/** Release the key, and the message goes out. */
export const talkSends = () => store.get("talksends", "yes") === "yes";

/** Alt or Ctrl alone also starts other shortcuts: the microphone goes on after this time. */
const WAITS = 200;
/** Shorter than this was not speaking. */
export const SHORT = 400;
/** Until then another key means that this was a shortcut. */
const SHORTCUT = 1_000;
type Held = { key: string; box: Box; at: number; on: boolean; timer?: ReturnType<typeof setTimeout> };
let held: Held | null = null;
/** The settings listen for a new key. Everything goes to them then. */
let listener: ((found: { key: string } | { no: string } | null) => void) | null = null, alone = "";
export function listen(fn: typeof listener) { listener = fn; alone = ""; }

const eat = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
/** `how`: "send" after you released the key, "keep" puts the words in the box, "drop" forgets them. */
function finish(how: "send" | "keep" | "drop") {
  const h = held;
  held = null;
  if (!h) return;
  clearTimeout(h.timer);
  if (h.on) h.box.hold(how);
}
/** Before every other key. True when the key was for this. `boxNow` is empty where you cannot speak. */
export function talkDown(e: KeyboardEvent, boxNow: () => Box | null): boolean {
  if (listener) {
    eat(e);
    if (e.repeat) return true;
    const found = keyFrom(e);
    alone = "";
    if (e.key === "Escape") listener(null);
    else if (found && "key" in found && isAlone(found.key)) alone = found.key; // it can still be the start of Alt+V
    else if (found) listener(found);
    return true;
  }
  if (held) {
    if (e.key === "Escape") { finish("drop"); eat(e); return true; }
    if (e.key === "Meta") { finish("keep"); return false; } // you go to another program, and a Mac does not tell the release then
    if (e.repeat || starts(e, held.key)) { eat(e); return true; }
    if (isAlone(held.key) && Date.now() - held.at < SHORTCUT) { finish("drop"); return false; }
    eat(e); // you speak for a while already: a key by accident does not lose it
    return true;
  }
  const key = talkKey();
  if (e.repeat || !starts(e, key)) return false;
  const box = boxNow();
  if (!box) return false;
  eat(e);
  const h: Held = held = { key, box, at: Date.now(), on: false }, begin = () => { h.on = box.hold("start"); if (!h.on && held === h) held = null; };
  if (isAlone(key)) h.timer = setTimeout(begin, WAITS); else begin();
  return true;
}
export function talkUp(e: KeyboardEvent) {
  if (listener) { eat(e); if (alone && alone === e.code) listener({ key: alone }); return; }
  if (!held || !ends(e.code, held.key)) return;
  eat(e);
  const short = Date.now() - held.at < SHORT;
  if (short && !isAlone(held.key)) toast(`Hold ${talkKeyName(held.key)} while you speak, and release it at the end.`);
  finish(short ? "drop" : "send");
}
/** The release goes to another window. What you said stays, and it is not sent. */
addEventListener("blur", () => finish("keep"));
