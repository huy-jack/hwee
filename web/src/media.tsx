import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { call, message } from "./api.ts";
import { asButton, KEYS_SAY } from "./cards.tsx";
import { day, FileTools } from "./clean.tsx";
import { galleryPanel } from "./gallery.tsx";
import { Icon } from "./icons.tsx";
import { keepLine, keepStill, leaveReview } from "./layout.tsx";
import { ago, changedAgo, dialog, fileName, joined, plural, sizeText } from "./lib.ts";
import { MEDIA, type SetSpot } from "./markdown.tsx";
import { get, toast, useView, type View } from "./state.ts";
import type { Gallery, Piece } from "./types.ts";
import { closeDialog, CopyButton, ErrorLine, panel, Soft } from "./ui.tsx";
import { openViewer, type Frame } from "./viewer.tsx";

/* Pictures, videos and sound: as tiles in the answer and in the panel, and as a frame of the large view. */

/* ---------- where a picture comes from ---------- */
const fileSrc = (p: { path: string; kind: Piece["kind"] }, changed: number) => `/api/${p.kind === "image" ? "image" : "media"}?path=${encodeURIComponent(p.path)}&v=${Math.round(changed)}`;
const shotSrc = (v: View, key: string) => `/api/sessions/${v.id}/shot?profile=${v.session!.profile}&key=${key}`;
const srcOf = (v: View, p: Piece) => (p.show === "copy" ? shotSrc(v, p.copy) : fileSrc(p, p.file?.changed ?? 0));
export const isThere = (p: Piece) => p.show === "file" || p.show === "copy";
export const marksOf = (p: Piece) => [p.older ? "Older version" : p.later ? "Changed later" : p.show === "copy" && p.path ? "Saved copy" : ""].filter(Boolean);
/** Its place in the conversation, when that is on the page. */
function answerOf(id: string) {
  const at = document.querySelector<HTMLElement>(`#log [data-piece="${id}"]`);
  return at ? () => { if (dialog().open) closeDialog(); at.scrollIntoView({ block: "center" }); at.querySelector<HTMLElement>("button, audio")?.focus({ preventScroll: true }); } : undefined;
}
export function frameOf(v: View, p: Piece): Frame {
  return { key: p.id, kind: p.kind, name: p.name, src: srcOf(v, p), width: p.width, height: p.height, path: p.path, marks: marksOf(p), goTo: answerOf(p.id), more: <FileTools key={p.id} p={p} />,
    about: joined(p.width > 0 && `${p.width} × ${p.height}`, p.show === "file" && p.file && sizeText(p.file.size), p.show === "file" && p.file ? changedAgo(p.file.changed) : `from ${ago(p.at) === "now" ? "just now" : `${ago(p.at)} ago`}`),
    ...(p.show === "copy" && p.file && { now: fileSrc(p, p.file.changed) }) };
}
/** Opens one of these, with Previous and Next through all of them. */
/** By the id: each load of the gallery makes new objects. */
const has = (of: Piece[], one: Piece) => of.some((p) => p.id === one.id);
export function openPieces(of: Piece[], one: Piece) { const all = of.filter(isThere), v = get().view!; openViewer(all.map((p) => frameOf(v, p)), Math.max(0, all.findIndex((p) => p.id === one.id))); }

/* ---------- a file from another place: a step of Claude, a Markdown file ---------- */
type Info = { path: string; size: number; changed: number; names?: string[] };
export const missing = (path: string, why: ReactNode, more?: ReactNode) => void panel(fileName(path), <>{why}<p className="fullpath"><code>{path}</code><CopyButton text={() => path} label="Copy path" /></p>{more}</>, { kind: "page" });
/** An image goes with the others in its folder. */
export async function openMedia(path: string, base: string) {
  const kind = MEDIA.test(path) ? "video" as const : "image" as const;
  let i: Info;
  try { i = await call<Info>(`/api/${kind === "image" ? "image" : "media"}/info?cwd=${encodeURIComponent(base)}&path=${encodeURIComponent(path)}`); }
  catch (e) { return missing(path, <ErrorLine>{message(e)}</ErrorLine>); }
  const folder = i.path.slice(0, -fileName(i.path).length), names = i.names ?? [fileName(i.path)], fresh = Date.now();
  openViewer(names.map((name) => { const own = folder + name === i.path, p = { path: folder + name, kind }; return { key: p.path, kind, name, path: p.path, src: fileSrc(p, own ? i.changed : fresh), width: 0, height: 0, about: own ? joined(sizeText(i.size), changedAgo(i.changed)) : "" }; }), Math.max(0, names.indexOf(fileName(i.path))));
}
export function choose(as: string, choices: string[], open: (path: string) => void = (path) => void openMedia(path, "/"), sign = "image") {
  panel(as, <><Soft>{`${choices.length} files in this conversation have this name.`}</Soft><div className="choices fullnames">{choices.map((path) => <button key={path} type="button" onClick={() => open(path)}><Icon name={sign} /><b>{path}</b></button>)}</div></>, { kind: "page" });
}
const notFound = (p: Piece) => (p.deleted ? missing(p.path, <Soft>{`You deleted this file here. It can come back until ${day(p.deleted.until)}.`}</Soft>, <p className="does"><FileTools p={p} done={leave} /></p>) : missing(p.path, <ErrorLine>File not found. It was deleted or moved, or its full path was never written.</ErrorLine>));
const leave = () => { if (dialog().open) closeDialog(); else leaveReview(); };

