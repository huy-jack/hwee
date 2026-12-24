import { attempt } from "./api.ts";
import { boxes } from "./boxes.ts";
import { changesPanel } from "./changes.tsx";
import { Icon } from "./icons.tsx";
import { toBottom } from "./layout.tsx";
import { $, dialog, plural, store } from "./lib.ts";
import { review, say } from "./live.ts";
import { get, isCurrent, setNow, toast, useView, withView, type View } from "./state.ts";
import type { Scope } from "./types.ts";
import { closeDialog, panel, Small } from "./ui.tsx";

/* Comments on lines in Changes. They wait on this device until you send them, all in one message. */
export type Place = { folder: string; /** The list you read it in: another list can miss the file. */ scope: Scope; file: string; /** The file as the message names it. */ path: string };
export type Remark = Place & { n: number; removed: boolean; /** The text of the line. A number alone means nothing after the next edit. */ code: string; text: string; /** What you write now. Undefined: its box is closed. */ draft?: string };
export const keyOf = (r: Pick<Remark, "path" | "n" | "removed" | "code">) => `${r.path} ${r.removed ? "-" : "+"}${r.n} ${r.code}`;
export function savedRemarks(id: string): Remark[] { try { return JSON.parse(store.get(`remarks:${id}`, "") || "[]"); } catch { return []; } }
const save = (id: string, list: Remark[]) => store.set(`remarks:${id}`, list.length ? JSON.stringify(list) : "");
/** Also for a session that is no longer on the screen: a message was sent, and then you left. */
function change(v: View, fn: (list: Remark[]) => Remark[]) {
  const list = fn(isCurrent(v) ? get().view!.remarks : savedRemarks(v.id));
  save(v.id, list);
  if (!isCurrent(v)) return;
  setNow(withView({ remarks: list }));
  if (review.waits && !list.some(isOpen)) review.reload?.(); // the files changed while you wrote
}
export const isOpen = (r: Remark) => r.draft !== undefined;
const swap = (r: Remark, to: Remark | null) => change(get().view!, (list) => list.flatMap((x) => (keyOf(x) !== keyOf(r) ? [x] : to ? [to] : [])));
export function openRemark(r: Omit<Remark, "text">) {
  store.set("asked", "yes");
  change(get().view!, (list) => { const was = list.find((x) => keyOf(x) === keyOf(r)); return was ? list.map((x) => (x === was ? { ...x, draft: x.draft ?? x.text } : x)) : [...list, { ...r, text: "", draft: "" }]; });
  $<HTMLTextAreaElement>(`[data-remark="${CSS.escape(keyOf(r))}"] textarea`)?.focus(); // now, or a phone does not open its keyboard
}
/** A box that is still open counts too, when there is something in it. */
const closed = (list: Remark[]) => list.map(({ draft, ...r }) => ({ ...r, text: (draft ?? r.text).trim() })).filter((r) => r.text)
  .sort((a, b) => a.path.localeCompare(b.path) || a.n - b.n || Number(b.removed) - Number(a.removed));

const nameOf = (r: Remark) => `${r.removed ? "removed line" : "line"} ${r.n}`;
export function messageOf(list: Remark[], note = ""): string {
  const one = (r: Remark, i: number) => `${list.length > 1 ? `${i + 1}. ` : ""}\`${r.path}\` ${nameOf(r)}${r.code.trim() ? `\n> ${r.code.trim().slice(0, 300)}` : ""}\n${r.text}`;
  return [list.length > 1 && "My comments on the changes:", ...list.map(one), note.trim()].filter(Boolean).join("\n\n");
}
async function send(list: Remark[], note = "") {
  const v = get().view!, sent = new Set(list.map(keyOf));
  await say(messageOf(list, note));
  change(v, (now) => now.filter((r) => !sent.has(keyOf(r))));
  if (isCurrent(v)) toast(`${list.length > 1 ? `${list.length} comments are` : "The comment is"} sent to Claude.`);
}

