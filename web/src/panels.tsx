import { useEffect, useRef, useState } from "react";
import { canEnd, closeSession, endThere, holderOf, PinChoice, TellChoice } from "./actions.tsx";
import { attempt, call, message, refreshList } from "./api.ts";
import { browserPanel } from "./browser.tsx";
import { boxes, write } from "./boxes.ts";
import { canMove, carryPanel } from "./carry.tsx";
import { changesPanel } from "./changes.tsx";
import { docsPanel } from "./files.tsx";
import { Icon } from "./icons.tsx";
import { LabelChoice } from "./label.tsx";
import { isFocused, leaveReview, toggleFocus } from "./layout.tsx";
import { $, ago, FOCUS_KEY, joined, plural, shortPath, slim } from "./lib.ts";
import { say } from "./live.ts";
import { Markdown } from "./markdown.tsx";
import { checksOf, Mark, prsPanel } from "./prs.tsx";
import { sidePanel, toggleSide } from "./side.tsx";
import { terminalPanel } from "./terminal.tsx";
import { nameOf, get, isCurrent, listed, place, pullsOf, sawUntil, toast, useApp, useView } from "./state.ts";
import type { Match, McpServer, Session, Todo, Work } from "./types.ts";
import { Choice, closeDialog, confirmDialog, ErrorLine, openDialog, panel, Soft } from "./ui.tsx";

