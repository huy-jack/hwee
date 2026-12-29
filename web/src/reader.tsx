import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { call, message } from "./api.ts";
import { downloadSrc, openSessionFile, textSrc } from "./cards.tsx";
import { Coloured, onSight, useColours } from "./colour.tsx";
import { docsPanel, Preview } from "./files.tsx";
import { changedAgo, joined, sizeText, slim, store } from "./lib.ts";
import { Path } from "./media.tsx";
import { Save } from "./player.tsx";
import { languageOf, MOST, type Line, type Parts } from "./syntax.ts";
import { tableOf, type Shown } from "./table.ts";
import type { FileText, SessionFile } from "./types.ts";
import { closeDialog, CopyButton, ErrorLine, Small, Soft, useMedia } from "./ui.tsx";

/* The view of a file that Claude named or wrote: code and logs with the numbers of their lines, a table, Markdown. What is in the file is only text here: nothing of it becomes HTML, except Markdown, which goes through the same cleaning as an answer. */

/** What stands above every file. `children`: more buttons. On a phone the file takes the whole screen, so there Back is always there. */
export function Head({ f, from, children }: { f: SessionFile; /** Where Back goes. Without it: to the conversation. */ from?: () => void; children?: ReactNode }) {
  const phone = useMedia("(max-width: 800px)"), back = from ?? (phone ? closeDialog : undefined);
  return <><Path text={f.path} /><div className="dochead"><small>{joined(sizeText(f.size), changedAgo(f.changed))}</small>
    <span>{back && <Small label="Back" sign="back" onClick={back} />}{children}<Save src={downloadSrc(f)} name={f.name} type="" size={f.size} /></span></div></>;
}

type Shows = { f: SessionFile; /** The one to open at, 0 for none. */ line?: number; from?: () => void };
export const NO_READER = "The PDF reader did not load. Reload the page, or download the file.";
/** 0.5 MB of scripts, so it comes only with the first PDF that you open. */
const Pdf = lazy(() => import("./pdf.tsx").catch(() => ({ default: ({ f, from }: Shows) => <><Head f={f} from={from} /><ErrorLine>{NO_READER}</ErrorLine></> })));
export function Reader(shows: Shows) {
  const { f, from } = shows;
  return f.view === "pdf" ? <Suspense fallback={<><Head f={f} from={from} /><Soft>Loading…</Soft></>}><Pdf f={f} from={from} /></Suspense> : <Text {...shows} />;
}

function Text({ f, line = 0, from }: Shows) {
  const isText = f.view !== "none", [file, setFile] = useState<FileText | null>(null), [error, setError] = useState<{ text: string; again: boolean } | null>(null), [turn, setTurn] = useState(0);
  const [source, setSource] = useState(f.view === "table" && line > 0), [wrap, setWrap] = useState(() => store.get("wrap", slim() ? "on" : "off") === "on"), box = useRef<HTMLDivElement>(null), place = useRef<Place | null>(null);
  useEffect(() => {
    if (!isText) return;
    const gone = new AbortController();
    setFile(null); setError(null); place.current = null;
    call<FileText>(textSrc(f, line), null, gone.signal).then((r) => { if (typeof r.size !== "number") throw new Error("The file did not arrive whole."); return r; })
      .then((r) => { if (!gone.signal.aborted) setFile(r); }, (e) => { if (!gone.signal.aborted) setError({ text: message(e), again: !e.status || e.status === 503 }); });
    return () => gone.abort();
  }, [turn]);
  const now = file ? { ...f, size: file.size, changed: file.changed } : f, text = file?.text ?? "", whole = file?.before === 0 && file.end === null;
  const table = useMemo(() => (f.view === "table" && file?.text && !file.before ? tableOf(file.path, file.text) : null), [file]), drawn = table ? "table" : f.view === "markdown" && whole && text ? "page" : null, lines = Boolean(text) && (!drawn || source);
  const swap = () => { place.current = box.current && placeIn(box.current); store.set("wrap", wrap ? "off" : "on"); setWrap(!wrap); };
  return <>
    <Head f={now} from={from}>
      {lines && <Small label="Wrap lines" sign="wrap" aria-pressed={wrap} onClick={swap} />}
      {drawn && <Small label="Show source" sign="run" aria-pressed={source} onClick={() => { place.current = null; setSource(!source); }} />}
      {drawn === "page" && <><CopyButton text={() => text} label="Copy all" /><Small label="Reload" sign="reload" onClick={() => setTurn(turn + 1)} /></>}
    </Head>
    {error ? <><ErrorLine>{error.text}</ErrorLine>{error.again ? <button className="btn" type="button" onClick={() => setTurn(turn + 1)}>Try again</button> : f.view === "markdown" && <button className="btn" type="button" onClick={() => docsPanel(f.name)}>Search for it</button>}</>
      : !isText || file?.text === null ? <Soft>Hwee cannot show this file. Download it to open it in another app.</Soft>
        : !file ? <Soft>Loading…</Soft> : !text ? <Soft>This file is empty.</Soft>
          : lines ? <Lines file={file} asked={line} wrap={wrap} box={box} place={place.current} />
            : table ? <Table rows={table.rows} more={table.more || file.end !== null} name={f.name} /> : <Preview doc={{ path: file.path, text, changed: file.changed }} back={() => openSessionFile(f, line, from)} />}
  </>;
}

