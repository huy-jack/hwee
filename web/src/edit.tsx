import { exists, refreshList } from "./api.ts";
import { boxes, write } from "./boxes.ts";
import { plural, store } from "./lib.ts";
import { apart, type Log, type UserBlock } from "./log.ts";
import { get, isCurrent, newKey, sawUntil, setView, toast, useView, type Attached, type View } from "./state.ts";
import { forget, sendOnce } from "./send.ts";
import { rest } from "./text.ts";
import type { Session } from "./types.ts";

/* You change a message that Claude has answered already. Nothing happens before you send it: then a new session starts from right before that message, and this one closes. */

/** A message as it was sent: the text names the paths of its files. */
export type Sent = { text: string; photos: { data: string; thumb: string }[] };
export const join = (texts: string[]) => texts.filter((t) => t.trim()).join("\n\n");
const line = (path: string) => `@"${path}"`;
export const whole = (b: { text: string; files: { path?: string }[] }) => [b.text, ...b.files.flatMap((f) => (f.path ? [line(f.path)] : []))].filter(Boolean).join("\n");
export const asFile = (f: { name: string; path: string }): Attached => ({ ...f, id: newKey(), busy: false, photo: false });
export const asPhoto = ({ data, thumb }: Sent["photos"][number]): Attached => ({ id: newKey(), name: "photo", busy: false, photo: true, data, thumb });

const PHOTO = /^\[image\]$/gm;
/** What you wrote yourself. The saved conversation has only a word for a photo. */
export const wordsOf = (b: UserBlock) => b.text.replace(PHOTO, "").trim();
export const photosOf = (b: UserBlock) => b.photos.length || (b.text.match(PHOTO)?.length ?? 0);
/** Loads the photos of a message from the saved conversation into the box. They show there at once, so the message does not go out without them. */
export function bringPhotos(v: View, b: UserBlock) {
  const of = photosOf(b);
  if (!of || !b.uuid || !isCurrent(v)) return;
  void boxes.session?.bring(Array.from({ length: of }, (_, n) => ({ name: "photo", photo: true, file: async () => {
    const res = await fetch(`/api/sessions/${v.id}/photo?profile=${v.session!.profile}&uuid=${b.uuid}&n=${n}&of=${of}`).catch(() => null);
    if (!res?.ok) throw new Error("A photo of this message is not there any more. Add it again if you need it.");
    const data = await res.blob();
    return new File([data], "photo", { type: data.type });
  } })));
}

/* A phone can load the page again while you write, so the browser keeps which message you edit. The edit has its own draft: what was in the box before stays in the normal one, which the list shows too. */
export const savedEdit = (id: string) => store.get(`edit:${id}`, "");
const editDraft = (id: string) => `draft:edit:${id}`;
/** Where the text of the message box is kept. */
export const draftOf = (id: string) => (savedEdit(id) ? editDraft(id) : `draft:${id}`);
/** Files that wait for the end of an edit, or until you look at their session. The browser cannot keep photos, so they last as long as the page. */
const aside = new Map<string, Attached[]>();
function takeAside(id: string): Attached[] { const files = aside.get(id) ?? []; aside.delete(id); return files; }
export const filesFor = (id: string) => (savedEdit(id) ? [] : takeAside(id));
/** Messages that come back while their box is not on the screen, or while you edit another one in it. */
export function setAside(id: string, sent: Sent[]) {
  aside.set(id, [...sent.flatMap((s) => s.photos).map(asPhoto), ...(aside.get(id) ?? [])]);
  store.set(`draft:${id}`, join([...sent.map((s) => s.text), store.get(`draft:${id}`, "")]));
}
function endEdit(id: string) {
  store.drop(`edit:${id}`); store.drop(editDraft(id)); forget(editDraft(id));
  if (get().view?.id === id) setView({ edit: "" });
}