/* ---------- the views used most ---------- */
type ViewButton = { kind: "side" | "diff" | "pull" | "page" | "web" | "term"; title: string; label: React.ReactNode; end?: React.ReactNode; fn: () => void; /** Of the browser: Claude waits for you there, a page is open, or none is. */ state?: "need" | "on" | "off" };
/** Buttons in the header on a wide screen; on a phone, pills above the message box and tiles in the menu. */
export function ViewButtons({ place }: { place: "top" | "strip" | "menu" }) {
  const v = useView((v) => v), known = useApp((s) => (s.view?.session ? listed(s.view) : null)), numbers = known ? pullsOf(v) : [], shown = useApp((s) => s.review?.kind), browsing = useApp((s) => s.sessions.find((x) => x.id === s.view?.id)?.browsing) === true, asks = useView((v) => v.pending.some((p) => p.tool === "AskUserQuestion")), { sum, prs } = v, line = useWorkLine();
  const marks = (prs ?? []).filter((p) => !p.error && (p.state === "open" || p.state === "draft") && p.checks.length).map((p) => checksOf(p).mark), state = (["bad", "wait", "good"] as const).find((k) => marks.includes(k));
  const codex = useApp((s) => s.profiles.find((p) => p.id === v.session?.profile)?.agent === "codex");
  const all: (ViewButton | false)[] = [
    { kind: "diff", title: sum?.files ? plural(sum.files, "changed file") : "What this session changed", label: place === "strip" && sum ? plural(sum.files, "file") : "Changes", fn: () => changesPanel(), end: sum && sum.files > 0 && <small><ins>{`+${sum.plus}`}</ins> <del>{`−${sum.minus}`}</del></small> },
    numbers.length > 0 && { kind: "pull", title: [numbers.length === 1 ? "Pull request" : "Pull requests", state && { bad: "checks failing", wait: "checks running", good: "checks passed" }[state]].filter(Boolean).join(", "), label: numbers.length === 1 ? `PR #${numbers[0].number}` : `${numbers.length} PRs`, fn: prsPanel, end: state && <Mark kind={state} /> },
    !codex && { kind: "web", title: browsing ? (asks ? "Browser, Claude waits for you" : "Browser, a page is open") : "Browser, no page is open", label: "Browser", fn: browserPanel, state: browsing ? (asks ? "need" : "on") : "off" },
    { kind: "term", title: "A shell in the folder of this session", label: "Terminal", fn: () => terminalPanel() },
    { kind: "page", title: "Find and read a Markdown file", label: "Markdown", fn: () => docsPanel() },
    place === "top" && { kind: "side", title: line, label: "Details", fn: toggleSide, end: v.work.length > 0 && <small>{v.work.length}</small> },
  ];
  const press = (b: ViewButton) => { if (place === "menu") closeDialog(); if (get().review?.kind === b.kind) leaveReview(); else b.fn(); };
  const here = (b: ViewButton) => (place === "top" ? b.kind !== "page" /* it is in the menu */ : place === "menu" || (b.kind === "diff" ? sum : b.kind !== "page" && b.kind !== "term"));
  // On a phone this row is wider than the screen, so an open browser comes first.
  const first = (b: ViewButton) => (place === "strip" && b.state && b.state !== "off" ? 0 : 1);
  return all.filter((b) => b !== false).filter(here).sort((a, b) => first(a) - first(b)).map((b) => <button key={b.kind} type="button" className={place === "strip" ? "pill" : undefined} title={place === "top" ? undefined : b.title} data-kind={b.kind} data-state={b.state} aria-pressed={place === "top" ? shown === b.kind : undefined} onClick={() => press(b)}><Icon name={SIGN[b.kind]} />{place === "top" ? <Tip name={b.label} more={b.title.split(", ").slice(b.kind === "pull" || b.kind === "web" ? 1 : 0).join(", ")} /> : <span>{b.label}</span>}{b.end}</button>);
}
const SIGN: Record<ViewButton["kind"], string> = { side: "panel", diff: "diff", pull: "pull", page: "read", web: "web", term: "run" };
/** The name of a button that shows only a sign: under the mouse and at the focus. A screen reader reads it as the name. */
const Tip = ({ name, more }: { name: React.ReactNode; more?: string }) => <span className="tip">{name}{more && <small>{` ${more}`}</small>}</span>;
/* ---------- the session's menu ---------- */
export const sessionMenu = () => void panel("Session", <Menu />);
function Menu() {
  const s = useView((v) => v.session)!, context = useView((v) => v.meter?.context), line = useWorkLine(), full = s.control === "full", { went, came } = useView((v) => v.move), can = useApp(() => canMove(s));
  return <>
    <Soft>{joined(holderOf(s), nameOf(s.profile), shortPath(s.cwd))}</Soft>
    <div className="tiles"><ViewButtons place="menu" /></div>
    <div className="choices">
      <Choice sign="panel" label="Details" note="What runs, what ended and what Claude made" fn={() => sidePanel()} />
      <Choice sign="tasks" label="Tasks" value={line || "None"} fn={tasksPanel} />
      {!slim() && <Choice sign="focus" label={isFocused() ? "Leave focus mode" : "Focus mode"} note="Only the conversation and the message box" value={FOCUS_KEY} fn={() => { closeDialog(); toggleFocus(); }} />}
      {full && <Choice sign="gauge" label="Context" value={context == null ? "" : `${Math.round(context)}% used`} fn={contextPanel} />}
      {full && <Choice sign="plug" label="MCP servers" fn={mcpPanel} />}
      <hr />
      <Choice sign="search" label="Search this conversation" fn={searchPanel} />
      {boxes.session && <Choice sign="history" label="Earlier prompts" fn={promptsPanel} />}
      <Choice sign="copy" label="Copy conversation" note="Go on from an earlier answer, in a new session" fn={copyPanel} />
      {can && <Choice sign="move" label="Continue in another profile" note="For example when this account is out of its limit" fn={(b) => void attempt(b, () => carryPanel(s))} />}
      {came?.state === "done" && <Choice sign="out" label={`Continued from ${nameOf(came.from.profile)}`} note="Open the first session" fn={() => { location.hash = `#/s/${came.from.profile}/${came.from.id}`; }} />}
      {went?.state === "done" && <Choice sign="out" label={`Continued in ${nameOf(went.to.profile)}`} note="Open that session" fn={() => { location.hash = `#/s/${went.to.profile}/${went.to.id}`; }} />}
      <Choice name="docs" sign="read" label="Markdown files" fn={() => docsPanel()} />
      <hr />
      <LabelChoice s={s} /><PinChoice s={s} /><TellChoice s={s} />
      {full && <Choice sign="pencil" label="Rename" fn={() => renameDialog(s)} />}
      {canEnd(s) && <hr />}
      {s.control === "background" && <Choice sign="stop" label="Stop session" fn={askStop} bad />}
      {s.held && <Choice sign="close" label="Close it there" note={holderOf(s)} fn={() => endThere(s, s.held!)} bad />}
      {full && <Choice sign="close" label="Close session" fn={closeThis} bad />}
    </div>
  </>;
}
const askStop = () => confirmDialog("Stop this background session?", "Claude stops working on it. The conversation is saved.", "Stop session", () => attempt(null, () => call(`/api/sessions/${get().view!.id}/stop`, { profile: get().profile })));
export const closeThis = () => { void closeSession(get().view!.session!); };
export function renameDialog(s: Session) {
  openDialog(<form onSubmit={(e) => { e.preventDefault(); const title = e.currentTarget.querySelector("input")!.value; closeDialog(); void attempt(null, async () => { await call(`/api/sessions/${s.id}/rename`, { title }); await refreshList(); }); }}>
    <h3>Rename session</h3><input defaultValue={s.title} maxLength={100} required aria-label="Session name" />
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button className="btn primary" type="submit">Save name</button></div></form>);
  $<HTMLInputElement>("#dialog input")!.select();
}

