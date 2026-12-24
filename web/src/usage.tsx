import { useEffect, useState } from "react";
import { call, message } from "./api.ts";
import { ago, joined, plural, short } from "./lib.ts";
import { Chips } from "./settings.tsx";
import { get, place, set, useApp } from "./state.ts";
import type { Profile, Tokens, TokenUse, Use } from "./types.ts";
import { ErrorLine, Soft } from "./ui.tsx";

const SPANS = [[1, "Today"], [7, "7 days"], [30, "30 days"]] as const;
/** Midnight, so "7 days" is today and the six days before it. */
const firstDay = (days: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1); return d.getTime(); };
const both = (t: Tokens) => t.fresh + t.output;

/** How many tokens each session used. */
export function Usage() {
  const p = useApp((s) => s.setPage!.profile), all = useApp((s) => s.profiles), [days, setDays] = useState<number>(7), [got, setGot] = useState<{ p: Profile; days: number; use: TokenUse } | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let on = true;
    setError("");
    call<TokenUse>(`/api/usage?profile=${p}&from=${firstDay(days)}`).then((use) => { if (on) setGot({ p, days, use }); }, (e) => { if (on) setError(message(e)); });
    return () => { on = false; };
  }, [p, days]);
  const use = got?.p === p ? got.use : null;
  return <>
    <Chips label="Profile" of={all.map((x) => [x.id, x.name] as const)} value={p} pick={(v: Profile) => set({ setPage: { ...get().setPage!, profile: v } })} />
    <Chips label="Time" of={SPANS} value={days} pick={setDays} />
    {error ? <ErrorLine>{error}</ErrorLine> : !use ? <Soft>Counting tokens… The first time takes about 10 seconds.</Soft> : <div className="tokens" aria-busy={got!.days !== days}><Counted use={use} p={p} /></div>}
  </>;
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
