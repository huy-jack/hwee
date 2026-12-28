import { useEffect, useRef, useState, type ReactNode } from "react";
import { hrefOf } from "./actions.tsx";
import { call, message } from "./api.ts";
import { Asked, isSteady, move, type Asks } from "./ask.tsx";
import { ago, joined, plural, sizeText } from "./lib.ts";
import { loadGallery } from "./live.ts";
import { get, toast } from "./state.ts";
import type { AllMedia, Batch, Cleaned, MediaTalk, Piece } from "./types.ts";
import { closeDialog, ErrorLine, Small, Soft } from "./ui.tsx";
import { closeViewer } from "./viewer.tsx";

/* Deleting pictures, videos and sound, and bringing them back. The server decides again for each file. */
export const DAYS = 7;
export const clean = (pieces: Piece[]) => { const v = get().view!; return call<Cleaned>(`/api/sessions/${v.id}/clean`, { profile: v.session!.profile, pieces: pieces.map((p) => ({ id: p.id, size: p.file!.size, changed: p.file!.changed })) }); };
type Back = { done: string[]; kept: { path: string; why: string }[] };
export const putBack = (batch: string, paths?: string[]) => call<Back>("/api/trash/restore", { batch, paths });
export const saysBack = ({ done, kept }: Back) => joined(done.length > 0 && `${plural(done.length, "file")} ${done.length === 1 ? "is" : "are"} back`, kept.length > 0 && `${kept.length} could not come back. ${kept[0].why}`);
/** "2 stayed: It is in Git." */
/** What a delete did, in the place of the button that did it. It comes into view by itself: Undo is no help when you do not see it. */
export function Outcome({ text, undo, busy, children }: { text: string; undo?: (() => void) | false; busy: boolean; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { move(); box.current!.scrollIntoView({ block: "nearest" }); }, [text]);
  return <div className="outcome" ref={box}><span role="status">{text}</span>{undo && <Small label="Undo" sign="undo" disabled={busy} onClick={() => { if (isSteady()) undo(); }} />}{children}</div>;
}
export function Stayed({ of }: { of: Cleaned["kept"] }) {
  if (!of.length) return null;
  return <details className="numbers"><summary>{`${of.length} stayed`}</summary><ul className="uses">{of.map((k, i) => <li key={i}><div><b>{k.name}</b><small>{k.why}</small></div></li>)}</ul></details>;
}
export const day = (at: number) => new Date(at).toLocaleDateString([], { day: "numeric", month: "long" });

/** In the large view and in the window of a file that is gone. */
export function FileTools({ p, done = closeViewer }: { p: Piece; done?: () => void }) {
  const [asks, setAsks] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (fn: () => Promise<string>) => { setBusy(true); try { toast(await fn()); done(); void loadGallery(); } catch (e) { setError(message(e)); setAsks(false); } setBusy(false); };
  const remove = () => run(async () => { const { files, kept } = await clean([p]); if (!files) throw new Error(`It stays. ${kept[0]?.why ?? ""}`); return `Deleted. It can come back for ${DAYS} days.`; });
  const back = () => run(async () => { const r = await putBack(p.deleted!.batch, [p.path]); if (!r.done.length) throw new Error(saysBack(r)); return "The file is back at its place."; });
  if (asks) return <span className="deletes" role="group" aria-label="Delete this file?"><b>{`Delete this file? It can come back for ${DAYS} days.`}</b><button className="btn" type="button" onClick={() => setAsks(false)}>Keep it</button><button className="btn primary" type="button" autoFocus disabled={busy} onClick={remove}>Delete</button></span>;
  return <>{p.deleted ? <Small label="Put it back" sign="undo" disabled={busy} onClick={back} /> : p.file && !p.yours && <Small label="Delete" sign="trash" onClick={() => { setError(""); setAsks(true); }} />}{error && <small className="error" role="alert">{error}</small>}</>;
}

