import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, message } from "./api.ts";
import { boxes } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { $, changedAgo, fileName, fine, joined, shortPath, store } from "./lib.ts";
import { IMAGE, Page, render } from "./markdown.tsx";
import { keyOf, openRemark, RemarkBox, type Place, type Remark } from "./remarks.tsx";
import { get, useApp } from "./state.ts";
import type { Doc } from "./types.ts";
import { CopyButton, ErrorLine, panel, Small, Soft } from "./ui.tsx";

type Shown = { path: string; /** The folder that a short path starts from. */ base: string; /** Where "Back" goes. */ from?: () => void };
export const openFile = (path: string, base: string, from?: () => void) => void panel(fileName(path), IMAGE.test(path) ? <Picture path={path} base={base} from={from} /> : <Document path={path} base={base} from={from} />, { kind: "page", doc: true });
const Back = ({ from }: { from?: () => void }) => from && <Small label="Back" sign="back" onClick={from} />;
const scroller = (node: HTMLElement | null) => node?.closest(".panel");
const inSession = (path: string) => shortPath(get().view?.session ? path.replaceAll(`${get().view!.session!.cwd}/`, "") : path);

/* ---------- a Markdown file ---------- */
function Document({ path, base, from }: Shown) {
  const [doc, setDoc] = useState<Doc | null>(null), [error, setError] = useState(""), [source, setSource] = useState(false), head = useRef<HTMLDivElement>(null);
  const load = async () => {
    setDoc(null);
    try { setDoc(await call<Doc>(`/api/doc?cwd=${encodeURIComponent(base)}&path=${encodeURIComponent(path)}`)); } catch (e) { setError(message(e)); }
  };
  useEffect(() => void load(), []);
  useLayoutEffect(() => { const s = scroller(head.current); if (s && source) s.scrollTop = 0; }, [source]);
  if (error) return <><ErrorLine>{error}</ErrorLine><Soft>{path}</Soft><div className="actions"><Back from={from} /><button className="btn" type="button" onClick={() => docsPanel(fileName(path))}>Search for it</button></div></>;
  if (!doc) return <Soft>Loading…</Soft>;
  return <>
    <div className="dochead" ref={head}><small title={doc.path}>{`${inSession(doc.path)} · ${changedAgo(doc.changed)}`}</small><span><Back from={from} />
      <Small label={source ? "Show preview" : "Show source"} sign={source ? "eye" : "run"} onClick={() => setSource(!source)} /><CopyButton text={() => doc.text} label="Copy all" /><Small label="Reload" sign="reload" onClick={load} /></span></div>
    <div>{source ? <pre className="source">{doc.text}</pre> : <Preview doc={doc} back={() => openFile(path, base, from)} />}</div>
  </>;
}
const slug = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
/** A link inside the file goes to its heading. */
function toHeading(e: React.MouseEvent<HTMLElement>) {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]:not(.doclink)');
  if (!a) return;
  e.preventDefault();
  let want = a.hash.slice(1); try { want = decodeURIComponent(want); } catch { /* as it is */ }
  [...e.currentTarget.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((h) => slug(h.textContent) === want)?.scrollIntoView();
}
function Preview({ doc, back }: { doc: Doc; back: () => void }) {
  const front = doc.text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  const page = useMemo(() => render(doc.text.slice(front?.[0].length ?? 0), { base: doc.path.replace(/\/[^/]*$/, "") || "/", breaks: false, from: back }), [doc]);
  return <>{front && <pre className="source front">{front[1]}</pre>}<Page of={page} onClick={toHeading} /></>;
}