/* ---------- text with the numbers of its lines ---------- */
/** So many lines, or about so many letters, are one element until they come near the screen. A file of 1 MB can have 200,000 lines, and long lines in colours have a hundred pieces each: an element for all of them would freeze a phone. The text is there from the start, so the browser finds words in all of it. */
const GROUP = 200, LETTERS = 20_000;
/** `from`: how many lines stand before it. */
type Some = { from: number; lines: string[] };
/** A line on the screen: its group, its number in there, and how far below the top of the box it stands. Null: in the middle. */
type Place = { group: number; row: number; top: number | null };
const rowAt = (box: HTMLElement, { group, row }: Place) => box.querySelectorAll(".rows")[group]?.children[row];
/** The first line that you see. */
function placeIn(box: HTMLElement): Place | null {
  const top = box.getBoundingClientRect().top, below = (x: Element) => x.getBoundingClientRect().bottom > top + 1, groups = [...box.querySelectorAll(".rows")], group = groups.findIndex(below), rows = [...(groups[group]?.children ?? [])], row = Math.max(0, rows.findIndex(below));
  return group < 0 ? null : { group, row, top: rows[row] ? rows[row].getBoundingClientRect().top - top : 0 };
}
/** The groups of a text. A line end at its end starts no new line. */
function groupsOf(text: string): Some[] {
  const all = text.split(/\r?\n/), groups: Some[] = [];
  if (all.length > 1 && !all.at(-1)) all.pop();
  let letters = 0;
  all.forEach((line, from) => {
    const last = groups.at(-1);
    if (last && last.lines.length < GROUP && letters + line.length <= LETTERS) { last.lines.push(line); letters += line.length; } else { groups.push({ from, lines: [line] }); letters = line.length; }
  });
  return groups;
}
/** On how many rows a line stands when `cols` letters fit in one. It breaks after a space or a hyphen, and a longer word anywhere, as the browser does. */
function rowsIn(line: string, cols: number): number {
  let n = 1;
  for (let at = 0; line.length - at > cols; n++) {
    let cut = at + cols;
    while (cut > at && line[cut] !== " " && line[cut - 1] !== " " && line[cut - 1] !== "-") cut--;
    at = cut > at ? cut : at + cols;
    while (line[at] === " ") at++; // spaces stay at the end of the row before
    if (at >= line.length) break;
  }
  return n;
}
const NONE: Line[] = [];
const Cut = ({ bytes }: { bytes: number }) => bytes > 0 && <p className="cut"><span>{`${sizeText(bytes)} are not shown. Download has all of it.`}</span></p>;

