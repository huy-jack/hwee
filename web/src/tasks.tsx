import { useState } from "react";
import { addRow, attachSession } from "./api.ts";
import { begin, idsOf, nameOfRow } from "./agenda.tsx";
import { Icon } from "./icons.tsx";
import { store } from "./lib.ts";
import { get, needsYou, pullsIn, set, useApp, type State } from "./state.ts";
import type { AgendaRow, Session } from "./types.ts";
import { Choice, closeDialog, panel, Soft } from "./ui.tsx";

/*
 * The Tasks view of the start page: each row of the to-do list, with the sessions that work on it under it, and the sessions of no row after them.
 * The server says which session is under which row. Here you only choose another row for a session.
 */

/** The start page shows tasks. Beside a session, and in the settings, the list is the list of sessions. */
export const showsTasks = (s: State) => s.agenda?.on === true && s.tab === "tasks" && !s.view && !s.setPage;
export const rowOf = (rows: AgendaRow[], id: string) => rows.find((r) => idsOf(r).includes(id));
const pick = (to: State["tab"]) => { store.set("homeview", to); set({ tab: to }); };

/** The tasks under Your move: the ones where you act, and no session asks you. A session that asks is counted on the Sessions tab already. */
export const yourMove = (s: State) => { const asks = new Set(s.sessions.filter(needsYou).map((x) => x.id)); return (s.agenda?.on ? s.agenda.rows : []).filter((r) => r.group === "move" && !idsOf(r).some((id) => asks.has(id))).length; };
/** Tasks or Sessions, on this device. In the header on a wide screen, and under the search on a phone. */
export function ViewSwitch({ where }: { where: "head" | "below" }) {
  const on = useApp((s) => s.agenda?.on === true), tab = useApp((s) => s.tab), waits = useApp((s) => s.sessions.filter(needsYou).length), moves = useApp(yourMove);
  if (!on) return null;
  return <div className={`homeview ${where}`} role="tablist" aria-label="What the start page shows">
    <button type="button" role="tab" aria-selected={tab === "tasks"} onClick={() => pick("tasks")}>Tasks{tab === "tasks" || moves === 0 ? null : <small title={moves === 1 ? "1 task is your move" : `${moves} tasks are your move`}>{moves}</small>}</button>
    <button type="button" role="tab" aria-selected={tab === "sessions"} onClick={() => pick("sessions")}>Sessions{tab === "tasks" || waits === 0 ? null : <small className="need" title={waits === 1 ? "1 session needs you" : `${waits} sessions need you`}>{waits}</small>}</button>
  </div>;
}

/* ---------- a session under another row ---------- */
/** In the menu of a session: where it is now, and the way to change that. */
export function TaskChoices({ s }: { s: Session }) {
  const rows = useApp((x) => (x.agenda?.on ? x.agenda.rows : null));
  if (!rows) return null;
  const now = rowOf(rows, s.id);
  return <>{now && <Soft>{`Task: ${nameOfRow(now)}`}</Soft>}
    <Choice sign="tasks" label={now ? "Move to another task" : "Add to a task"} fn={() => taskPanel(s)} />
    {now && <Choice sign="close" label="Remove from this task" note="It goes to the sessions without a task" fn={() => void attachSession(s.id, "")} />}</>;
}
/** Why a row is proposed for this session. The rows of its folder first, then the one of its pull request. */
function reasonOf(row: AgendaRow, s: Session, sessions: Session[]): [number, string] {
  const here = idsOf(row).map((id) => sessions.find((x) => x.id === id)).filter((x) => x !== undefined);
  if (here.some((x) => x.cwd === s.cwd) || (row.folder && row.folder === s.cwd)) return [2, "Same folder"];
  if (row.kind === "pr" && pullsIn(s).some((p) => row.ref === `#${p.number}` && (!p.repo || row.key.includes(`${p.repo}#`)))) return [1, "Its pull request"];
  return [0, ""];
}
export function taskPanel(s: Session) {
  panel(rowOf(get().agenda?.rows ?? [], s.id) ? "Move to another task" : "Add to a task", <TaskPick s={s} />);
}
function TaskPick({ s }: { s: Session }) {
  const [q, setQ] = useState(""), rows = useApp((x) => x.agenda?.rows ?? []), sessions = useApp((x) => x.sessions), now = rowOf(rows, s.id);
  const found = rows.filter((r) => r !== now && `${r.title} ${r.ref}`.toLowerCase().includes(q.trim().toLowerCase())).map((r) => ({ r, why: reasonOf(r, s, sessions) }))
    .sort((a, b) => b.why[0] - a.why[0]).slice(0, 30);
  const put = (key: string) => { closeDialog(); void attachSession(s.id, key); };
  return <>
    <input className="taskfind" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task" aria-label="Find a task" />
    <div className="choices tasklist">
      {found.map(({ r, why }) => <button key={r.key} type="button" onClick={() => put(r.key)}><Icon name={r.kind === "pr" ? "pull" : r.kind === "ticket" ? "ticket" : r.kind === "issue" ? "doing" : "todo"} /><b>{r.title}</b><small>{[r.ref, why[1]].filter(Boolean).join(" · ") || "Your own task"}</small></button>)}
      {!found.length && <p className="soft">{rows.length > 1 || (rows.length === 1 && !now) ? "No task has these words." : "Your list has no other task."}</p>}
      <hr /><Choice sign="plus" label="Make a task from this session" note={s.title} fn={() => void addRow(s.title, s.id)} />
    </div></>;
}

/** The pick of a task in the box for a new session. The new session goes under that row. */
export function TaskSelectOptions({ rows }: { rows: AgendaRow[] }) {
  return <><option value="">No task</option>{rows.map((r) => <option key={r.key} value={r.key}>{nameOfRow(r)}</option>)}</>;
}
export const chooseTask = (key: string) => { const row = get().agenda?.rows.find((r) => r.key === key); if (row) begin(row); else set({ begin: null }); };
