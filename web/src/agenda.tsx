import { useRef, useState } from "react";
import { addRow, attempt, lookRows, putFirst, removeRow, showAgenda } from "./api.ts";
import { boxes } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { ago, plural, store } from "./lib.ts";
import { get, nameOf, needsYou, set, useApp } from "./state.ts";
import { useSwipe } from "./swipe.ts";
import type { AgendaGroup, AgendaRow, Source } from "./types.ts";
import { Choice, panel, Soft } from "./ui.tsx";

/*
 * The to-do list on the start page: your own rows, and what GitHub says is yours. The server says in which group a row is and why; this only draws it.
 * A row has no tick. A row of your own goes when you remove it, and every other row goes when its work is over.
 */
const GROUPS: [AgendaGroup, string][] = [["move", "Your move"], ["wait", "Waiting"], ["new", "Not started"]];
const LEVEL = ["", "low", "medium", "high", "urgent"];
export const movesIn = (rows: AgendaRow[]) => rows.filter((r) => r.group === "move").length;
const nameOfRow = (row: AgendaRow) => (row.ref ? `${row.ref} ${row.title}` : row.title);

/** The row goes in the box for a new session. You say what to do there, or you send it as it is. */
export function begin(row: AgendaRow) {
  set({ begin: { key: row.key, title: nameOfRow(row), say: row.say, folder: row.folder }, homeOpen: true });
  boxes.home?.text.focus();
}
/** The session of a row shows in the list beside it while the mouse is on the row. */
const mark = (id: string | undefined, on: boolean) => { if (id) document.getElementById(`s-${id}`)?.toggleAttribute("data-hot", on); };

/** Before the name: that you put it first, the priority of a ticket, or what kind of row it is. */
function Sign({ row }: { row: AgendaRow }) {
  if (row.first) return <i className="sign first" role="img" aria-label="First"><Icon name="pin" /></i>;
  if (row.level) return <i className={`sign ${LEVEL[row.level]}`} role="img" aria-label={`${row.priority} priority`} title={`${row.priority} priority`}><Icon name={LEVEL[row.level]} /></i>;
  return <i className="sign" aria-hidden="true">{row.kind === "own" ? <span className="dot" /> : <Icon name={row.kind === "pr" ? "pull" : row.kind === "issue" ? "doing" : "ticket"} />}</i>;
}
function Row({ row }: { row: AgendaRow }) {
  const own = row.kind === "own", s = row.session, name = nameOfRow(row), swipe = useSwipe(own ? () => void removeRow(row) : null), profile = useApp((x) => x.profile);
  const href = s ? `#/s/${s.profile || profile}/${s.id}` : row.url, place = !s || row.step === "paused" ? "" : s.closed ? "Session under Earlier" : s.more ? plural(s.more + 1, "session") : "";
  const inside = <><Sign row={row} /><span className="at">{row.title}</span>{row.ref && <span className="ref">{row.ref}</span>}<span className="why">{row.lead && <b>{row.why ? `${row.lead}: ` : row.lead}</b>}{row.why}{place && <small>{place}</small>}</span></>;
  const more = () => panel(name, <><Soft>{[row.lead, row.why].filter(Boolean).join(": ") || "Not started"}</Soft><div className="choices">
    {s ? <Choice sign="out" label="Open its session" fn={() => { location.hash = href; }} /> : <Choice sign="plus" label="Start a session for it" fn={() => begin(row)} />}
    {row.url && <Choice sign="web" label={row.kind === "ticket" ? "Open the ticket" : "Open on GitHub"} fn={() => void open(row.url, "_blank", "noreferrer")} />}
    <Choice sign="pin" label={row.first ? "No longer first" : "Put first"} note={row.first ? undefined : "It goes to the top of Your move"} fn={() => void putFirst(row, !row.first)} />
    {own && <><hr /><Choice sign="close" label="Remove from the list" fn={() => void removeRow(row)} bad /></>}
  </div></>);
  return <div className={`todo ${row.step}`} data-key={row.key} data-swipe={own ? "Remove" : undefined} {...swipe} onMouseEnter={() => mark(s?.id, true)} onMouseLeave={() => mark(s?.id, false)}>
    {s ? <a className="open" href={href}>{inside}</a> : row.url ? <a className="open" href={row.url} target="_blank" rel="noreferrer">{inside}</a> : <button className="open" type="button" onClick={() => begin(row)}>{inside}</button>}
    <span className="tact">
      {!s && <button className="mini" type="button" aria-label={`Start: ${name}`} title="Start a session for it" onClick={() => begin(row)}><span>Start</span></button>}
      {s && row.url && <a className="ico fine" href={row.url} target="_blank" rel="noreferrer" aria-label={`Open outside Hwee: ${name}`} title={row.kind === "ticket" ? "Open the ticket" : "Open on GitHub"}><Icon name="out" /></a>}
      <button className="ico fine" type="button" aria-pressed={row.first} aria-label={`${row.first ? "No longer first" : "Put first"}: ${name}`} title={row.first ? "No longer first" : "Put first"} onClick={() => void putFirst(row, !row.first)}><Icon name="pin" /></button>
      {own && <button className="ico fine" type="button" aria-label={`Remove: ${name}`} title="Remove from the list" onClick={() => void removeRow(row)}><Icon name="close" /></button>}
      <button className="ico more" type="button" aria-label={`More: ${name}`} title="More" onClick={more}><Icon name="dots" /></button>
    </span>
  </div>;
}