const linesText = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "line" : "lines"}`;

function Lines({ file, asked, wrap, box, place }: { file: FileText; asked: number; wrap: boolean; box: RefObject<HTMLDivElement | null>; place: Place | null }) {
  const text = file.text!, language = text.length > MOST ? null : languageOf(file.path), start = useMemo(() => groupsOf(text), [text]), end = useMemo(() => (file.end === null ? [] : groupsOf(file.end)), [file]);
  const { node, parts } = useColours(useMemo(() => (language ? start.flatMap((g) => g.lines).map((l): Line => ({ kind: "", n: "", text: l, was: 0 })) : NONE), [start, language]), language);
  const { line } = file, past = typeof line === "number" && line > 0 && line < asked, marked = typeof line === "number" && !past ? line : 0;
  const says = line === "far" ? `Line ${asked} is too far into this file to show it.` : past ? `This file has only ${linesText(line)}.` : asked > 0 && !line && `The text around line ${asked} cannot be shown.`;
  const rowOf = (n: number): Place => { const group = start.findLastIndex((g) => g.from <= n); return { group, row: n - start[group].from, top: null }; }, all = [...start, ...end];
  const at = place ?? (past ? { group: all.length - 1, row: all.at(-1)!.lines.length - 1, top: null } : marked ? rowOf(marked - file.first) : null);
  useLayoutEffect(() => { box.current = node.current; }, []);
  return <>{says && <p className="cut"><span>{says}</span></p>}
    <div className={wrap ? "filebox wraps" : "filebox"} ref={node} tabIndex={0} role="region" aria-label="Text of the file" style={{ "--digits": String(file.first + (start.at(-1)!.from + GROUP)).length } as CSSProperties}>
      <Rows key={String(wrap)} file={file} start={start} end={end} marked={marked} at={at} wrap={wrap} parts={parts} /></div></>;
}
/** The rows in their box. They are made new when the lines wrap or no longer do. The colours come from above, so they stay. */
function Rows({ file, start, end, marked, at, wrap, parts }: { file: FileText; start: Some[]; end: Some[]; marked: number; at: Place | null; wrap: boolean; parts?: (Parts | undefined)[] }) {
  const node = useRef<HTMLDivElement>(null), [cols, setCols] = useState(0);
  // How many letters fit in a line says how high the groups are that are not drawn yet.
  useLayoutEffect(() => { const b = node.current!.parentElement!, one = b.querySelector(".ruler")!, room = getComputedStyle(one.parentElement!); setCols(wrap ? Math.max(10, Math.floor((b.clientWidth - parseFloat(room.paddingLeft) - parseFloat(room.paddingRight)) / (one.getBoundingClientRect().width / 10))) : Infinity); }, []);
  useLayoutEffect(() => {
    if (!cols) return;
    const b = node.current!.parentElement!;
    if (document.activeElement?.matches(".panel") && document.activeElement.contains(b)) b.focus({ preventScroll: true, focusVisible: false } as FocusOptions); // the arrow keys scroll it. No frame, or Safari draws one after a tap
    if (!at) return;
    let frame = 0, left = 4; // what stands above gets its real height only when the browser draws it
    const go = () => {
      const row = rowAt(b, at)?.getBoundingClientRect(), all = b.getBoundingClientRect();
      // Deep inside a line that no longer wraps, the whole line is above the top now: it goes to the top.
      if (row) b.scrollTop += row.top - all.top - (at.top === null ? Math.max(0, (all.height - row.height) / 2) : at.top <= 2 - row.height ? 0 : at.top);
      if (left--) frame = requestAnimationFrame(go);
    };
    go();
    return () => cancelAnimationFrame(frame);
  }, [cols]);
  return <div ref={node}>
    {!cols ? <p className="rows plain"><span className="ruler">0000000000</span></p> : <>
      <Cut bytes={file.before} />
      {start.map(({ from, lines }, i) => <Group key={from} lines={lines} n={file.first + from} marked={marked} cols={cols} now={i === (at?.group ?? 0)} parts={parts} from={from} />)}
      <Cut bytes={file.left} />
      {end.map(({ from, lines }, i) => <Group key={`end ${from}`} lines={lines} n={0} marked={0} cols={cols} now={start.length + i === at?.group} from={0} />)}</>}
  </div>;
}
type GroupProps = { lines: string[]; /** The number of the first one. 0: they have no numbers. */ n: number; marked: number; cols: number; /** It is on the screen at the start. */ now: boolean; /** Of all lines, and where these start in there. */ parts?: (Parts | undefined)[]; from: number };
const Group = memo(function Group({ lines, n, marked, cols, now, parts, from }: GroupProps) {
  const node = useRef<HTMLDivElement>(null), [near, setNear] = useState(now), high = useMemo(() => lines.reduce((sum, l) => sum + rowsIn(l, cols), 0), [lines, cols]);
  useEffect(() => (near ? undefined : onSight(node.current!, () => setNear(true))), []);
  return <div className={near ? "rows" : "rows plain"} ref={node} style={{ "--high": high } as CSSProperties}>{near
    ? lines.map((text, i) => <div key={i} data-n={n ? n + i : undefined} className={n > 0 && n + i === marked ? "marked" : undefined}><span><Coloured text={text} parts={parts?.[from + i]} />{"\n"}</span></div>)
    : `${lines.join("\n")}\n`}</div>;
});

/* ---------- a table ---------- */
function Table({ rows, more, name }: Shown & { name: string }) {
  const wide = Math.max(...rows.map((r) => r.length)), [head, ...body] = rows;
  const row = (cells: string[], Cell: "th" | "td") => <>{cells.map((c, i) => <Cell key={i}>{c}</Cell>)}{cells.length < wide && <Cell colSpan={wide - cells.length} />}</>;
  return <div className="filebox" tabIndex={0} role="region" aria-label={`Table of ${name}`}>
    {more && <p className="cut"><span>{`The first ${rows.length.toLocaleString("en")} rows`}</span></p>}
    <table><thead><tr>{row(head, "th")}</tr></thead><tbody>{body.map((r, i) => <tr key={i}>{row(r, "td")}</tr>)}</tbody></table></div>;
}
