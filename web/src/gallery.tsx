import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { call, message } from "./api.ts";
import { Asked, isSteady, move, useAsks, useBack } from "./ask.tsx";
import { Outcome, clean, DAYS, putBack, saysBack, Stayed } from "./clean.tsx";
import { Icon } from "./icons.tsx";
import { ago, joined, plural, sizeText } from "./lib.ts";
import { loadGallery } from "./live.ts";
import { isThere, openPieces, Tiles } from "./media.tsx";
import { get, toast, useView } from "./state.ts";
import type { Cleaned, Gallery, Piece, PictureGroup } from "./types.ts";
import { ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* The pictures, videos and sound of a session, in the sidebar and in a panel of their own. One group is one message of yours and what came out of it. */

const NONE: PictureGroup[] = [];
/** Only what still has something to show. */
export function groupsOf(g: Gallery | null | undefined, forYou = false): PictureGroup[] {
  return (g?.groups ?? NONE).flatMap((x) => { const pieces = x.pieces.filter((p) => isThere(p) && (p.forYou || !forYou)); return pieces.length ? [{ ...x, pieces }] : []; });
}
export const countOf = (groups: PictureGroup[]) => groups.reduce((n, g) => n + g.pieces.length, 0);
/** What they take on the disk. A file can be in two groups. */
export function bytesOf(pieces: Piece[]): number { return [...new Map(pieces.flatMap((p) => (p.file && p.show === "file" ? [[p.path, p.file.size] as const] : []))).values()].reduce((n, x) => n + x, 0); }
const titleOf = (g: PictureGroup) => g.text || "Before your first message";
const when = (at: number) => (ago(at) === "now" ? "now" : ago(at));

/* ---------- in the sidebar ---------- */
const SIDE = 4, EARLIER = 2;
type RowKind = (props: { go: string; sign: ReactNode; label: ReactNode; end?: ReactNode; fn: () => void }) => ReactNode;
/** The newest pictures for you, two groups before them, and the way to all. */
export function PictureCard({ Row }: { Row: RowKind }) {
  const gallery = useView((v) => v.gallery), { mine, all } = useMemo(() => ({ mine: groupsOf(gallery, true), all: groupsOf(gallery) }), [gallery]), total = countOf(all), size = bytesOf(all.flatMap((g) => g.pieces)), [first, ...rest] = mine;
  if (!total) return null;
  return <section><h4>{first ? "For you" : "Images and videos"}{first && <small>{countOf(mine)}</small>}</h4>
    {first && <><p className="asked1">{titleOf(first)}</p><Tiles of={first.pieces.slice(0, SIDE)} height={110} open={(p) => openPieces(first.pieces, p)} marks={false} /></>}
    {first && first.pieces.length > SIDE && <Row go={`pictures ${first.id}`} sign="image" label={`${first.pieces.length - SIDE} more from this message`} fn={() => galleryPanel(first.id)} />}
    {rest.slice(0, EARLIER).map((g) => <Row key={g.id} go={`pictures ${g.id}`} sign="image" label={titleOf(g)} end={joined(g.pieces.length, when(g.at))} fn={() => galleryPanel(g.id)} />)}
    <Row go="pictures" sign="folder" label="All images and videos" end={joined(total, size > 0 && sizeText(size))} fn={() => galleryPanel()} />
  </section>;
}

/* ---------- the panel ---------- */
const OPEN = 30;
export const galleryPanel = (group?: number) => void panel("Images and videos", <Pictures group={group} />, { kind: "shots", doc: true });
/** What you chose to delete. Null: you only look. */
type Pick = { on: ReadonlySet<string>; /** Why a piece has to stay, by its id. Null: not known yet. */ locks: Record<string, string> | null } | null;
const mayGo = (pick: Pick, p: Piece) => Boolean(pick?.locks && p.file && !pick.locks[p.id]);
/** The same file can be in two groups. It goes once. */
const filesOf = (pieces: Piece[]) => [...new Map(pieces.map((p) => [p.path, p])).values()];
/** The groups that you opened or folded, by their id. */
type Folds = Record<number, boolean>;
function Pictures({ group }: { group?: number }) {
  const gallery = useView((v) => v.gallery), mine = useMemo(() => groupsOf(gallery, true), [gallery]), every = useMemo(() => groupsOf(gallery), [gallery]);
  const [all, setAll] = useState(!mine.length || (group !== undefined && !mine.some((g) => g.id === group))), [text, setText] = useState(""), [folds, setFolds] = useState<Folds>(group === undefined ? {} : { [group]: true }), [during, setDuring] = useState<Folds>({}) /* the same during this search: it does not count after it */, box = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<Pick>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [said, setSaid] = useState<{ text: string; batch: string | null; kept: Cleaned["kept"] } | null>(null), asks = useAsks();
  useBack(pick !== null && !asks.now, () => { setPick(null); return true; });
  const shownIn = useMemo(() => new Set(every.flatMap((g) => g.pieces).filter((p) => p.forYou).map((p) => p.path)), [every]);
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean), searching = words.length > 0, folded = searching ? during : folds, fits = (p: Piece) => words.every((w) => `${p.name} ${p.path}`.toLowerCase().includes(w));
  const groups = (all ? every : mine).flatMap((g) => { const pieces = words.length ? g.pieces.filter(fits) : g.pieces; return pieces.length ? [{ ...g, pieces }] : []; });
  // The newest group is open. For you: as many as are quick to look through. A search opens all: what it finds must be in sight.
  let sum = 0;
  const isOpen = (g: PictureGroup, i: number) => { sum += g.pieces.length; return folded[g.id] ?? (searching || i === 0 || (!all && sum <= OPEN)); };
  // On a phone the window opens after this is drawn. Only then it can scroll.
  useEffect(() => { if (group === undefined) return; const later = requestAnimationFrame(() => box.current?.querySelector(`[data-group="${group}"]`)?.scrollIntoView({ block: "start" })); return () => cancelAnimationFrame(later); }, []);

  const start = async () => {
    setError(""); setSaid(null); setPick({ on: new Set(), locks: null });
    const v = get().view!;
    try { const { locks } = await call<{ locks: Record<string, string> }>(`/api/sessions/${v.id}/locks?profile=${v.session!.profile}`); setPick((was) => was && { ...was, locks }); } catch (e) { setPick(null); setError(message(e)); }
  };
  const tick = (pieces: Piece[], on: boolean) => setPick((was) => { if (!was) return was; const next = new Set(was.on); for (const p of pieces) if (on) next.add(p.id); else next.delete(p.id); return { ...was, on: next }; });
  const chosen = filesOf(every.flatMap((g) => g.pieces).filter((p) => pick?.on.has(p.id) && mayGo(pick, p))), size = chosen.reduce((n, p) => n + p.file!.size, 0), shown = chosen.filter((p) => p.forYou).length;
  const after = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(message(e)); } await loadGallery(); move(); setBusy(false); };
  const remove = () => after(async () => { const { files, bytes, batch, kept } = await clean(chosen); setSaid({ text: files ? `${plural(files, "file")} deleted, ${sizeText(bytes)}. ${files === 1 ? "It" : "They"} can come back for ${DAYS} days.` : "Nothing was deleted.", batch, kept }); setPick(null); });
  const undo = () => after(async () => setSaid({ text: saysBack(await putBack(said!.batch!)), batch: null, kept: [] }));
  const ask = () => { if (isSteady()) asks.set({ at: "pictures", text: `Delete ${plural(chosen.length, "file")}, ${sizeText(size)}?${shown ? ` ${shown === chosen.length ? (shown === 1 ? "It is" : "All of them are") : shown === 1 ? "1 of them is" : `${shown} of them are`} for you.` : ""}`, yes: `Delete ${chosen.length}`, no: "Keep them", fn: () => void remove() }); };
  return <div className={pick ? "gallery picking" : "gallery"} ref={box}>
    <div className="dochead"><div className="tabs">{([[false, "For you", countOf(mine)], [true, "All", countOf(every)]] as const).map(([on, name, n]) => <button key={name} className="tab" type="button" aria-pressed={all === on} disabled={!n} onClick={() => setAll(on)}>{`${name} ${n}`}</button>)}</div>
      <input type="search" value={text} placeholder="Find by name" aria-label="Find a picture by its name" onChange={(e) => { setText(e.target.value); setDuring({}); }} />
      {every.length > 0 && !pick && <Small label="Select" sign="yes" title="Choose files to delete" disabled={busy} onClick={() => void start()} />}</div>
    {error && <ErrorLine>{error}</ErrorLine>}
    {!groups.length && <Soft>{gallery === undefined ? "Loading…" : words.length ? "No name matches." : "There are no pictures in this conversation."}</Soft>}
    {groups.map((g, i) => <Group key={g.id} g={g} shown={shownIn} all={all} open={isOpen(g, i)} fold={(on) => (searching ? setDuring : setFolds)({ ...folded, [g.id]: on })} pick={pick} tick={tick} />)}
    {pick && <div className="pickbar" tabIndex={-1}>{asks.now ? <Asked asks={asks} at="pictures" /> : <><span role="status">{busy ? "Deleting…" : !pick.locks ? "Looking which files may go…" : chosen.length ? `${plural(chosen.length, "file")}, ${sizeText(size)}` : "Choose what to delete. A lock says why a file has to stay."}</span>
      <button className="btn" type="button" disabled={busy} onClick={() => setPick(null)}>Cancel</button><button className="btn primary" type="button" disabled={!chosen.length || busy} onClick={ask}>{chosen.length ? `Delete ${chosen.length}` : "Delete"}</button></>}</div>}
    {said && !pick && <div className="pickbar"><Outcome text={said.text} busy={busy} undo={said.batch !== null && (() => void undo())}><button className="ico" type="button" aria-label="Close this line" onClick={() => setSaid(null)}><Icon name="close" /></button></Outcome><Stayed of={said.kept} /></div>}
  </div>;
}
type GroupProps = { g: PictureGroup; /** The files that any answer shows. */ shown: Set<string>; all: boolean; open: boolean; fold: (on: boolean) => void; pick: Pick; tick: (pieces: Piece[], on: boolean) => void };
function Group({ g, shown, all, open, fold, pick, tick }: GroupProps) {
  const mine = g.pieces.filter((p) => p.forYou), checks = g.pieces.filter((p) => !p.forYou), size = bytesOf(g.pieces);
  // Not what an answer to another message shows. Only pictures: a video or a sound can be finished work that no answer named.
  const free = checks.filter((p) => p.kind === "image" && mayGo(pick, p) && !shown.has(p.path)), allOn = free.length > 0 && free.every((p) => pick!.on.has(p.id));
  const press = (p: Piece) => { if (!pick) openPieces(g.pieces, p); else if (mayGo(pick, p)) tick([p], !pick.on.has(p.id)); else if (pick.locks) toast(`${p.name} has to stay. ${pick.locks[p.id] ?? ""}`); };
  const over = pick ? (p: Piece) => (mayGo(pick, p) ? <label className="picktick"><input type="checkbox" aria-label={`Select ${p.name}`} checked={pick.on.has(p.id)} onChange={(e) => tick([p], e.target.checked)} /></label> : pick.locks && <span className="picktick" title={pick.locks[p.id]}><Icon name="lock" /></span>) : undefined;
  return <section className="req" data-group={g.id}>
    <h4><button type="button" aria-expanded={open} onClick={() => fold(!open)}><Icon name={open ? "down" : "right"} /><b>{titleOf(g)}</b><small>{joined(all && mine.length > 0 && `${mine.length} for you`, all && checks.length > 0 && plural(checks.length, "check"), !all && g.pieces.length, size > 0 && sizeText(size), when(g.at))}</small></button></h4>
    {all && free.length > 0 && <button className="btn picks1" type="button" aria-pressed={allOn} onClick={() => tick(free, !allOn)}>{`${allOn ? "Unselect" : "Select"} the checks (${free.length})`}</button>}
    {open && <>{all && mine.length > 0 && checks.length > 0 && <p className="sub">For you</p>}<Tiles of={mine} height={140} open={press} over={over} />
      {checks.length > 0 && <><p className="sub">Claude's checks</p><Tiles of={checks} height={140} open={press} note={(p) => when(p.at)} over={over} /></>}</>}
  </section>;
}