/** What does not answer is first, so that a narrow screen does not cut it off. Then one "From" for all that answered. */
const fromLine = (sources: Source[]) => { const good = sources.filter((s) => !s.problem).map((s) => `${s.name} ${ago(s.at)}`); return [...sources.filter((s) => s.problem).map((s) => `${s.name}: ${s.problem}${s.at ? ` This is from ${ago(s.at)}.` : ""}`), ...(good.length ? [`From ${good.join(", ")}`] : [])].join(" · "); };
function listMenu() {
  const p = get().profile;
  panel("To do", <><Soft>{`The list of ${nameOf(p)}. Each profile has its own.`}</Soft><div className="choices">
    <Choice sign="eye" label="Hide the to-do list" note="Your own rows are kept. Turn it on again in Settings, Sessions." fn={() => void showAgenda(p, false)} />
  </div></>);
}
function Add() {
  const input = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const add = () => attempt(button.current, async () => { const text = input.current!.value.trim(); if (text && await addRow(text)) input.current!.value = ""; });
  return <form className="addrow" onSubmit={(e) => { e.preventDefault(); void add(); }}><input ref={input} type="text" name="todo" maxLength={2000} autoComplete="off" placeholder="Add something to do" aria-label="Add something to do" /><button ref={button} className="ico" type="submit" aria-label="Add to the list" title="Add (Enter)"><Icon name="plus" /></button></form>;
}
/** The second list of the start page. Nothing of it is drawn when the list is off, or when the server has none. */
export function Agenda() {
  const agenda = useApp((s) => s.agenda), [low, setLow] = useState(() => store.get("todolow", "") === "open");
  if (!agenda?.on) return null;
  const { rows, sources } = agenda, problem = sources.some((s) => s.problem);
  const group = ([key, name]: (typeof GROUPS)[number]) => {
    const of = rows.filter((r) => r.group === key), quiet = key === "new" ? of.filter((r) => r.level === 1) : [], shown = low ? of : of.filter((r) => !quiet.includes(r));
    const flip = () => { store.set("todolow", low ? "" : "open"); setLow(!low); };
    return of.length > 0 && <section key={key} className={key} aria-label={name}><h3>{name}<small>{of.length}</small></h3>{shown.map((r) => <Row key={r.key} row={r} />)}
      {quiet.length > 0 && <button className="lowfold" type="button" aria-expanded={low} onClick={flip}><Icon name={low ? "down" : "right"} />{low ? "Hide the rows with low priority" : `${quiet.length} more with low priority`}</button>}</section>;
  };
  return <section id="agenda" aria-label="To do">
    <header><h2>To do</h2>{sources.length > 0 && <small className={problem ? "from error" : "from"} title={fromLine(sources)}>{fromLine(sources)}</small>}
      <button className="ico" type="button" aria-label="Look again" title="Look again" onClick={(e) => void attempt(e.currentTarget, lookRows)}><Icon name="reload" /></button>
      <button className="ico" type="button" aria-label="More: To do" title="More" onClick={listMenu}><Icon name="dots" /></button></header>
    <Add />
    <div className="todos2">{GROUPS.map(group)}
      {!rows.length && <p className="empty">Nothing is on your list. Type what you have to do, and press Enter.{!sources.length && <small>Hwee also shows your pull requests and issues of GitHub here, and your tickets of Linear and Jira. GitHub needs its program gh, logged in on this computer. Linear and Jira need a connection of Claude Code: press Look again to read them.</small>}</p>}</div>
  </section>;
}
/** Where the two lists do not fit side by side, this chooses one. The number says how many rows are your move. */
export function HomeTabs() {
  const agenda = useApp((s) => s.agenda), tab = useApp((s) => s.tab), waits = useApp((s) => s.sessions.filter(needsYou).length);
  if (!agenda?.on) return null;
  const pick = (to: "sessions" | "agenda") => { store.set("hometab", to); set({ tab: to }); }, moves = movesIn(agenda.rows);
  return <div id="hometabs" role="tablist" aria-label="What the start page shows">
    <button type="button" role="tab" aria-selected={tab === "sessions"} onClick={() => pick("sessions")}>Sessions{waits > 0 && <small className="need">{waits}</small>}</button>
    <button type="button" role="tab" aria-selected={tab === "agenda"} onClick={() => pick("agenda")}>To do{moves > 0 && <small>{moves}</small>}</button>
  </div>;
}
