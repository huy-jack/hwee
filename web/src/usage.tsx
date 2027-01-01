import { useEffect, useState } from "react";
import { when } from "../../src/stopsays.ts";
import { call, message } from "./api.ts";
import { ago, joined, plural, short } from "./lib.ts";
import { Chips } from "./settings.tsx";
import { get, place, set, useApp } from "./state.ts";
import type { Limit, Profile, Room, Tokens, TokenUse, Use } from "./types.ts";
import { ErrorLine, Small, Soft } from "./ui.tsx";

const SPANS = [[1, "Today"], [7, "7 days"], [30, "30 days"]] as const;
/** Midnight, so "7 days" is today and the six days before it. */
const firstDay = (days: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1); return d.getTime(); };
const both = (t: Tokens) => t.fresh + t.output;

/** How many tokens each session used. */
export function Usage() {
  const p = useApp((s) => s.setPage!.profile), all = useApp((s) => s.profiles), [days, setDays] = useState<number>(7), [got, setGot] = useState<{ p: Profile; days: number; use: TokenUse } | null>(null), [error, setError] = useState("");
  const codex = all.find((x) => x.id === p)?.agent === "codex";
  useEffect(() => {
    if (codex) return;
    let on = true;
    setError("");
    call<TokenUse>(`/api/usage?profile=${p}&from=${firstDay(days)}`).then((use) => { if (on) setGot({ p, days, use }); }, (e) => { if (on) setError(message(e)); });
    return () => { on = false; };
  }, [p, days, codex]);
  const use = got?.p === p ? got.use : null;
  return <>
    <Plans />
    <h3 className="part">Tokens</h3>
    <Chips label="Profile" of={all.map((x) => [x.id, x.name] as const)} value={p} pick={(v: Profile) => set({ setPage: { ...get().setPage!, profile: v } })} />
    {!codex && <Chips label="Time" of={SPANS} value={days} pick={setDays} />}
    {codex ? <Soft>Codex reports plan limits above. Open a session’s Context panel for token counts.</Soft> : error ? <ErrorLine>{error}</ErrorLine> : !use ? <Soft>Counting tokens… The first time takes about 10 seconds.</Soft> : <div className="tokens" aria-busy={got!.days !== days}><Counted use={use} p={p} /></div>}
  </>;
}
type Rooms = { rooms: { profile: Profile; name: string; room: Room }[] };
/** What each account has left. Claude Code is asked only while you look, and that uses no tokens. */
function Plans() {
  const [got, setGot] = useState<Rooms["rooms"] | null>(null), [error, setError] = useState(""), [asks, setAsks] = useState(true);
  const look = (fresh: boolean) => { setAsks(true); void call<Rooms>(`/api/profiles/room${fresh ? "?fresh=1" : ""}`).then((r) => { setGot(r.rooms); setError(""); }, (e) => setError(message(e))).finally(() => setAsks(false)); };
  useEffect(() => look(false), []);
  return <section className="plans" aria-label="Limits of each profile" aria-busy={asks}>
    <h3 className="part">Limits <Small label={asks ? "Asking…" : "Ask again"} sign="reload" disabled={asks} onClick={() => look(true)} /></h3>
    {error && <ErrorLine>{error}</ErrorLine>}
    {!got ? !error && <Soft>Asking each account. This can take some seconds.</Soft> : <ul>{got.map((r) => <li key={r.profile}><b>{r.name}</b>
      {r.room.known ? r.room.windows.map((w) => <Bar key={w.name} w={w} />) : <small>Not known. An API key has no such limits, and an account that is not logged in does not say them.</small>}
      {r.room.known && r.room.extra && <small>Extra usage is on: this account goes on after a limit, for money.</small>}</li>)}</ul>}
  </section>;
}
function Bar({ w }: { w: Limit }) {
  const n = Math.round(w.used), at = w.resets ? Date.parse(w.resets) : NaN;
  return <div className={n >= 95 ? "bad" : n >= 80 ? "warn" : undefined}><span>{w.name}</span><span className="gauge" aria-hidden="true"><i style={{ width: `${Math.min(100, n)}%` }} /></span><b>{`${n}%`}</b><small>{at > Date.now() ? `resets ${when(at)}` : ""}</small></div>;
}
function Counted({ use: { total, helpers, sessions, more, rest }, p }: { use: TokenUse; p: Profile }) {
  if (!sessions.length) return <Soft>No session used tokens in this time.</Soft>;
  return <>
    <dl>{([["New input", total.fresh], ["Output", total.output], ["From cache", total.cached]] as const).map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{short(n)}</dd></div>)}</dl>
    <p className="soft">{`New input is new text, and old text that was no longer in the cache. From cache is what Claude read again.${both(helpers) ? ` Subagents used ${Math.round((100 * both(helpers)) / both(total))}% of the new input and output.` : ""}`}</p>
    <h3>{`${plural(sessions.length + more, "session")}, most tokens first`}</h3>
    <div className="usehead" aria-hidden="true"><span /><span>New input</span><span>Output</span><span>From cache</span></div>
    <ul>{sessions.map((s) => <Row key={s.id} s={s} p={p} />)}{more > 0 && <li><div><b>{`${more} more`}</b><Numbers t={rest} /></div></li>}</ul>
    <p className="soft">Only Claude Code on this computer, from the conversations that are still saved. Claude does not say how your plan’s limits count these tokens.</p>
  </>;
}
function Row({ s, p }: { s: Use; p: Profile }) {
  const inside = <><b>{s.title || (s.id ? "No title" : "Notes of the claude-mem plugin")}</b><small>{joined(s.cwd && place(s.cwd), ago(s.last))}</small><Numbers t={s} /></>;
  return <li>{s.cwd ? <a href={`#/s/${p}/${s.id}`}>{inside}</a> : <div>{inside}</div>}</li>;
}
/** A wide screen shows three columns. A phone shows the sum at the right and the three below the name. */
const Numbers = ({ t }: { t: Tokens }) => <><i>{short(both(t))}</i><span><em>in </em>{short(t.fresh)}</span><span><em>out </em>{short(t.output)}</span><span><em>cache </em>{short(t.cached)}</span></>;