/* ---------- recently deleted ---------- */
const bytes = (b: Batch) => b.files.reduce((n, f) => n + f.size, 0);
/** A row of the Server panel. */
export function TrashRow({ asks }: { asks: Asks }) {
  const [of, setOf] = useState<Batch[] | null>(null), [error, setError] = useState(""), [said, setSaid] = useState(""), [busy, setBusy] = useState(false);
  const load = () => call<{ batches: Batch[] }>("/api/trash").then((r) => setOf(r.batches), (e) => setError(message(e)));
  useEffect(() => { void load(); addEventListener("hwee:deleted", load); return () => removeEventListener("hwee:deleted", load); }, []);
  const files = of?.reduce((n, b) => n + b.files.length, 0) ?? 0, size = of?.reduce((n, b) => n + bytes(b), 0) ?? 0;
  const run = async (fn: () => Promise<string>) => { setBusy(true); setError(""); setSaid(""); try { setSaid(await fn()); } catch (e) { setError(message(e)); } await load(); if (get().view?.session) void loadGallery(); setBusy(false); };
  const empty = () => { if (isSteady()) asks.set({ at: "trash", text: `Delete ${plural(files, "file")} for good? ${sizeText(size)} comes back, and nothing can bring the files back.`, yes: "Delete for good", no: "Keep them", fn: () => run(async () => { await call("/api/trash/empty", {}); return "Emptied"; }) }); };
  return <li className="medias" tabIndex={-1}><div><b>Recently deleted</b><small>{`Pictures, videos and sound that you deleted here. They go for good after ${DAYS} days.`}</small></div>
    <span className="size">{files > 0 && sizeText(size)}</span>{files > 0 && asks.now?.at !== "trash" ? <button className="mini" type="button" aria-label="Empty: Recently deleted" disabled={busy} onClick={empty}>Empty</button> : <span className="mini none" />}
    <div className="below">{said && <small role="status">{said}</small>}{error && <small className="error">{error}</small>}
    {files > 0 && <details className="numbers"><summary>{plural(files, "file")}</summary><ul className="uses">{of!.map((b) => <li key={b.id}><div><b>{b.title || "One file"}</b><small>{joined(plural(b.files.length, "file"), sizeText(bytes(b)), `until ${day(b.at + DAYS * 86_400_000)}`)}</small></div><Small label="Put back" sign="undo" disabled={busy} onClick={() => void run(async () => saysBack(await putBack(b.id)))} /></li>)}</ul></details>}</div><Asked asks={asks} at="trash" /></li>;
}

