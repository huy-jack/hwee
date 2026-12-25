import { exists } from "./api.ts";
import { boxes } from "./boxes.ts";
import { plural } from "./lib.ts";
import { newKey, toast, type Attached } from "./state.ts";

/* The files that wait in a message box, by the name of its draft. They stay when you go to another session, and when the page loads again: a phone does that by itself. Photos are too large for the place of the texts, so they are in the small database of the browser. */

type Saved = { at: number; files: Omit<Attached, "id" | "busy">[] };
/** The server deletes a sent file later than this. */
const KEEP = 14 * 86_400_000;
const lists = new Map<string, Attached[]>(), /** From before the page loaded, so the server can have deleted them. */ old = new WeakSet<Attached>();
/** Always the same list for one draft, so an upload also ends well after you left its box. */
export function filesOf(draft: string): Attached[] {
  let list = lists.get(draft);
  if (!list) lists.set(draft, (list = []));
  return list;
}

/** A new connection each time: Safari ends an open one while the app is in the background. */
async function use<T>(mode: IDBTransactionMode, act: (all: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((done, fail) => { const r = indexedDB.open("hwee", 1); r.onupgradeneeded = () => { r.result.createObjectStore("files"); }; r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
  try {
    return await new Promise((done, fail) => { const t = db.transaction("files", mode), r = act(t.objectStore("files")); t.oncomplete = () => done(r.result); t.onabort = t.onerror = () => fail(t.error); });
  } finally { db.close(); }
}
const others = "BroadcastChannel" in window ? new BroadcastChannel("hwee-files") : null;
let last: Promise<unknown> = Promise.resolve();
/** After each change of the list. An edit gets the files of its message again, so those are not saved. */
export function filesChanged(draft: string) {
  for (const b of Object.values(boxes)) if (b?.draft === draft) b.redraw();
  if (draft.startsWith("draft:edit:")) return;
  last = last.then(async () => {
    const files = filesOf(draft).filter((f) => !f.busy).map(({ id, busy, ...f }) => f);
    await (files.length ? use("readwrite", (all) => all.put({ at: Date.now(), files } satisfies Saved, draft)) : use("readwrite", (all) => all.delete(draft)));
    others?.postMessage(draft);
  }).catch(() => {}); // no room, or a private window: then they last as long as the page
}
const put = (draft: string, saved?: Saved) => {
  const files = (saved?.files ?? []).map((f): Attached => ({ ...f, id: newKey(), busy: false })), list = filesOf(draft);
  for (const f of files) old.add(f);
  list.unshift(...files);
  if (files.length) for (const b of Object.values(boxes)) if (b?.draft === draft) { b.redraw(); checkFiles(draft); }
};
/** Another tab sent them or added one. A box on the screen keeps what it has, as with its text. */
if (others) others.onmessage = async ({ data: draft }) => {
  const shown = () => Object.values(boxes).some((b) => b?.draft === draft);
  if (shown()) return;
  const saved = await use<Saved | undefined>("readonly", (all) => all.get(draft)).catch(() => null);
  if (saved !== null && !shown()) { filesOf(draft).length = 0; put(draft, saved); }
};
export async function loadFiles(): Promise<void> {
  try {
    const [names, all] = await Promise.all([use("readonly", (all) => all.getAllKeys()), use<Saved[]>("readonly", (all) => all.getAll())]);
    all.forEach((saved, i) => { const draft = String(names[i]); if (Date.now() - saved.at < KEEP) put(draft, saved); else filesChanged(draft); });
  } catch { /* a private window */ }
}

/** `of`: the ones to look at. Without it, those from before the page loaded. */
export function checkFiles(draft: string, of?: Attached[]) {
  const list = filesOf(draft), mine = (of ?? list.filter((f) => old.has(f))).filter((f) => f.path);
  for (const f of mine) old.delete(f);
  if (mine.length) void Promise.all(mine.map((f) => exists(f.path!))).then((there) => {
    const lost = mine.filter((f, i) => !there[i] && list.includes(f));
    if (!lost.length) return;
    for (const f of lost) list.splice(list.indexOf(f), 1);
    filesChanged(draft);
    if (Object.values(boxes).some((b) => b?.draft === draft)) toast(`${plural(lost.length, "file")} of this message ${lost.length > 1 ? "are" : "is"} deleted by now.`);
  });
}