/* ---------- tasks ---------- */
export function useWorkLine(): string {
  const work = useView((v) => v.work), todos = useView((v) => v.todos), done = todos.filter((t) => t.status === "completed").length;
  return joined(work.length > 0 && `${work.length} running`, done < todos.length && `${done} of ${todos.length} tasks done`);
}
const TODO: Record<Todo["status"], [sign: string, says: string]> = { pending: ["todo", "To do"], in_progress: ["doing", "Now"], completed: ["yes", "Done"] };
export const TodoList = ({ todos }: { todos: Todo[] }) => <ul className="todos">{todos.map((t) => <li key={t.id} className={t.status}><i role="img" title={TODO[t.status][1]} aria-label={TODO[t.status][1]}><Icon name={TODO[t.status][0]} /></i><span>{t.title}</span></li>)}</ul>;
export const tasksPanel = () => void panel("Tasks", <Tasks />);
function Tasks() {
  const work = useView((v) => v.work), todos = useView((v) => v.todos), full = useView((v) => v.session!.control) === "full";
  const codex = get().profiles.find((p) => p.id === get().view?.session?.profile)?.agent === "codex";
  const stop = (w: Work) => (e: React.MouseEvent<HTMLButtonElement>) => attempt(e.currentTarget, () => call(`/api/sessions/${get().view!.id}/stopwork`, { id: w.id }));
  return <>
    {work.length > 0 && <><h4>Running now</h4>{work.map((w) => <div key={w.id} className="work"><div><b>{w.title}</b><small>{joined(w.kind, w.detail)}</small></div>{!codex && <button className="btn bad" type="button" aria-label={`Stop: ${w.title}`} onClick={stop(w)}>Stop</button>}</div>)}</>}
    {todos.length > 0 && <><h4>Task list</h4><TodoList todos={todos} /></>}
    {!work.length && !todos.length && <Soft>{full ? "Nothing runs in the background, and Claude has no task list." : "Claude has no task list. Background work shows only for sessions that are open here."}</Soft>}
  </>;
}