export function startEdit(b: UserBlock) {
  const v = get().view!, box = boxes.session;
  if (!box) return;
  if (!savedEdit(v.id)) { aside.set(v.id, v.files.filter((f) => !f.path)); store.set(`draft:${v.id}`, whole({ text: box.text.value, files: v.files })); }
  v.files.length = 0;
  store.set(`edit:${v.id}`, b.uuid!); setView({ edit: b.uuid! });
  bringFiles(v, b);
  write(box, wordsOf(b)); // in the same tap, or an iPhone does not open its keyboard
}
function bringFiles(v: View, b: UserBlock) {
  const mine = b.files.map(asFile);
  v.files.push(...mine); boxes.session?.redraw();
  bringPhotos(v, b);
  void Promise.all(mine.map((f) => exists(f.path!))).then((there) => {
    const lost = mine.filter((f, i) => !there[i] && v.files.includes(f));
    if (!lost.length) return;
    for (const f of lost) v.files.splice(v.files.indexOf(f), 1);
    if (isCurrent(v)) { boxes.session?.redraw(); toast(`${plural(lost.length, "file")} of this message ${lost.length > 1 ? "are" : "is"} deleted by now.`); }
  });
}
/** After you come back to a session, or load the page again: the text is still there, its files are not. */
export function goOnEditing() {
  const v = get().view!, b = v.log.blocks.find((x) => x.kind === "user" && x.uuid === v.edit);
  if (v.edit && b?.kind === "user" && !v.files.length) bringFiles(v, b);
}
/** What was in the box before comes back. */
export function cancelEdit() {
  const v = get().view!, box = boxes.session, { text, files } = apart(store.get(`draft:${v.id}`, ""));
  endEdit(v.id);
  v.files.length = 0; v.files.push(...files.map(asFile), ...takeAside(v.id));
  if (!box) return;
  box.text.value = text; box.changed(); box.redraw();
}
export async function sendEdit(v: View, uuid: string, message: { text: string; photos: object[] }, typed: string, sent: Attached[]) {
  const { text: words, photos } = message, { session: s, back } = await sendOnce<{ session: Session; back: Sent[] }>(editDraft(v.id), `/api/sessions/${v.id}/edit`, { uuid, ...message }, { uuid, text: words, photos });
  // What you wrote before the edit, what still waited, and what you wrote since you pressed Send, go along to the new session.
  const { text, files } = apart(join([...back.map((b) => b.text), store.get(`draft:${v.id}`, ""), rest(store.get(editDraft(v.id), ""), typed)])), more = [...v.files.filter((f) => !sent.includes(f)), ...files.map(asFile), ...back.flatMap((b) => b.photos).map(asPhoto), ...takeAside(v.id)];
  aside.set(s.id, more); store.set(`draft:${s.id}`, text); store.set(`draft:${v.id}`, "");
  endEdit(v.id); v.files.length = 0;
  if (!isCurrent(v)) return void refreshList();
  boxes.session?.clear(); sawUntil(v.id, get().view!.readTo); await refreshList();
  if (!isCurrent(v)) return;
  location.hash = `#/s/${s.profile}/${s.id}`;
  toast(`This is the new session. The one from before is in the list.${text || more.length ? " What you did not send yet is in the message box." : ""}`);
}

/** How many files Claude edited after that message. */
function editedSince(log: Log, uuid: string): number {
  const at = log.blocks.findIndex((b) => b.kind === "user" && b.uuid === uuid);
  return at < 0 ? 0 : new Set(log.blocks.slice(at).flatMap((b) => (b.kind === "steps" ? b.tools.filter((t) => t.kind === "edit" && !t.failed).map((t) => t.path) : []))).size;
}
/** Above the message box, as long as you edit. */
export function Editing({ uuid }: { uuid: string }) {
  const files = useView((v) => editedSince(v.log, uuid)), works = useView((v) => v.work.length > 0);
  return <div className="box locked editing"><p><b>You edit an earlier message.</b> {`Send starts a new session from there, and this one closes${works ? ", with everything that runs in it" : ""}. Files do not go back${files ? `: Claude edited ${plural(files, "file")} since then` : ""}.`}</p><button className="btn" type="button" onClick={cancelEdit}>Cancel</button></div>;
}