/* ---------- an image ---------- */
type Info = { path: string; size: number; changed: number; names: string[] };
const sizeText = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
/** One image, and the others in its folder with Previous and Next. A tap shows it in its full size. */
function Picture({ path, base, from }: Shown) {
  const [i, setInfo] = useState<Info | null>(null), [error, setError] = useState(""), [full, setFull] = useState(false), [pixels, setPixels] = useState(""), [broken, setBroken] = useState(false);
  useEffect(() => { call<Info>(`/api/image/info?cwd=${encodeURIComponent(base)}&path=${encodeURIComponent(path)}`).then(setInfo, (e) => setError(message(e))); }, []);
  if (error) return <><ErrorLine>{error}</ErrorLine><Soft>{path}</Soft>{from && <div className="actions"><Back from={from} /></div>}</>;
  if (!i) return <Soft>Loading…</Soft>;
  const name = fileName(i.path), at = i.names.indexOf(name), tip = full ? "Fit the screen" : "Full size";
  const go = (n: number) => () => openFile(`${i.path.slice(0, -name.length)}${i.names[n]}`, base, from);
  return <>
    <div className="dochead"><small title={i.path}>{joined(pixels, sizeText(i.size), changedAgo(i.changed))}</small><span><Back from={from} />
      {i.names.length > 1 && <><Small label="Previous" onClick={go(at - 1)} disabled={at < 1} /><small>{`${at + 1} of ${i.names.length}`}</small><Small label="Next" onClick={go(at + 1)} disabled={at === i.names.length - 1} /></>}</span></div>
    {broken ? <ErrorLine>The browser cannot show this image.</ErrorLine> : <button className={full ? "picture full" : "picture"} type="button" aria-label={tip} title={tip} onClick={() => setFull(!full)}>
      <img src={`/api/image?path=${encodeURIComponent(i.path)}&v=${Math.round(i.changed)}`} alt={name} onLoad={(e) => setPixels(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} onError={() => setBroken(true)} /></button>}
  </>;
}

/* ---------- find a Markdown file ---------- */
export function docsPanel(first = "") {
  const node = panel("Markdown files", <Docs first={first} />, { kind: "page" });
  if (fine()) $("input", node)!.focus();
}
function Docs({ first }: { first: string }) {
  const [cwd] = useState(() => get().view!.session!.cwd), [files, setFiles] = useState<string[] | null>(null), [error, setError] = useState(""), text = useRef(first), turn = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const find = async () => {
    const mine = ++turn.current;
    try { const r = await call<{ files: string[] }>(`/api/files?docs=1&cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(text.current.trim())}`); if (mine === turn.current) { setFiles(r.files); setError(""); } }
    catch (e) { if (mine === turn.current) setError(message(e)); }
  };
  useEffect(() => { void find(); return () => clearTimeout(timer.current); }, []);
  return <><input type="search" defaultValue={first} placeholder="Name of a Markdown file" aria-label="Find a Markdown file" onInput={(e) => { text.current = e.currentTarget.value; clearTimeout(timer.current); timer.current = setTimeout(find, 150); }} />
    <div className="choices">{error ? <ErrorLine>{error}</ErrorLine> : files?.length === 0 ? <Soft>No Markdown file matches in this folder.</Soft>
      : files?.map((f) => <button key={f} type="button" onClick={() => openFile(f, cwd, () => docsPanel(text.current))}><Icon name="page" /><b>{fileName(f)}</b>{f.includes("/") && <small>{f.replace(/\/[^/]*$/, "")}</small>}</button>)}</div></>;
}

/* ---------- the lines of a change ---------- */
type Line = { kind: "add" | "del" | "hunk" | ""; n: number | ""; text: string };
/** A Git diff with the line numbers of the new file. A removed line has the number it had. */
function linesOf(diff: string): Line[] {
  let was = 0, now = 0;
  return diff.split(/\r?\n/).flatMap((l): Line[] => {
    const hunk = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/);
    if (hunk) { was = Number(hunk[1]); now = Number(hunk[2]); return now > 1 ? [{ kind: "hunk", n: "", text: hunk[3] || "…" }] : []; }
    if (l[0] === "\\") return [{ kind: "hunk", n: "", text: "No empty line at the end" }];
    if (l[0] === "-") return [{ kind: "del", n: was++, text: l.slice(1) }];
    if (l[0] === "+") return [{ kind: "add", n: now++, text: l.slice(1) }];
    was++;
    return [{ kind: "", n: now++, text: l.slice(1) }];
  });
}
const NONE: Remark[] = [];
/** With `on`, a tap on a line number opens a box for a comment on that line. */
export function GitDiff({ text, on }: { text: string; on?: Place }) {
  const lines = useMemo(() => linesOf(text), [text]), can = on && boxes.session, mine = (useApp((s) => (can ? s.view?.remarks : undefined)) ?? NONE).filter((r) => r.path === on!.path), keys = new Set<string>();
  const drawn = lines.map(({ kind, n, text }, i) => {
    if (!can || !n) return <div key={i} className={kind}><i>{n}</i><span>{text || " "}</span></div>;
    const line = { ...on, n, removed: kind === "del", code: text }, key = keyOf(line), r = mine.find((x) => keyOf(x) === key);
    const again = keys.has(key); keys.add(key); // "This session" joins several commits, so one line can be there twice
    return <Fragment key={i}><div className={kind}><button type="button" title="Comment on this line" aria-label={`Comment on line ${n}`} onClick={() => openRemark(line)}>{n}</button><span>{text || " "}</span></div>{r && !again && <RemarkBox r={r} />}</Fragment>;
  });
  return <>{mine.filter((r) => !keys.has(keyOf(r))).map((r) => <RemarkBox key={keyOf(r)} r={r} away />)}<div className="lines">{drawn}</div></>;
}
/** Until you used it once on this device. */
export const AskHint = () => !store.get("asked", "") && boxes.session && <p className="soft hint">{`${fine() ? "Click" : "Tap"} a line number to comment on that line.`}</p>;
