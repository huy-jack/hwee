import { useRef } from "react";
import { addRow, attempt, lookRows, pickOwner, putFirst, removeRow, setPriority, showAgenda } from "./api.ts";
import { boxes } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { ago, plural } from "./lib.ts";
import { get, nameOf, set, useApp } from "./state.ts";
import type { AgendaRow, Source } from "./types.ts";
import { Choice, panel, Soft } from "./ui.tsx";

/*
 * The to-do list on the start page, as the Tasks view: your own rows, and what GitHub, Linear, Jira and Bitbucket say is yours. The server says in which group a row is and why; this only draws it.
 * A row has no tick. A row of your own goes when you remove it, and every other row goes when its work is over.
 */
const LEVEL = ["", "low", "medium", "high", "urgent"], WORD = ["", "Low", "Medium", "High", "Urgent"];
export const movesIn = (rows: AgendaRow[]) => rows.filter((r) => r.group === "move").length;
export const nameOfRow = (row: AgendaRow) => (row.ref ? `${row.ref} ${row.title}` : row.title);
/** The sessions of a row. A server from before 1.41 names only one. */
export const idsOf = (row: AgendaRow): string[] => row.sessions?.map((x) => x.id) ?? (row.session ? [row.session.id] : []);

/** The row goes in the box for a new session. You say what to do there, or you send it as it is. */
export function begin(row: AgendaRow) {
  set({ begin: { key: row.key, title: nameOfRow(row), say: row.say, folder: row.folder }, homeOpen: true });
  boxes.home?.text.focus();
}
/** The service of a page, by its address: the same words for the button and for where a priority comes from. "": another place. */
export const serviceOf = (url: string) => (/^https:\/\/linear\.app\//.test(url) ? "Linear" : /^https:\/\/[\w-]+\.atlassian\.net\//.test(url) ? "Jira" : /^https:\/\/github\.com\//.test(url) ? "GitHub" : /^https:\/\/bitbucket\.org\//.test(url) ? "Bitbucket" : "");
/** Where the priority of a row comes from, in words. */
const whence = (row: AgendaRow) => (row.from === "you" ? "You gave it this priority." : row.from === "label" ? `Its label on GitHub says “${row.priority}”.` : row.from === "ticket" ? `${serviceOf(row.url) || "Its ticket"} says “${row.priority}”.` : "It has no priority.");
/** The priority as a word that you can read at once: Urgent, High, Medium, Low. A word of the service that Hwee does not know is shown as it is, in grey. */
export function Prio({ row }: { row: AgendaRow }) {
  const word = row.level ? WORD[row.level] : row.priority;
  return word ? <i className={`prio p${row.level}`} title={whence(row)}>{word}</i> : <i className="prio none" aria-hidden="true" />;
}
/** Your priority for a row, on any row: a ticket, a pull request, an issue or your own. */
export function priorityPanel(row: AgendaRow) {
  const mine = row.from === "you" ? row.level : -1;
  panel(`Priority: ${nameOfRow(row)}`, <><Soft>{whence(row)}</Soft><div className="choices">
    {[4, 3, 2, 1, 0].map((l) => <Choice key={l} sign={mine === l ? "check" : l ? LEVEL[l] : "no"} label={l ? WORD[l] : "None"} fn={() => void setPriority(row, l)} />)}
    {row.from === "you" && <><hr /><Choice sign="undo" label="Remove yours" note="The priority of its ticket or label counts again" fn={() => void setPriority(row, null)} /></>}
  </div></>);
}
/** The menu of a task: the same as its buttons when it is open, for a phone and for the keyboard. */
export function rowMenu(row: AgendaRow) {
  const own = row.kind === "own", has = idsOf(row).length > 0, service = serviceOf(row.url);
  panel(nameOfRow(row), <><Soft>{[row.lead, row.why].filter(Boolean).join(": ") || row.state || "Not started"}</Soft><div className="choices">
    <Choice sign="plus" label={has ? "Start another session for it" : "Start a session for it"} fn={() => begin(row)} />
    {row.url && <Choice sign="web" label={service ? `Open in ${service}` : "Open its page"} fn={() => void open(row.url, "_blank", "noreferrer")} />}
    <Choice sign="effort" label="Priority" value={row.level ? WORD[row.level] : row.priority || "None"} fn={() => priorityPanel(row)} />
    <Choice sign="pin" label={row.first ? "No longer first" : "Put first"} note={row.first ? undefined : "It goes to the top of Your move"} fn={() => void putFirst(row, !row.first)} />
    {own && <><hr /><Choice sign="close" label="Remove from the list" fn={() => void removeRow(row)} bad /></>}
  </div></>);
}
/**
 * A task in the Tasks view: one line with its priority, its name, its state in a few words and how many sessions it has. A press opens it: why it is in its state,
 * its sessions and its buttons come under it. `prio`: some task has a priority, so each line keeps a place for one and the names start at one place.
 */
export function TaskHead({ row, open, flip, prio }: { row: AgendaRow; open: boolean; flip: () => void; prio: boolean }) {
  const n = idsOf(row).length, name = nameOfRow(row);
  // The step is an attribute, not a class: words like "ready" are classes of other parts of the page.
  return <div className={`todo task${open ? " isopen" : ""}${row.first ? " first" : ""}`} data-key={row.key} data-step={row.step}>
    <button className="open" type="button" aria-expanded={open} onClick={flip}>
      {prio && <Prio row={row} />}<span className="at">{row.first && <Icon name="pin" />}{row.title}</span>{row.ref && <span className="ref">{row.ref}</span>}
      <span className="taskstate" data-step={row.step}>{row.state || row.lead || "Not started"}</span><span className="taskcount">{n ? plural(n, "session") : ""}</span>
    </button>
    <span className="tact"><button className="ico more" type="button" aria-label={`More: ${name}`} title="More" onClick={() => rowMenu(row)}><Icon name="dots" /></button></span>
  </div>;
}
/** The top of an open task: why it is in its state, and the status of its ticket in the words of the service. */
export function TaskWhy({ row }: { row: AgendaRow }) {
  const reason = [row.lead, row.why].filter(Boolean).join(": "), service = serviceOf(row.url);
  return <p className="in taskwhy">{reason || (row.kind === "own" ? "Your own task. No session works on it yet." : "No session works on it yet.")}{row.status && !reason.includes(row.status) && <small>{`${service || "Status"}: ${row.status}`}</small>}</p>;
}
/** The bottom of an open task: its buttons. */
export function TaskButtons({ row }: { row: AgendaRow }) {
  const service = serviceOf(row.url), has = idsOf(row).length > 0;
  return <div className="in taskbtns">
    <button className="btn" type="button" onClick={() => begin(row)}><Icon name="plus" />{has ? "New session" : "Start a session"}</button>
    {row.url && <a className="btn" href={row.url} target="_blank" rel="noreferrer"><Icon name="out" />{service ? `Open in ${service}` : "Open its page"}</a>}
    <button className="btn" type="button" onClick={() => priorityPanel(row)}><Icon name="effort" />{row.level ? `Priority: ${WORD[row.level]}` : row.priority ? `Priority: ${row.priority}` : "Priority"}</button>
    <button className="btn" type="button" aria-pressed={row.first} onClick={() => void putFirst(row, !row.first)}><Icon name="pin" />{row.first ? "No longer first" : "Put first"}</button>
    {row.kind === "own" && <button className="btn bad" type="button" onClick={() => void removeRow(row)}><Icon name="close" />Remove</button>}
  </div>;
}

/** What does not answer is first, so that a narrow screen does not cut it off. Then one "From" for all that answered. */
export const fromLine = (sources: Source[]) => { const good = sources.filter((s) => !s.problem).map((s) => `${s.name} ${ago(s.at)}`); return [...sources.filter((s) => s.problem).map((s) => `${s.name}: ${s.problem}${s.at ? ` This is from ${ago(s.at)}.` : ""}`), ...(good.length ? [`From ${good.join(", ")}`] : [])].join(" · "); };
export function listMenu() {
  const p = get().profile, owners = get().agenda?.owners ?? [];
  panel("To do", <><Soft>{`The list of ${nameOf(p)}. Each profile has its own.`}</Soft><div className="choices">
    {owners.length > 0 && <>{owners.map((o) => <Choice key={o.name} sign="eye" label={`Show ${o.name} on GitHub here`} note={o.picked ? "Your choice" : o.here ? "Most of its sessions are in this profile" : "Most of its sessions are in another profile"} on={o.here} name={`owner-${o.name}`} fn={() => void pickOwner(o.name, !o.here)} />)}
      {owners.some((o) => o.picked) && <Choice sign="undo" label="Let Hwee choose again" note="Each owner shows in the profile whose sessions work for it most" fn={() => { for (const o of owners.filter((x) => x.picked)) void pickOwner(o.name, null); }} />}<hr /></>}
    <Choice sign="eye" label="Hide the to-do list" note="Your own rows are kept. Turn it on again in Settings, Sessions." fn={() => void showAgenda(p, false)} />
  </div></>);
}
export function Add() {
  const input = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const add = () => attempt(button.current, async () => { const text = input.current!.value.trim(); if (text && await addRow(text)) input.current!.value = ""; });
  return <form className="addrow" onSubmit={(e) => { e.preventDefault(); void add(); }}><input ref={input} type="text" name="todo" maxLength={2000} autoComplete="off" placeholder="Add something to do" aria-label="Add something to do" /><button ref={button} className="ico" type="submit" aria-label="Add to the list" title="Add (Enter)"><Icon name="plus" /></button></form>;
}
/** An empty list says how to fill it. Without any source it also says where the rows of GitHub, Linear and Jira come from. */
export function TasksEmpty() {
  const sources = useApp((s) => s.agenda?.sources.length ?? 0);
  return <p className="empty tasksempty">Nothing is on your list. Type what you have to do above, and press Enter.{sources === 0 && <small>Hwee also shows your pull requests and issues of GitHub here, and your tickets of Linear and Jira. GitHub needs its program gh, logged in on this computer. Linear and Jira need a connection of Claude Code: press Look again to read them.</small>}</p>;
}
/** Above the Tasks view: the field to add a row, where the rows come from, and the menu of the list. */
export function TasksTop() {
  const sources = useApp((s) => s.agenda?.sources ?? []), problem = sources.some((s) => s.problem);
  return <div className="taskstop"><Add /><span className="tools">{sources.length > 0 && <small className={problem ? "from error" : "from"} title={fromLine(sources)}>{fromLine(sources)}</small>}
    <button className="ico" type="button" aria-label="Look again" title="Look again" onClick={(e) => void attempt(e.currentTarget, lookRows)}><Icon name="reload" /></button>
    <button className="ico" type="button" aria-label="More: To do" title="More" onClick={listMenu}><Icon name="dots" /></button></span></div>;
}