/* ---------- context ---------- */
type ContextUse = { percentage: number; totalTokens: number; maxTokens: number; parts: { name: string; tokens: number }[] };
const thousands = (n: number) => (n < 1000 ? String(n) : `${Math.round(n / 1000)}k`);
export const contextPanel = () => void panel("Context", <Context />);
function Context() {
  const now = useView((v) => v.meter?.context), [c, setUse] = useState<ContextUse | null>(null), [error, setError] = useState("");
  useEffect(() => { let on = true; call<ContextUse>(`/api/sessions/${get().view!.id}/context`).then((r) => { if (on) setUse(r); }, (e) => { if (on) setError(message(e)); }); return () => { on = false; }; }, [now]); // counts again only when it changed
  if (error) return <ErrorLine>{error}</ErrorLine>;
  if (!c) return <Soft>Counting…</Soft>;
  const send = (text: string) => attempt(null, async () => { closeDialog(); await say(text); });
  return <>
    <p><b>{`${Math.round(c.percentage)}% used`}</b>{` · ${c.totalTokens.toLocaleString("en")} of ${c.maxTokens.toLocaleString("en")} tokens · ${Math.max(0, c.maxTokens - c.totalTokens).toLocaleString("en")} left`}</p><progress max={100} value={c.percentage} aria-label="Context used" />
    <dl>{c.parts.toSorted((a, b) => b.tokens - a.tokens).flatMap((p, i) => [<dt key={`${i} name`}>{p.name}</dt>, <dd key={`${i} size`}>{thousands(p.tokens)}</dd>])}</dl>
    <Soft>Compact replaces the conversation with a summary. Clear starts an empty one; the old one stays under Earlier.</Soft>
    <div className="actions"><button className="btn bad" type="button" onClick={() => confirmDialog("Clear the context?", "Claude forgets this conversation. The old one stays under Earlier.", "Clear", () => send("/clear"))}>Clear</button><button className="btn primary" type="button" onClick={() => send("/compact")}>Compact</button></div>
  </>;
}

