import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { attempt, call, message } from "./api.ts";
import { changesPanel } from "./changes.tsx";
import { openFile } from "./files.tsx";
import { Icon } from "./icons.tsx";
import { isFocused, leaveReview, setSide } from "./layout.tsx";
import { ago, dialog, fileName, joined, plural, shortPath, store } from "./lib.ts";
import { Markdown } from "./markdown.tsx";
import { copyPanel, mcpPanel, promptsPanel, searchPanel, TodoList } from "./panels.tsx";
import { checksOf, Mark, Outside, prsPanel, stateOf } from "./prs.tsx";
import { get, isCurrent, isSame, listed, pullsOf, useApp, useView, type View } from "./state.ts";
import { hasTicket, TicketCard } from "./ticket.tsx";
import type { Done, Output, Pr, Results, Work } from "./types.ts";
import { CopyButton, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* The right sidebar: what runs, what ended and what Claude made in this session. A row opens the whole of it in the same place, only wider. */

/** `auto`: it opens by itself, so it does not slide in and does not count as your choice. */
export const sidePanel = (auto = false) => { if (!auto) setSide("open"); panel("Details", <Side />, { kind: "side", auto }); };
/** The button in the header and its key. From a wide view it goes back to the narrow one. */
export function toggleSide() { if (get().review?.kind === "side") leaveReview(); else sidePanel(); }

/** Wide enough for the list, the conversation and the sidebar together. */
export const roomForSide = () => matchMedia("(min-width: 1360px)").matches;
const hasMore = (v: View) => Boolean(v.work.length || v.todos.length || v.sum?.files || v.ticket?.main || pullsOf(v).length || v.results?.done.length || v.results?.shots.length || v.results?.links.length || v.results?.files.length || v.results?.media.length);
let decided = 0, asked = 0, since = 0;
/** Only while a session opens, and only when there is something to see. What comes later never moves the conversation. `last`: everything is loaded, so this was the last chance. */
export function offerSide(v: View, last = false) {
  if (decided === v.key || !isCurrent(v) || isFocused()) return;
  if (asked !== v.key) { asked = v.key; since = Date.now(); }
  const now = get();
  if (Date.now() - since > 2000) decided = v.key; // a very long conversation took its time, and now you read
  else if (now.review || dialog().open) decided = v.key; // you opened something yourself
  else if (roomForSide() && store.get("panel:side", "open") !== "closed" && hasMore(now.view!)) { decided = v.key; sidePanel(true); }
  if (last) decided = v.key;
}
/** After focus mode. `was`: it was open before. Undefined: this session was opened in focus mode, so it is asked only now. */
export function sideAgain(v: View, was?: boolean) {
  if (!isCurrent(v)) return;
  if (was === undefined) { decided = asked = 0; offerSide(v, true); } else if (was && matchMedia("(min-width: 1100px)").matches) sidePanel(true);
}

/* ---------- the narrow sidebar ---------- */
/** The name of the first element with `data-go` around the focus: there the focus comes back to. */
const NONE: never[] = [], SHOWN = 4;
export const Card = ({ name, more, children }: { name: string; more?: ReactNode; children: ReactNode }) => <section><h4>{name}{more && <small>{more}</small>}</h4>{children}</section>;
export const Row = ({ go, sign, label, end, fn }: { go: string; sign: ReactNode; label: ReactNode; end?: ReactNode; fn: () => void }) => <button className="siderow" type="button" data-go={go} onClick={fn}>{typeof sign === "string" ? <Icon name={sign} /> : sign}<b>{label}</b>{end && <small>{end}</small>}</button>;
/** Most of the list is old, so it starts short. */
function Short<T>({ of, children }: { of: T[]; children: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false), rest = of.length - SHOWN;
  return <>{(all || rest <= 1 ? of : of.slice(0, SHOWN)).map(children)}{!all && rest > 1 && <button className="siderow more" type="button" onClick={() => setAll(true)}>{`Show ${rest} more`}</button>}</>;
}
const MARK = { good: "good", bad: "bad", end: "skip" } as const, SAYS = { good: "Worked", bad: "Failed", end: "Stopped" } as const;
/** The server sends at most 200 of each. */
const count = (n: number, word: string) => (n === 200 ? `200+ ${word}s` : plural(n, word));
const prMark = (p?: Pr) => (!p ? undefined : p.error ? p.connect && "Not loaded" : p.state === "merged" || p.state === "closed" ? stateOf(p) : p.checks.length ? <>{{ bad: "checks failed", wait: "checks running", good: "checks passed" }[checksOf(p).mark]}<Mark kind={checksOf(p).mark} /></> : p.state === "draft" ? "Draft" : "Open");

function Side() {
  const s = useView((v) => v.session)!, work = useView((v) => v.work), todos = useView((v) => v.todos), sum = useView((v) => v.sum), branch = useView((v) => v.branch), prs = useView((v) => v.prs), results = useView((v) => v.results), ticket = useView((v) => v.ticket), known = useApp((s) => (s.view?.session ? listed(s.view) : null)), pulls = known ? pullsOf(get().view!) : NONE;
  const running = new Set(work.map((w) => w.id)), done = (results?.done ?? NONE as Done[]).filter((d) => !running.has(d.id)), { shots = NONE, links = NONE, files = NONE, media = NONE as Played } = results ?? {}, ready = todos.filter((t) => t.status === "completed").length;
  const some = ticket?.main || work.length || done.length || sum?.files || pulls.length || shots.length || links.length || files.length || media.length || todos.length;
  return <div className="side" data-side>
    <Card name="Where"><p className="where" title={s.cwd}><Icon name="folder" /><span>{shortPath(s.cwd)}</span></p>{branch && <p className="where" title={branch}><Icon name="branch" /><span>{branch}</span></p>}</Card>
    {hasTicket(ticket) && <TicketCard t={ticket} />}
    {work.length > 0 && <Card name="Running">{work.map((w) => <Running key={w.id} w={w} />)}</Card>}
    {done.length > 0 && <Card name="Finished"><Short of={done}>{(d) => <Row key={d.id} go={`done ${d.id}`} sign={<span title={SAYS[d.state]}><Mark kind={MARK[d.state]} /></span>} label={d.title} end={joined(d.note, ago(d.at))} fn={() => outputPanel(d.id, d.title)} />}</Short></Card>}
    {sum && sum.files > 0 && <Card name="Changes"><Row go="diff" sign="diff" label={plural(sum.files, "file")} end={<><ins>{`+${sum.plus}`}</ins> <del>{`−${sum.minus}`}</del></>} fn={() => changesPanel()} /></Card>}
    {pulls.length > 0 && <Card name={pulls.length === 1 ? "Pull request" : "Pull requests"}><Short of={pulls}>{(n) => { const p = prs?.find((x) => isSame(n, x)), key = joined(n.on === "bitbucket" && n.repo, n.number); return <Row key={key} go={`pull ${key}`} sign="pull" label={<>{`#${n.number}`}{p && !p.error && ` ${p.title}`}</>} end={prMark(p)} fn={prsPanel} />; }}</Short></Card>}
    {(shots.length > 0 || links.length > 0 || files.length > 0 || media.length > 0) && <Card name="Results">
      {shots.length > 0 && <Row go="shots" sign="image" label={count(shots.length, "screenshot")} fn={shotsPanel} />}
      {media.length > 0 && <Row go="media" sign={media.every((m) => m.sound) ? "sound" : "video"} label={count(media.length, playedWord(media))} fn={() => (media.length === 1 ? openFile(media[0].path, "/") : mediaPanel())} />}
      {links.length > 0 && <Row go="links" sign="out" label={count(links.length, "link")} fn={linksPanel} />}
      {files.length > 0 && <Row go="docs" sign="read" label={count(files.length, "Markdown file")} fn={() => (files.length === 1 ? openFile(files[0].path, "/") : madePanel())} />}
    </Card>}
    {todos.length > 0 && <Card name="Task list" more={`${ready} of ${todos.length} done`}><TodoList todos={todos} /></Card>}
    {!some && <Soft>{results === undefined ? "Loading…" : "Nothing here yet. What Claude runs, changes and makes shows here."}</Soft>}
    <Tools control={s.control} />
  </div>;
}
function Running({ w }: { w: Work }) {
  const stop = (e: React.MouseEvent<HTMLButtonElement>) => attempt(e.currentTarget, () => call(`/api/sessions/${get().view!.id}/stopwork`, { id: w.id })), text = <><b>{w.title}</b><small>{joined(w.kind, w.detail)}</small></>;
  // Only a command has a file with its output while it runs.
  return <div className="work"><div>{w.kind.toLowerCase() === "command" && w.background ? <button type="button" data-go={`done ${w.id}`} title="Show its output until now" onClick={() => outputPanel(w.id, w.title)}>{text}</button> : text}</div><button className="btn bad" type="button" aria-label={`Stop: ${w.title}`} onClick={stop}>Stop</button></div>;
}
const Tools = ({ control }: { control: string }) => {
  const tool = (sign: string, name: string, title: string, fn: () => void) => <button type="button" data-tool={sign} title={title} onClick={fn}><Icon name={sign} />{name}</button>;
  return <nav className="sidetools" aria-label="Tools of this session">{tool("search", "Search", "Search this conversation", searchPanel)}{(control === "full" || control === "resume") && tool("history", "Prompts", "Earlier prompts", promptsPanel)}{tool("copy", "Copy", "Copy conversation", copyPanel)}{control === "full" && tool("plug", "MCP", "MCP servers", mcpPanel)}</nav>;
};

/* ---------- the output of work in the background ---------- */
const address = (v: View, what: string) => `/api/sessions/${v.id}/${what}profile=${v.session!.profile}`;
const outputPanel = (id: string, title: string) => void panel(title, <OutputView id={id} />, { kind: "out", doc: true });
function OutputView({ id }: { id: string }) {
  const [v] = useState(() => get().view!), [out, setOut] = useState<Output | null>(null), [error, setError] = useState(""), head = useRef<HTMLDivElement>(null);
  const runs = useView((v) => v.work.some((w) => w.id === id)), done = useView((v) => v.results?.done.find((d) => d.id === id));
  const load = async () => { try { setOut(await call<Output>(`${address(v, "output?")}&work=${encodeURIComponent(id)}`)); setError(""); } catch (e) { setError(message(e)); } };
  useEffect(() => void load(), [runs]); // once more when it ends
  useLayoutEffect(() => { const s = head.current?.closest(".panel"); if (s && !out?.markdown) s.scrollTop = s.scrollHeight; }, [out]); // how it ended is at the end
  if (!out) return error ? <><ErrorLine>{error}</ErrorLine><div className="actions"><button className="btn" type="button" onClick={load}>Try again</button></div></> : <Soft>Loading…</Soft>;
  const state = runs ? "Still running" : !done ? "Ended" : joined(SAYS[done.state], done.note !== "stopped" && done.note, ago(done.at) === "now" ? "just now" : `${ago(done.at)} ago`);
  return <>
    <div className="dochead" ref={head}><small>{state}</small><span><CopyButton text={() => out.text} label="Copy all" />{(runs || !done) && <Small label="Reload" sign="reload" onClick={load} />}</span></div>
    {out.cut && <Soft>Only the end is shown.</Soft>}{error && <ErrorLine>{error}</ErrorLine>}
    {!out.text.trim() ? <Soft>{runs ? "It wrote nothing yet." : "It wrote nothing."}</Soft> : out.markdown ? <Markdown text={out.text} /> : <pre className="source">{out.text}</pre>}
  </>;
}

/* ---------- screenshots ---------- */
const shotsPanel = () => void panel("Screenshots", <Shots />, { kind: "shots", doc: true });
function Shots() {
  const [v] = useState(() => get().view!), shots = useView((v) => v.results?.shots) ?? NONE, [open, setOpen] = useState(""), [full, setFull] = useState(false), head = useRef<HTMLDivElement>(null), at = shots.findIndex((s) => s.key === open);
  const src = (key: string) => `${address(v, "shot?")}&key=${key}`, to = (key: string) => { setOpen(key); setFull(false); };
  useLayoutEffect(() => { const s = head.current?.closest(".panel"); if (s && open) s.scrollTop = 0; }, [open]);
  // The pictures come only for what is on the screen: one can be 1 MB.
  if (at < 0) return <><div className="dochead" ref={head}><small>{`${count(shots.length, "screenshot")}, newest first`}</small></div><div className="shots">{shots.map((s, i) => <button key={s.key} type="button" aria-label={`Screenshot ${i + 1}, ${ago(s.at)}`} onClick={() => to(s.key)}><img src={src(s.key)} alt="" loading="lazy" decoding="async" /></button>)}</div></>;
  return <><div className="dochead" ref={head}><Small label="All screenshots" sign="back" onClick={() => to("")} /><small>{`${at + 1} of ${shots.length} · ${ago(shots[at].at) === "now" ? "just now" : `${ago(shots[at].at)} ago`}`}</small><span><Small label="Previous" sign="back" disabled={at === 0} onClick={() => to(shots[at - 1].key)} /><Small label="Next" sign="right" disabled={at === shots.length - 1} onClick={() => to(shots[at + 1].key)} /></span></div>
    <button className={full ? "picture full" : "picture"} type="button" title={full ? "Fit to the width" : "Show the full size"} onClick={() => setFull(!full)}><img src={src(open)} alt={`Screenshot ${at + 1}`} /></button></>;
}

/* ---------- sound and video ---------- */
type Played = Results["media"];
const playedWord = (of: Played) => (of.every((m) => m.sound) ? "sound file" : of.some((m) => m.sound) ? "sound and video file" : "video");
const mediaPanel = () => void panel("Sound and video", <MediaList />, { kind: "page" });
function MediaList() {
  const media = useView((v) => v.results?.media) ?? NONE as Played;
  return <><Soft>Files that Claude named in its answers.</Soft><div className="choices">{media.map((m) => <button key={m.path} type="button" onClick={() => openFile(m.path, "/", mediaPanel)}><Icon name={m.sound ? "sound" : "video"} /><b>{fileName(m.path)}</b><small>{joined(shortPath(m.path.replace(/\/[^/]*$/, "")), ago(m.at))}</small></button>)}</div></>;
}

/* ---------- links and Markdown files ---------- */
const linksPanel = () => void panel("Links", <Links />, { kind: "links" });
function Links() {
  const links = useView((v) => v.results?.links) ?? NONE, bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  return <><Soft>Web pages that Claude named in its answers. They open in a new tab.</Soft><ul className="links">{links.map((l) => <li key={l.url}><Outside href={l.url} title={l.url}><Icon name="out" /><span><b>{l.text || bare(l.url)}</b><small>{joined(l.text && bare(l.url), ago(l.at))}</small></span></Outside></li>)}</ul></>;
}
const madePanel = () => void panel("Markdown files", <Made />, { kind: "page" });
function Made() {
  const files = useView((v) => v.results?.files) ?? NONE;
  return <><Soft>Files that Claude wrote in this session.</Soft><div className="choices">{files.map((f) => <button key={f.path} type="button" onClick={() => openFile(f.path, "/", madePanel)}><Icon name="read" /><b>{fileName(f.path)}</b><small>{joined(shortPath(f.path.replace(/\/[^/]*$/, "")), ago(f.at))}</small></button>)}</div></>;
}
