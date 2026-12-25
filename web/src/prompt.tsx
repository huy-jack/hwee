import { useEffect, useState } from "react";
import { attempt, call, exists, loadSaved } from "./api.ts";
import { boxes, write } from "./boxes.ts";
import { asFile, asPhoto, bringPhotos, join, photosOf, savedEdit, setAside, startEdit, whole, wordsOf, type Sent } from "./edit.tsx";
import { filesChanged, filesOf } from "./kept.ts";
import { fine } from "./lib.ts";
import { apart, type UserBlock } from "./log.ts";
import { Painted } from "./painter.tsx";
import { Icon } from "./icons.tsx";
import { get, isCurrent, set, toast, useApp, useView, type View } from "./state.ts";
import { CopyButton, Small } from "./ui.tsx";

/* What you wrote, and what you can do with it: copy it, use it again, save it, and as long as Claude has not read it, change it or take it back. */

/** Puts messages in the box, before what you wrote there since then. When you went to another session, the text waits in the box of its own one. While you edit an earlier message they wait for the end of that, but not with `here`. */
export function giveBack(v: View, sent: Sent[], here = false) {
  if (!sent.length) return;
  const box = boxes.session;
  if (!isCurrent(v) || !box || (savedEdit(v.id) && !here)) return setAside(v.id, sent);
  const parts = sent.map((s) => apart(s.text)), text = join([...parts.map((p) => p.text), box.text.value]);
  filesOf(box.draft).push(...parts.flatMap((p) => p.files).map(asFile), ...sent.flatMap((s) => s.photos).map(asPhoto)); filesChanged(box.draft);
  if (fine()) return write(box, text);
  box.text.value = text; box.changed(); // on a phone the focus would open the keyboard over the conversation
}

/** The small buttons are open on one message at a time. With a mouse they show by themselves. */
let shut: (() => void) | null = null;
export function User({ b }: { b: UserBlock }) {
  const [on, setOn] = useState(false);
  const tap = (e: React.MouseEvent) => {
    if (matchMedia("(hover: hover) and (pointer: fine)").matches || (e.target as Element).closest("button") || getSelection()?.isCollapsed === false) return;
    if (!on) { shut?.(); shut = () => setOn(false); }
    setOn(!on);
  };
  const edited = useView((v) => Boolean(b.uuid) && v.edit === b.uuid);
  return <div className={["user", b.queued && "queued", on && "on", edited && "edited"].filter(Boolean).join(" ")} onClick={tap}>
    {b.photos.length > 0 && <div className="sent">{b.photos.map((src, i) => <img key={i} src={src} alt="Photo you sent" />)}</div>}
    {b.files.length > 0 && <div className="sent">{b.files.map((f, i) => <span key={i}><Icon name="page" />{f.name}</span>)}</div>}
    <Painted text={b.text} />
    <Acts b={b} close={() => setOn(false)} />
    {b.queued && b.uuid && <Waiting b={b} uuid={b.uuid} />}
  </div>;
}
const MAX_SAVED = 2_000; // the server keeps this much
function Acts({ b, close }: { b: UserBlock; close: () => void }) {
  const text = wordsOf(b), photos = photosOf(b) > 0, comeBack = photos && Boolean(b.uuid);
  const writes = useView((v) => v.session?.control === "full" || v.session?.control === "resume") && !b.queued && Boolean(text || b.files.length || comeBack), edits = useView((v) => v.edits) && writes && b.uuid && !b.mid;
  const [p] = useState(() => get().profile), saved = useApp((s) => s.saved[p]?.includes(text));
  const again = (e: React.MouseEvent<HTMLButtonElement>) => void attempt(e.currentTarget, async () => {
    const v = get().view!, there = await Promise.all(b.files.map((f) => exists(f.path))), files = b.files.filter((_, i) => there[i]), lost = b.files.length - files.length;
    giveBack(v, [{ text: whole({ text, files }), photos: [] }], true); bringPhotos(v, b); close();
    const gone = [photos && !comeBack && "photos", lost > 0 && "files that are deleted by now"].filter(Boolean).join(" and ");
    if (gone) toast(`In the message box, without its ${gone}.`);
  });
  const save = () => void attempt(null /* "Saved" keeps the button off, and `attempt` would turn it on again */, async () => {
    if (text.length > MAX_SAVED) throw new Error(`Too long to save: ${text.length.toLocaleString("en")} characters, and a saved prompt has at most ${MAX_SAVED.toLocaleString("en")}.`);
    const { prompts } = await call<{ prompts: string[] }>("/api/prompts/add", { profile: p, text });
    set({ saved: { ...get().saved, [p]: prompts } });
  });
  useEffect(() => void loadSaved(p), [p]);
  if (!text && !writes) return null;
  return <span className="acts">
    {text && <CopyButton text={() => text} title="Copy" />}
    {edits && <Small label="Edit" sign="pencil" title="Change it, and go on from here in a new session" onClick={() => { close(); startEdit(b); }} />}
    {writes && <Small label="Use again" sign="use" title="Put it in the message box again" onClick={again} />}
    {text && <Small label={saved ? "Saved" : "Save"} sign={saved ? "check" : "save"} title={saved ? "In your saved prompts" : "Add to your saved prompts"} disabled={saved} onClick={save} />}
  </span>;
}
/** Until Claude reads it, you can change your mind. */
function Waiting({ b, uuid }: { b: UserBlock; uuid: string }) {
  // They all go together, so only the last one has the button.
  const waits = useView((v) => { const all = v.log.blocks.filter((x) => x.kind === "user" && x.queued) as UserBlock[]; return all.at(-1)?.uuid === uuid ? all.length : 0; });
  const take = (edit: boolean) => (e: React.MouseEvent<HTMLButtonElement>) => void attempt(e.currentTarget, async () => {
    const v = get().view!, { photos } = await call<Sent>(`/api/sessions/${v.id}/takeback`, { uuid });
    if (!edit) return;
    giveBack(v, [{ text: whole(b), photos }]);
    if (savedEdit(v.id)) toast("It is in the message box after this edit."); else if (isCurrent(v)) boxes.session?.text.focus();
  });
  const now = (e: React.MouseEvent<HTMLButtonElement>) => void attempt(e.currentTarget, () => call(`/api/sessions/${get().view!.id}/interrupt`, { waits: uuid }));
  return <span className="waiting">Queued{waits > 0 && <button type="button" title="Stops what runs now, and Claude reads this next" onClick={now}>{waits > 1 ? "Send all now" : "Send now"}</button>}<button type="button" onClick={take(true)}>Edit</button><button type="button" onClick={take(false)}>Cancel</button></span>;
}