/** One comment, or the box where you write it. `away`: the line is not in the lines above it. */
export function RemarkBox({ r, away = false, inList = false }: { r: Remark; away?: boolean; inList?: boolean }) {
  const key = keyOf(r), says = `Comment on ${nameOf(r)}`;
  if (!isOpen(r)) return <section className="remark" data-remark={key} aria-label={says}>{away && <small>{`On ${nameOf(r)}, which is not in these lines now`}</small>}<p>{r.text}</p>
    <span><Small label="Edit" sign="pencil" onClick={() => openRemark(r)} /><Small label="Remove" sign="close" onClick={() => swap(r, null)} /></span></section>;
  const now = () => ({ ...r, text: r.draft!.trim(), draft: undefined }), cancel = () => swap(r, r.text ? { ...r, draft: undefined } : null), add = () => { if (r.draft!.trim()) swap(r, now()); else cancel(); };
  // What you type goes into `r` itself: to draw a long file again for each letter would be slow.
  return <form className="remark" data-remark={key} aria-label={says} onSubmit={(e) => { e.preventDefault(); add(); }}>
    {away && <small>{`On ${nameOf(r)}, which is not in these lines now`}</small>}
    <textarea defaultValue={r.draft} rows={3} placeholder={says} aria-label={says} onInput={(e) => { r.draft = e.currentTarget.value; save(get().view!.id, get().view!.remarks); }} onKeyDown={(e) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (r.draft === r.text) cancel(); } // it never throws away what you wrote
    }} />
    <div><button className="btn" type="button" onClick={cancel}>Cancel</button>
      {!inList && <button className="btn" type="button" onClick={(e) => { if (r.draft!.trim()) void attempt(e.currentTarget, () => send([now()])); }}>Send now</button>}
      <button className="btn primary" type="submit">{inList || r.text ? "Save" : "Add comment"}</button></div>
  </form>;
}

/** Stays at the bottom of Changes while comments wait. */
export function RemarkBar({ back }: { back: () => void }) {
  const n = useView((v) => v.remarks).filter((r) => r.text).length;
  const go = () => { const v = get().view!; change(v, closed); void panel("Your comments", <List back={back} />, { kind: "diff", doc: true }); };
  return n > 0 && boxes.session && <div className="remarkbar"><span><Icon name="note" />{plural(n, "comment")}</span><button className="btn primary" type="button" onClick={go}>Review and send</button></div>;
}
function List({ back }: { back: () => void }) {
  const list = useView((v) => v.remarks), v = get().view!, note = `remarks-note:${v.id}`;
  const sendAll = (button: HTMLButtonElement) => attempt(button, async () => {
    const all = closed(get().view!.remarks);
    if (!all.length) return back();
    await send(all, store.get(note, "")); store.set(note, "");
    if (!isCurrent(v)) return;
    if (dialog().open) closeDialog(); else back();
    toBottom();
  });
  return <>
    <div className="dochead"><small>{list.length ? `${plural(list.length, "comment")}, not sent yet` : "No comments"}</small><span><Small label="Back" sign="back" onClick={back} /></span></div>
    {list.map((r) => <section key={keyOf(r)} className="remarked">
      <button type="button" title="Show this line" onClick={() => changesPanel(r.folder, r.scope, r.file)}><b>{r.path}</b><small>{nameOf(r)}</small></button>
      {r.code.trim() && <code>{r.code.trim()}</code>}<RemarkBox r={r} inList /></section>)}
    {list.length > 0 && <><label className="remarknote">About all of it<textarea defaultValue={store.get(note, "")} rows={2} placeholder="Not needed. For example: then run the tests." onInput={(e) => store.set(note, e.currentTarget.value)} /></label>
      <div className="actions"><button className="btn primary" type="button" onClick={(e) => void sendAll(e.currentTarget)}>{`Send ${plural(list.length, "comment")} to Claude`}</button></div></>}
  </>;
}
