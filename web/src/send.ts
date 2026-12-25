import { call } from "./api.ts";
import { boxes } from "./boxes.ts";
import { filesChanged, filesOf } from "./kept.ts";
import { store } from "./lib.ts";
import type { Attached } from "./state.ts";
import { rest } from "./text.ts";

/* A message goes to Claude once, also when its answer got lost on the way and you send it again. */

type Again = { key: string; sum: string; at: number };
const KEEP = 10 * 60_000, of = (draft: string) => `once:${draft}`;
/** The browser can do SHA only on an https:// address. This is only to see if you changed something. */
function sumOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `${text.length} ${(a >>> 0).toString(36)} ${(b >>> 0).toString(36)}`;
}
/** The key of what is in the box now. The same message has the same one until it went out, for 10 minutes, and also after the page loaded again. */
function keyOf(draft: string, what: object): string {
  const sum = sumOf(JSON.stringify(what)), now = Date.now();
  let was: Again | null = null;
  try { was = JSON.parse(store.get(of(draft), "null")); } catch { /* as if there is none */ }
  if (was?.sum === sum && now - was.at < KEEP) return was.key;
  const key = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, "0")).join("");
  store.set(of(draft), JSON.stringify({ key, sum, at: now } satisfies Again));
  return key;
}
/** An empty box: the same words after it are a new message. */
export const forget = (draft: string) => store.drop(of(draft));
/** `what` makes it this message and no other one. Your other choices can change before you send it again. */
export async function sendOnce<T>(draft: string, path: string, body: object, what: object): Promise<T> {
  const data = await call<T>(path, body, undefined, keyOf(draft, what));
  forget(draft);
  return data;
}

/** It went out, so it leaves its box. What you wrote or added since then stays, also when you are not there any more. */
export function wentOut(draft: string, text: string, files: Attached[]) {
  const there = Object.values(boxes).filter((b) => b?.draft === draft), list = filesOf(draft);
  for (const f of files) if (list.includes(f)) list.splice(list.indexOf(f), 1);
  for (const b of there) b!.took(text);
  if (!there.length) store.set(draft, rest(store.get(draft, ""), text));
  if (files.length) filesChanged(draft);
}