/* ---------- a second conversation that ends at an answer you choose ---------- */
export const copyPanel = () => void panel("Copy conversation", <Copy />);
function Copy() {
  const [v] = useState(() => get().view!), line = (t: string) => t.replace(/[#*`>]/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
  const codex = get().profiles.find((p) => p.id === v.session?.profile)?.agent === "codex";
  const copy = (button: HTMLButtonElement, upTo: string) => attempt(button, async () => {
    const s = await call(`/api/sessions/${v.id}/copy`, { profile: v.session!.profile, upTo, mode: v.mode });
    sawUntil(s.id, v.readTo); // you read it in the first one
    closeDialog(); await refreshList(); location.hash = `#/s/${s.profile}/${s.id}`; toast("This is the copy. Write a message to go on from here.");
  });
  return <>
    <Soft>{codex ? "Choose an answer. The copy includes the whole turn, even the steps after that answer." : "Choose the last answer to keep. A new session opens with everything up to there, and this one stays as it is."} Files on the computer do not go back.</Soft>
    {v.log.points.length > 0 ? <div className="choices">{v.log.points.toReversed().map((p) => <button key={p.uuid} type="button" onClick={(e) => copy(e.currentTarget, p.uuid)}><Icon name="copy" /><b>{line(p.you) || "Start of what is shown"}</b><small>{line(p.answer)}</small></button>)}</div> : <Soft>{codex ? "There is no answer to copy here yet." : "Claude has not answered yet."}</Soft>}
  </>;
}

/* ---------- MCP servers ---------- */
const MCP: [McpServer["status"], string][] = [["failed", "Failed"], ["pending", "Connecting"], ["connected", "Connected"], ["needs-auth", "Needs login"], ["disabled", "Off"]];
const MCP_FROM: Record<string, string> = { user: "Your settings", project: "This project", local: "This project, only you", claudeai: "claude.ai", plugin: "Plugin", managed: "Managed", enterprise: "Managed", sdk: "Hwee" };
export const mcpPanel = () => void panel("MCP servers", <Mcp />);
function Mcp() {
  const [v] = useState(() => get().view!), [servers, setServers] = useState<McpServer[] | null>(null), [error, setError] = useState(""), [asking, setAsking] = useState(true), end = useRef<HTMLDivElement>(null);
  const load = async () => {
    setError(""); setAsking(true);
    try {
      const { servers } = await call<{ servers: McpServer[] }>(`/api/sessions/${v.id}/mcp`);
      if (!isCurrent(v)) return;
      // Your own servers before the claude.ai list, which also names connectors you never used.
      setServers(servers.toSorted((a, b) => Number(a.from === "claudeai") - Number(b.from === "claudeai") || a.name.localeCompare(b.name)));
      end.current?.closest(".panel")?.scrollTo(0, 0); // problems are at the top
    } catch (e) { setError(message(e)); }
    setAsking(false);
  };
  useEffect(() => void load(), []);
  const codex = get().profiles.find((p) => p.id === v.session?.profile)?.agent === "codex";
  if (error) return <><ErrorLine>{error}</ErrorLine><button className="btn" onClick={load}>Check again</button></>;
  if (!servers) return <Soft>Asking {codex ? "Codex" : "Claude Code"}…</Soft>;
  if (!servers.length) return <><Soft>This session has no MCP servers.</Soft><button className="btn" disabled={asking} onClick={load}>Check again</button></>;
  return <>
    {MCP.flatMap(([status, label]) => {
      const found = servers.filter((s) => s.status === status);
      return found.length ? [<h4 key={status} className={status === "failed" ? "error" : undefined}>{`${label} · ${found.length}`}</h4>, status === "needs-auth" && <Soft key="how">{codex ? "Run codex mcp login with the server name and this profile’s CODEX_HOME." : "Claude cannot use these until you log in. To log in, run claude in a terminal, then /mcp."}</Soft>,
        <ul key={`${status} list`} className="mcp">{found.map((s) => <li key={s.name}><b>{s.name.replace(/^claude\.ai /, "")}</b><small>{joined(MCP_FROM[s.from] ?? s.from, status === "connected" && plural(s.tools, "tool"))}</small>{s.names?.length ? <details><summary>Tools</summary><small>{s.names.join(", ")}</small></details> : null}{s.error && <small className="why">{s.error}</small>}</li>)}</ul>] : [];
    })}
    <div className="actions" ref={end}><button className="btn" type="button" disabled={asking} onClick={load}>Check again</button></div>
  </>;
}

/* ---------- search ---------- */
const WHO: Record<Match["who"], string> = { you: "You", claude: "Claude", tool: "Tool" };
/** `base`: the folder of that conversation, for the files it names. */
function Hit({ m, q, base }: { m: Match; q: string; base?: string }) {
  const [opened, setOpened] = useState(false), at = m.text.toLowerCase().indexOf(q.toLowerCase()), from = Math.max(0, at - 50);
  return <details onToggle={() => setOpened(true)}><summary><small>{joined(WHO[m.who], m.at && new Date(m.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }))}</small>
    <span>{from > 0 && "…"}{m.text.slice(from, at)}<mark>{m.text.slice(at, at + q.length)}</mark>{m.text.slice(at + q.length, at + q.length + 120)}</span></summary>
    {opened && (m.who === "claude" ? <Markdown text={m.text} base={base} /> : <pre>{m.text}</pre>)}</details>;
}
export function searchPanel() { $("input", panel("Search", <Search />))!.focus(); }
type Found = { key: number; q: string; matches: Match[] };
function Search() {
  const [v] = useState(() => get().view!), [found, setFound] = useState<Found | null>(null), [error, setError] = useState(""), turn = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const find = (words: string) => {
    clearTimeout(timer.current);
    const mine = ++turn.current, q = words.trim();
    if (q.length < 2) { setFound(null); setError(""); return; }
    timer.current = setTimeout(async () => {
      try { const { matches } = await call<{ matches: Match[] }>(`/api/sessions/${v.id}/search?profile=${v.session!.profile}&q=${encodeURIComponent(q)}`); if (mine === turn.current) { setFound({ key: mine, q, matches }); setError(""); } }
      catch (e) { if (mine === turn.current) setError(message(e)); }
    }, 250);
  };
  return <><input type="search" placeholder="Words in this conversation" aria-label="Search this conversation" onInput={(e) => find(e.currentTarget.value)} />
    <div className="found">{error ? <ErrorLine>{error}</ErrorLine> : found && <><Soft>{!found.matches.length ? "Nothing found." : found.matches.length === 50 ? "The newest 50 matches" : `${found.matches.length} ${found.matches.length === 1 ? "match" : "matches"}, newest first`}</Soft>
      {found.matches.map((m, i) => <Hit key={`${found.key} ${i}`} m={m} q={found.q} />)}</>}</div></>;
}
/** Every saved conversation of this profile, the newest first. */
export const allPanel = (first: string) => void panel("All conversations", <SearchAll first={first} />);
type FoundAll = { key: number; q: string; more: boolean; sessions: { id: string; title: string; cwd: string; changed: number; matches: Match[] }[] };
function SearchAll({ first }: { first: string }) {
  const [p] = useState(() => get().profile), [found, setFound] = useState<FoundAll | null>(null), [says, setSays] = useState<{ text: string; bad?: boolean }>({ text: "" }), asked = useRef<AbortController>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), turn = useRef(0);
  const find = async (words: string) => {
    const q = words.trim(), mine = new AbortController();
    asked.current?.abort(); asked.current = mine;
    if (q.length < 3) { setFound(null); setSays({ text: "Write at least 3 letters." }); return; }
    setFound(null); setSays({ text: "Searching…" });
    try { const r = await call<Omit<FoundAll, "key" | "q">>(`/api/search?profile=${p}&q=${encodeURIComponent(q)}`, null, mine.signal); if (asked.current === mine) setFound({ ...r, q, key: ++turn.current }); }
    catch (e) { if (asked.current === mine) setSays({ text: message(e), bad: true }); }
  };
  useEffect(() => { void find(first); return () => clearTimeout(timer.current); }, []);
  return <><input type="search" defaultValue={first} placeholder="Words in any conversation" aria-label="Search all conversations" onInput={(e) => { const words = e.currentTarget.value; clearTimeout(timer.current); timer.current = setTimeout(() => find(words), 400); }} />
    <div className="found">{!found ? says.bad ? <ErrorLine>{says.text}</ErrorLine> : <Soft>{says.text}</Soft> : <>
      <Soft>{!found.sessions.length ? "Nothing found." : found.more ? `The newest ${found.sessions.length} conversations. Add a word to find older ones.` : `${plural(found.sessions.length, "conversation")}, newest first`}</Soft>
      {found.sessions.map((s) => <section key={`${found.key} ${s.id}`}><a className="from" href={`#/s/${p}/${s.id}`} onClick={closeDialog}><b>{s.title}</b><small>{joined(place(s.cwd), ago(s.changed))}</small></a>{s.matches.map((m, i) => <Hit key={i} m={m} q={found.q} base={s.cwd} />)}</section>)}</>}</div></>;
}

/* ---------- earlier prompts ---------- */
export const promptsPanel = () => void panel("Earlier prompts", <Prompts />);
function Prompts() {
  const [v] = useState(() => get().view!), [prompts, setPrompts] = useState<string[] | null>(null), [error, setError] = useState(""), [filter, setFilter] = useState("");
  useEffect(() => { call<{ prompts: string[] }>(`/api/sessions/${v.id}/prompts?profile=${v.session!.profile}`).then((r) => setPrompts(r.prompts), (e) => setError(message(e))); }, []);
  const found = (prompts ?? []).filter((p) => p.toLowerCase().includes(filter.trim().toLowerCase()));
  return <><Soft>Tap one to put it in the message box. It is not sent yet.</Soft><input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" aria-label="Filter earlier prompts" />
    <div className="choices">{error ? <ErrorLine>{error}</ErrorLine> : found.length > 0 ? found.map((p, i) => <button key={i} type="button" onClick={() => { closeDialog(); write(boxes.session, p); }}><span>{p}</span></button>) : <Soft>{prompts ? "No prompt matches." : "Loading…"}</Soft>}</div></>;
}