/* ---------- the pictures of all sessions ---------- */
const AGES = ["All", "Over 7 days", "Over 30 days"], DAYS_OF = [0, 7, 30], FIRST = 12;
const keyOf = (t: MediaTalk) => `${t.profile} ${t.id}`;
export function MediaRow({ asks }: { asks: Asks }) {
  const [now, setNow] = useState<AllMedia | null>(null), [error, setError] = useState(""), [age, setAge] = useState(1), [ticks, setTicks] = useState<ReadonlySet<string>>(new Set()), [all, setAll] = useState(false), [busy, setBusy] = useState(""), [said, setSaid] = useState<{ text: string; batches: string[]; kept: Cleaned["kept"] } | null>(null), on = useRef(true);
  /** Asks until the look is over. It goes on without this page, so it can be over when you come back. */
  const look = async (fresh = false) => {
    setError("");
    try { for (let r = await call<AllMedia>(`/api/allmedia${fresh ? "?fresh=1" : ""}`); on.current; r = await call<AllMedia>("/api/allmedia")) { setNow(r); if (!r.looks) { move(); return; } await new Promise((done) => setTimeout(done, 700)); } }
    catch (e) { setError(message(e)); }
  };
  useEffect(() => { on.current = true; return () => { on.current = false; }; }, []);
  const talks = (now?.talks ?? []).filter((t) => t.checks[age].files > 0).sort((a, b) => b.checks[age].bytes - a.checks[age].bytes), picked = talks.filter((t) => ticks.has(keyOf(t))), size = picked.reduce((n, t) => n + t.checks[age].bytes, 0), files = picked.reduce((n, t) => n + t.checks[age].files, 0), looks = now?.looks;
  const tick = (some: MediaTalk[], on: boolean) => setTicks((was) => { const next = new Set(was); for (const t of some) if (on) next.add(keyOf(t)); else next.delete(keyOf(t)); return next; });
  const remove = async () => {
    setBusy("Deleting…"); setError("");
    try { const r = await call<Omit<Cleaned, "batch"> & { batches: string[] }>("/api/allmedia/clean", { stamp: now!.stamp, days: DAYS_OF[age], talks: picked.map(({ profile, id }) => ({ profile, id })) }); setSaid({ text: `${plural(r.files, "picture")} deleted, ${sizeText(r.bytes)}.`, batches: r.batches, kept: r.kept }); setTicks(new Set()); }
    catch (e) { setError(message(e)); }
    setBusy(""); dispatchEvent(new Event("hwee:deleted")); if (get().view?.session) void loadGallery(); await look(true);
  };
  const undo = async () => {
    setBusy("Putting them back…");
    try { const back = { done: [] as string[], kept: [] as Back["kept"] }; for (const b of said!.batches) { const r = await putBack(b); back.done.push(...r.done); back.kept.push(...r.kept); } setSaid({ text: saysBack(back), batches: [], kept: [] }); } catch (e) { setError(message(e)); }
    setBusy(""); dispatchEvent(new Event("hwee:deleted")); if (get().view?.session) void loadGallery(); await look(true);
  };
  const ask = () => { if (isSteady()) asks.set({ at: "media", text: `Delete ${plural(files, "picture")} of ${plural(picked.length, "session")}, about ${sizeText(size)}? Only pictures in temporary folders that Claude looked at for its own work. They can come back for ${DAYS} days.`, yes: `Delete ${files}`, no: "Keep them", fn: () => void remove() }); };
  return <li className="medias" tabIndex={-1}><div><b>Images and videos of sessions</b><small>{now?.at ? `${plural(now.total.files, "file")} in all profiles. ${now.checks[0].files ? `${now.checks[0].files} are pictures in temporary folders that Claude looked at for its own work (${sizeText(now.checks[0].bytes)}). Pictures in your projects stay.` : "Claude left no pictures of its own work in temporary folders."}` : "Screenshots, pictures, videos and sound that sessions made or used"}</small></div>
    <span className="size">{now?.at ? sizeText(now.total.bytes) : ""}</span>{!now || (!looks && !busy) ? <button className="mini" type="button" aria-label="Look for the images and videos of all sessions" onClick={() => void look(Boolean(now))}>{now ? "Again" : "Look"}</button> : <span className="mini none" />}
    <div className="below">
      {looks && <small role="status">{looks.of ? `Reading conversation ${Math.min(looks.done + 1, looks.of)} of ${looks.of}. The first time can take some minutes.` : "Starting…"}<progress max={looks.of || 1} value={looks.done} /></small>}
      {(error || now?.problem) && <ErrorLine>{error || now?.problem}</ErrorLine>}
      {now !== null && now.at > 0 && now.checks[0].files > 0 && <>
        <div className="chips">{AGES.map((name, i) => <label key={name}><input type="radio" name="mediaage" checked={age === i} onChange={() => { setAge(i); move(); }} /><span>{name}</span></label>)}</div>
        {!talks.length ? <Soft>No pictures of this age.</Soft> : <ul className="uses">
          <li><label><input type="checkbox" checked={picked.length === talks.length} disabled={busy !== "" || Boolean(looks)} ref={(x) => { if (x) x.indeterminate = picked.length > 0 && picked.length < talks.length; }} onChange={(e) => tick(talks, e.target.checked)} /><span><b>{`All ${plural(talks.length, "session")}`}</b></span></label><span className="size">{sizeText(now.checks[age].bytes)}</span></li>
          {(all ? talks : talks.slice(0, FIRST)).map((t) => <li key={keyOf(t)}><label className="tick"><input type="checkbox" aria-label={`Select ${t.title}`} checked={ticks.has(keyOf(t))} disabled={busy !== "" || Boolean(looks)} onChange={(e) => tick([t], e.target.checked)} /></label>
            <div><b><a href={hrefOf(t)} onClick={closeDialog}>{t.title}</a></b><small>{joined(plural(t.checks[age].files, "check"), t.forYou.files > 0 && `${t.forYou.files} for you stay`, ago(t.at) === "now" ? "just now" : `${ago(t.at)} ago`)}</small></div><span className="size">{sizeText(t.checks[age].bytes)}</span></li>)}</ul>}
        {!all && talks.length > FIRST && <button className="btn more" type="button" onClick={() => setAll(true)}>{`Show ${talks.length - FIRST} more`}</button>}
        {picked.length > 0 && asks.now?.at !== "media" && <button className="btn primary" type="button" disabled={busy !== "" || Boolean(looks)} onClick={ask}>{busy || `Delete ${plural(files, "check")} (${sizeText(size)})`}</button>}</>}
      {said && <><Outcome text={said.text} busy={busy !== ""} undo={said.batches.length > 0 && (() => void undo())} /><Stayed of={said.kept} /></>}
    </div><Asked asks={asks} at="media" /></li>;
}