/* ---------- tiles ---------- */
const TALL = 2.5;
/** Width by height. A tall page shows its top. A video has no known size. */
const shapeOf = (p: Piece) => (p.kind === "video" ? 16 / 9 : p.width > 0 ? Math.max(1 / TALL + .02, p.width / p.height) : 1.5);
type TilesProps = { of: Piece[]; /** How high a row is, in pixels. Without it, as in an answer: large, and one alone is larger. */ height?: number; open: (p: Piece) => void; note?: (p: Piece) => ReactNode; over?: (p: Piece) => ReactNode; marks?: boolean };
/** Rows of one height, where each picture keeps its shape. So nothing is cut, and a wide one gets its own row. */
export function Tiles({ of, height, open, note, over, marks = true }: TilesProps) {
  const seen = of.filter((p) => p.kind !== "sound"), heard = of.filter((p) => p.kind === "sound"), one = !height && seen.length === 1;
  return <>
    {seen.length > 0 && <div className={one ? "pics one" : "pics"} style={height ? { "--h": height } as CSSProperties : undefined}>{seen.map((p) => <Tile key={p.id} p={p} open={open} note={note?.(p)} over={over?.(p)} marks={marks} small={height !== undefined} />)}</div>}
    {heard.map((p) => <div key={p.id} className="heard" data-piece={p.id}>{over?.(p)}<b>{p.name}</b><audio controls preload="metadata" src={srcOf(get().view!, p)} aria-label={p.name} />{note?.(p)}</div>)}
  </>;
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function Tile({ p, open, note, over, marks, small }: { p: Piece; open: (p: Piece) => void; note?: ReactNode; over?: ReactNode; marks: boolean; small: boolean }) {
  const [length, setLength] = useState(""), [only, setOnly] = useState(false), [broken, setBroken] = useState(false), shape = shapeOf(p), tall = p.kind === "image" && p.height > TALL * p.width, src = srcOf(get().view!, p);
  const says = [tall && (small ? "Tall" : "Tall page"), ...(marks ? marksOf(p) : []), length].filter(Boolean) as string[];
  return <figure className="pic" data-piece={p.id} style={{ "--r": shape, "--w": p.width || 1280 } as CSSProperties}>
    {over}<button type="button" className={tall ? "tall" : undefined} aria-label={joined(p.name, p.kind === "video" && "video", ...says)} title={joined(p.name !== fileName(p.path) && p.name, p.path)} onClick={() => open(p)}>
      {broken ? <Icon name={p.kind === "video" ? "video" : "image"} /> : p.kind === "image" ? <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
        : <video src={`${src}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} onError={() => setBroken(true)} onLoadedMetadata={(e) => { const { duration, videoWidth } = e.currentTarget; setOnly(!videoWidth); if (Number.isFinite(duration)) setLength(clock(duration)); }} />}
      {p.kind === "video" && <i className="play"><Icon name={only ? "sound" : "play"} /></i>}
      {says.length > 0 && <span className="tags">{says.map((x) => <em key={x}>{x}</em>)}</span>}
    </button>
    <figcaption>{p.name}{note && <small>{note}</small>}</figcaption>
  </figure>;
}
/** The full folder of each file, never cut. One file alone: its whole path. */
function Paths({ of }: { of: Piece[] }) {
  const files = of.filter((p) => p.file && p.path), folders = Map.groupBy(files, (p) => p.path.replace(/[^/]*$/, ""));
  if (!files.length) return null;
  return <div className="paths">{files.length === 1 ? <Path text={files[0].path} /> : [...folders].map(([folder, all]) => <Path key={folder} text={folder} note={folders.size > 1 || all.length !== of.length ? plural(all.length, "file") : ""} />)}</div>;
}
/** A line can end after each part of the path. */
export const Parts = ({ text }: { text: string }) => <code>{text.split(/(?<=\/)/).map((part, i) => <span key={i}>{part}<wbr /></span>)}</code>;
export const Path = ({ text, note }: { text: string; note?: string }) => <p className="fullpath"><Parts text={text} />{note && <small>{note}</small>}<CopyButton text={() => text} /></p>;

/* ---------- in the answer ---------- */
const FIRST = 6, MANY = 12;
function Set({ of, group, every }: { of: Piece[]; group: number; /** All of this answer: "before" and "after" can be two sets. */ every: Piece[] }) {
  const [all, setAll] = useState(false), box = useRef<HTMLDivElement>(null), there = of.filter(isThere), gone = of.filter((p) => !isThere(p)), rest = there.length > FIRST + 1 ? there.length - FIRST : 0;
  const swap = () => keepStill(box.current!, () => flushSync(() => setAll(!all)));
  return <div className="shown" ref={box}>
    <Tiles of={rest && !all ? there.slice(0, FIRST) : there} open={(p) => openPieces(every, p)} />
    {rest > 0 && <button className="btn more" type="button" onClick={rest > MANY ? () => galleryPanel(group) : swap}>{all ? "Show less" : rest > MANY ? `Show all ${there.length}` : `Show ${rest} more`}</button>}
    {gone.map((p) => <button key={p.id} className="lost" type="button" onClick={() => (p.choices.length ? choose(p.name, p.choices) : notFound(p))}><Icon name={p.choices.length ? "ask" : p.deleted ? "trash" : "skip"} /><span><b>{p.name}</b><small>{p.choices.length ? `${p.choices.length} files have this name. Choose one` : p.deleted ? `Deleted. It can come back until ${day(p.deleted.until)}` : "File not found"}</small></span></button>)}
    <Paths of={there} />
  </div>;
}
type Drawn = { pieces: Piece[]; group: number; /** Names of files that can hold keys: a lock and no tile. */ keys: string[] }[];
/** What shows below each part of a text. The server says which file a name means, and if the text is an answer. */
function drawnOf(g: Gallery | null | undefined, uuid: string | undefined, spots: SetSpot[]): Drawn {
  const named = (uuid && g?.named[uuid]) || [], used = new Map<string, true>();
  const find = (as: string) => { const n = named.find((x) => x.as === as), piece = n && g!.groups.find((x) => x.id === n.group)?.pieces.find((p) => p.id === n.id); return n && piece ? { n, piece } : null; };
  const once = (list: SetSpot["names"], take: (x: SetSpot["names"][number]) => boolean) => list.filter(take).flatMap(({ as }) => { const f = find(as); if (!f || !f.n.set || f.piece.show === "keys" || used.has(f.piece.id)) return []; used.set(f.piece.id, true); return [f]; });
  // An image that Claude wrote to show has the first right to its place.
  const marked = spots.map((s) => once(s.names, (x) => x.shown)), plain = spots.map((s) => once(s.names, (x) => !x.shown).filter((f) => isThere(f.piece) || f.piece.choices.length));
  return spots.map((s, i) => { const order = s.names.map((x) => x.as), all = [...marked[i], ...plain[i]].sort((a, b) => order.indexOf(a.n.as) - order.indexOf(b.n.as)); return { pieces: all.map((f) => f.piece), group: all[0]?.n.group ?? 0, keys: order.filter((as) => find(as)?.piece.show === "keys") }; });
}
export function Sets({ spots, uuid }: { spots: SetSpot[]; uuid?: string }) {
  const gallery = useView((v) => v.gallery), next = drawnOf(gallery, uuid, spots), [drawn, setDrawn] = useState(next), key = JSON.stringify(next), was = useRef(key), every = drawn.flatMap((d) => d.pieces);
  useLayoutEffect(() => {
    if (key === was.current) return;
    let on = true;
    void Promise.resolve().then(() => { if (!on) return; was.current = key; keepLine(spots[0].spot.parentElement!, () => flushSync(() => setDrawn(next))); });
    return () => { on = false; };
  }, [key]);
  // A link opens the same file as its tile. What shows as a tile needs no link of its own.
  useLayoutEffect(() => {
    const named = (uuid && gallery?.named[uuid]) || [];
    spots.forEach((s, i) => {
      for (const { as, link, shown } of s.names) {
        const n = named.find((x) => x.as === as), p = n && gallery!.groups.find((g) => g.id === n.group)?.pieces.find((x) => x.id === n.id);
        if (!p) continue;
        const shut = drawn[i].keys.includes(as), go = (e: Event) => { e.preventDefault(); if (p.show === "keys") toast(KEYS_SAY); else if (isThere(p)) openPieces(has(every, p) ? every : [p], p); else if (p.choices.length) choose(as, p.choices); else notFound(p); };
        link.title = shut ? KEYS_SAY : p.path; link.onclick = go; link.classList.toggle("withkeys", shut); link.classList.toggle("doclink", !shut); link.classList.toggle("gone", !shut && !isThere(p) && !p.choices.length);
        if (shut) { link.removeAttribute("href"); asButton(link, go); } else if (!link.hasAttribute("href")) { link.href = "#"; link.onkeydown = null; for (const x of ["role", "tabindex"]) link.removeAttribute(x); }
        link.hidden = shown && s.alone.some((x) => x.contains(link)) && drawn.some((d) => has(d.pieces, p)); // inside a sentence it stays, or the sentence has a hole
      }
      s.spot.hidden = !drawn[i].pieces.length;
      for (const alone of s.alone) alone.hidden = [...alone.querySelectorAll<HTMLElement>("a.doclink, a.withkeys")].every((a) => a.hidden);
    });
  }, [drawn, gallery]);
  return <>{drawn.map((d, i) => d.pieces.length > 0 && createPortal(<Set of={d.pieces} group={d.group} every={every} />, spots[i].spot, String(i)))}{drawn.flatMap((d, i) => spots[i].names.map(({ as, link }, n) => d.keys.includes(as) && createPortal(<Icon name="lock" />, link, `lock ${i} ${n}`)))}</>;
}
