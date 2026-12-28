import { useEffect, useRef, useState } from "react";
import { isReset } from "../../src/stopsays.ts";
import { attempt, call, message, refreshList } from "./api.ts";
import { about, canMove, GO_ON, OnTop, Place } from "./carry.tsx";
import { plural, store } from "./lib.ts";
import { get, nameOf, toast, type State } from "./state.ts";
import type { Moving, Session, Stop, Target, Targets } from "./types.ts";
import { closeDialog, ErrorLine, panel, Soft } from "./ui.tsx";

/* One limit stops every session of an account. This window sends several of them to another profile, one after the other. */

/** All that the same limit stopped, this one too. Those that went on somewhere else already are not in it. */
export const stoppedBy = (x: State, stop: Stop): Session[] => x.sessions.filter((s) => s.stop && s.stop.why === stop.why && s.stop.model === stop.model && !isReset(s.stop) && !s.stop.waits && canMove(s, x) && x.moves[s.id]?.went?.state !== "done");
export const severalPanel = (profile: string, stopped: Session[]) => void panel("Continue several sessions", <Several profile={profile} stopped={stopped.map((s) => ({ id: s.id, title: s.title }))} />);

type Found = { id: string } & (({ error?: undefined } & Targets) | { error: string });
function Several({ profile, stopped }: { profile: string; stopped: { id: string; title: string }[] }) {
  const [group, setGroup] = useState<Moving | null>(null), [all, setAll] = useState<Found[] | null>(null), [problem, setProblem] = useState("");
  const load = () => call<{ sessions: Found[] }>(`/api/moves/look?profile=${profile}&ids=${stopped.slice(0, 20).map((s) => s.id)}`).then((r) => { setAll(r.sessions); setProblem(""); }, (e) => setProblem(message(e)));
  useEffect(() => { void call<{ group: Moving | null }>(`/api/moves?profile=${profile}`).then(({ group }) => { if (group?.on) setGroup(group); else void load(); }, (e) => setProblem(message(e))); }, []);
  useEffect(() => {
    if (!group?.on) return;
    const timer = setTimeout(() => void call<{ group: Moving | null }>(`/api/moves?profile=${profile}`).then((r) => { setGroup(r.group ?? { ...group, on: false }); void refreshList(); }, () => setGroup({ ...group }) /* it asks again */), 1000);
    return () => clearTimeout(timer);
  }, [group]);
  if (group) return <Going g={group} profile={profile} />;
  if (problem) return <><ErrorLine>{problem}</ErrorLine><div className="actions"><button className="btn" type="button" onClick={() => void load()}>Try again</button></div></>;
  return all ? <Choose all={all} names={new Map(stopped.map((s) => [s.id, s.title]))} profile={profile} again={load} started={setGroup} /> : <Soft>Loading…</Soft>;
}
/** The way that is most open: a folder can block one session, and the account still takes the others. */
const bestOf = (of: Target[]) => of.find((t) => !t.block) ?? of.find((t) => t.block !== "folder" && t.block !== "link") ?? of[0];
function Choose({ all, names, profile, again, started }: { all: Found[]; names: Map<string, string>; profile: string; again: () => Promise<void>; started: (g: Moving) => void }) {
  const good = all.filter((s) => s.error === undefined), places = get().profiles.filter((p) => p.id !== profile).flatMap((p) => { const of = good.flatMap((s) => s.targets.filter((t) => t.profile === p.id)); return of.length ? [bestOf(of)] : []; });
  const open = places.filter((t) => !t.block), [to, setTo] = useState(() => (open.length === 1 && !open[0].paid ? open[0].profile : "")), [kind, setKind] = useState<"whole" | "brief">("whole"), [text, setText] = useState(GO_ON), [ticked, setTicked] = useState<string[]>([]), send = useRef<HTMLButtonElement>(null);
  const why = (s: Found): string => { if (s.error !== undefined) return s.error; const t = s.targets.find((x) => x.profile === to); return !t ? "" : t.block === "link" ? `${t.name} saves this project by a link. Continue this one alone, then you can separate the folders.` : t.block ? t.why : !t.model && t.models.length ? `${t.name} cannot use its model now. Continue this one alone, then you can choose another one.` : ""; };
  const chosen = good.filter((s) => ticked.includes(s.id) && !why(s)), sum = (k: "whole" | "brief") => { const n = chosen.map((s) => s.tokens[k]); return n.includes(null) ? null : n.reduce<number>((a, b) => a + b!, 0); };
  const cost = (k: "whole" | "brief") => { const n = sum(k); return !chosen.length ? "Choose the sessions first" : n === null ? "The number of tokens is not known" : `About ${about(n)} tokens together`; };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!to || !chosen.length) return toast("Choose a profile and at least one session.");
    void attempt(send.current, async () => started((await call<{ group: Moving }>("/api/moves", { profile, to, kind, text, mode: store.get("mode", "default"), ids: chosen.map((s) => s.id) })).group));
  };
  return <form className="ask carry" onSubmit={submit}>
    <fieldset><legend>Where</legend>{places.map((t) => <Place key={t.profile} t={t.block === "link" || t.block === "folder" ? { ...t, block: "folder", why: "It cannot take one of these. Open a session and continue it alone to see why." } : t} cwd="" on={to === t.profile} pick={() => setTo(t.profile)} again={again} />)}{!places.length && <Soft>None of these sessions can continue now.</Soft>}</fieldset>
    <fieldset><legend>Which sessions</legend>{all.map((s) => { const no = why(s); return <label key={s.id} className="choice"><input type="checkbox" checked={ticked.includes(s.id) && !no} disabled={Boolean(no)} onChange={(e) => setTicked(e.target.checked ? [...ticked, s.id] : ticked.filter((x) => x !== s.id))} /><span>{names.get(s.id) ?? s.id.slice(0, 8)}<small>{no || (s.error === undefined && s.tokens[kind] !== null ? `About ${about(s.tokens[kind]!)} tokens` : "")}</small></span></label>; })}
      {names.size > all.length && <Soft>{`Only the first ${all.length} of ${names.size} are here. Do the others after these.`}</Soft>}</fieldset>
    <fieldset><legend>What goes along</legend>
      <label className="choice"><input type="radio" name="kind" checked={kind === "whole"} onChange={() => setKind("whole")} /><span>The whole conversations<small>{cost("whole")}</small></span></label>
      <label className="choice"><input type="radio" name="kind" checked={kind === "brief"} onChange={() => setKind("brief")} /><span>A short brief for each<small>{cost("brief")}</small></span></label>
      <OnTop name={to ? nameOf(to) : undefined} /></fieldset>
    <label className="field">First message for each<textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} required aria-label="First message" /></label>
    <dl><dt>Goes to</dt><dd>{`The organization of ${to ? nameOf(to) : "that account"}, with code and command output. This cannot be undone.`}</dd><dt>Order</dt><dd>One after the other. When the account refuses one, the others stay here.</dd></dl>
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button ref={send} className="btn primary" type="submit" disabled={!to || !chosen.length}>{chosen.length ? `Continue ${plural(chosen.length, "session")}` : "Continue"}</button></div>
  </form>;
}
const SAYS = { waits: "Waits for its turn", starts: "Starts now", done: "Continued", failed: "Did not continue", skipped: "Stays here" };
function Going({ g, profile }: { g: Moving; profile: string }) {
  const done = g.rows.filter((r) => r.state === "done").length, name = nameOf(g.to);
  return <div className="going"><p role="status">{g.on ? `${done} of ${g.rows.length} continued in ${name}. You can close this window: it goes on.` : `${done} of ${g.rows.length} continued in ${name}.`}</p>
    <ul>{g.rows.map((r) => <li key={r.id} data-state={r.state}><b>{r.title}</b>{r.to ? <a href={`#/s/${g.to}/${r.to}`} onClick={closeDialog}>{`Open in ${name}`}</a> : <span>{SAYS[r.state]}</span>}{r.why && <small>{r.why}</small>}</li>)}</ul>
    <div className="actions">{g.on && !g.stop && g.rows.some((r) => r.state === "waits") && <button className="btn" type="button" onClick={(e) => void attempt(e.currentTarget, () => call("/api/moves/stop", { profile }))}>Stop after this one</button>}<button className="btn primary" type="button" onClick={closeDialog}>Close</button></div></div>;
}
