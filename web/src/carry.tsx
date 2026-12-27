import { useEffect, useRef, useState } from "react";
import { lost } from "./actions.tsx";
import { attempt, call, message, outgoing } from "./api.ts";
import { setAside } from "./edit.tsx";
import { filesOf } from "./kept.ts";
import { plural, store } from "./lib.ts";
import { giveBack } from "./prompt.tsx";
import { sendOnce, wentOut } from "./send.ts";
import { get, nameOf, toast, type State } from "./state.ts";
import type { Session, Target, Targets } from "./types.ts";
import { closeDialog, Command, ErrorLine, panel, Soft } from "./ui.tsx";

/* The window that lets a session go on in another profile. */

/** What a message says when you only want Claude to go on. */
export const GO_ON = "Go on from where you stopped.";
type Which = Pick<Session, "id" | "profile" | "title" | "status" | "control">;
/** Only between profiles of Claude Code. One that is open in another program has to be taken over first. */
export const canMove = (s: Which, x: State = get()): boolean => x.carries && x.profiles.some((p) => p.id !== s.profile && !p.agent) && !x.profiles.find((p) => p.id === s.profile)?.agent && (s.control === "full" || s.control === "resume") && x.moves[s.id]?.went?.state !== "starting" && x.moves[s.id]?.came?.state !== "starting";

/** What you wrote for a move that did not work goes into the message box again, with its photos. */
export async function takeBack(id: string): Promise<void> {
  const path = `/api/sessions/${id}/dropmove`, back = await call<{ id: string; text: string; photos: { data: string; thumb: string }[] }>(path, {}), { view } = get();
  if (!has.has(back.id) && (back.text !== GO_ON || back.photos.length)) { if (view?.id === id) giveBack(view, [back]); else setAside(id, [back]); }
  has.add(back.id);
  await call(path, { id: back.id }); // only now it goes away there: the answer before this one could get lost on the way
}
/** What is in the box already, when that last call did not work and you press again. */
const has = new Set<string>();
export async function carryPanel(s: Which): Promise<void> {
  if (get().moves[s.id]?.went?.state === "failed") await takeBack(s.id); // else a second try would lose it
  panel("Continue in another profile", <Carry s={s} />);
}
/** About 150,000: nobody needs the last digits. */
export const about = (n: number) => (n < 1000 ? n : Math.round(n / (n < 10_000 ? 100 : 1000)) * (n < 10_000 ? 100 : 1000)).toLocaleString("en");
export const usageOf = (t: Pick<Target, "known" | "windows">) => (t.known ? t.windows.map((w) => `${w.name} ${Math.round(w.used)}%`).join(", ") : "Usage not known");
/** The numbers are those of the conversation alone. In a short one this part can be as large. */
export const OnTop = ({ name }: { name?: string }) => <Soft>{`The instructions, skills and plugins of ${name ?? "that profile"} come on top of these numbers.`}</Soft>;
/** The model that starts there can be one with less room than the one before. */
const LONG = 180_000;

function Carry({ s }: { s: Which }) {
  const view = get().view?.id === s.id ? get().view : null, draft = `draft:${s.id}`, files = [...filesOf(draft)];
  const [all, setAll] = useState<Targets | null>(null), [problem, setProblem] = useState(""), [to, setTo] = useState(""), [kind, setKind] = useState<"whole" | "brief">("whole"), [text, setText] = useState(() => store.get(draft, "") || (files.length ? "" : GO_ON)), [brief, setBrief] = useState<string | null>(null), [model, setModel] = useState("");
  const send = useRef<HTMLButtonElement>(null), was = view && view.model !== "default" ? view.model : "";
  const load = () => call<Targets>(`/api/sessions/${s.id}/targets?profile=${s.profile}&model=${encodeURIComponent(was)}`).then((r) => {
    const open = r.targets.filter((t) => !t.block);
    setAll(r); setProblem("");
    if (open.length === 1 && !open[0].paid) setTo(open[0].profile);
  }, (e) => setProblem(message(e)));
  useEffect(() => void load(), []);
  const needsBrief = kind === "brief" && brief === null;
  useEffect(() => { if (needsBrief) call<{ text: string }>(`/api/sessions/${s.id}/brief?profile=${s.profile}`).then((r) => setBrief(r.text), (e) => { setKind("whole"); toast(message(e)); }); }, [needsBrief]);
  if (!all) return problem ? <><ErrorLine>{problem}</ErrorLine><div className="actions"><button className="btn" type="button" onClick={() => void load()}>Try again</button></div></> : <Soft>Loading…</Soft>;

  const target = all.targets.find((t) => t.profile === to && !t.block), unread = view?.log.blocks.filter((b) => b.kind === "user" && b.queued).length ?? all.open?.unread ?? 0, { whole } = all.tokens;
  const chooses = Boolean(target && !target.model && target.models.length), stops = { status: s.status, work: view?.work.map((w) => w.title) ?? all.open?.work ?? [] };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return toast("Choose a profile first.");
    void attempt(send.current, async () => {
      const wrote = store.get(draft, ""), what = outgoing(text, files), choice = { to, kind, ...(kind === "brief" ? { brief } : {}), ...what };
      const next = await sendOnce<Session>(`move:${s.id}`, `/api/sessions/${s.id}/move`, { profile: s.profile, mode: view?.mode ?? store.get("mode", "default"), ...((model || target.model) && { model: model || target.model }), ...(view?.effort && { effort: view.effort }), ...choice }, choice);
      wentOut(draft, wrote, files); closeDialog();
      location.hash = `#/s/${next.profile}/${next.id}`;
    });
  };
  return <form className="ask carry" onSubmit={submit}>
    <Soft>{all.title}</Soft>
    <fieldset><legend>Where</legend>{all.targets.map((t) => <Place key={t.profile} t={t} cwd={all.cwd} on={to === t.profile} pick={() => { setTo(t.profile); setModel(""); }} again={load} />)}</fieldset>
    {!all.targets.some((t) => !t.block) ? <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Close</button></div> : <>
    {chooses && <label className="field">{`Model in ${target!.name}`}<small>This account cannot use the model of this session now.</small><select value={model} onChange={(e) => setModel(e.target.value)} required aria-label="Model"><option value="">Choose a model</option>{target!.models.map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}</select></label>}
    <fieldset><legend>What goes along</legend>
      <label className="choice"><input type="radio" name="kind" checked={kind === "whole"} onChange={() => setKind("whole")} /><span>The whole conversation<small>{whole === null ? "The other account reads all of it again" : `The other account reads about ${about(whole)} tokens again`}</small></span></label>
      <label className="choice"><input type="radio" name="kind" checked={kind === "brief"} onChange={() => setKind("brief")} /><span>A short brief<small>{`A new conversation that starts with about ${about(all.tokens.brief)} tokens. Claude can search in the old one`}</small></span></label>
      <OnTop name={target?.name} />
      {kind === "whole" && chooses && whole !== null && whole > LONG && <p className="warn">This conversation is long. Another model can refuse it. Then this session opens again.</p>}
      {kind === "brief" && (brief === null ? <Soft>Loading the brief…</Soft> : <details><summary>Show the brief</summary><textarea rows={12} value={brief} onChange={(e) => setBrief(e.target.value)} required aria-label="Brief" /></details>)}
    </fieldset>
    <label className="field">First message<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} required={!files.length} aria-label="First message" /></label>
    {files.length > 0 && <Soft>{`${plural(files.length, "file")} from the message box ${files.length > 1 ? "go" : "goes"} along.`}</Soft>}
    {unread > 0 && <Soft>{`${plural(unread, "message")} that Claude has not read yet ${unread > 1 ? "go" : "goes"} along before it.`}</Soft>}
    <dl><dt>Goes to</dt><dd>{`The organization of ${target?.name ?? "that account"}, with code and command output. This cannot be undone.`}</dd>
      <dt>Changes</dt><dd>{`Skills, plugins and connections of ${target?.name ?? "that profile"} apply.${kind === "whole" ? ` The instructions of ${nameOf(s.profile)} stay in the conversation.` : ""}`}</dd>
      {(stops.work.length > 0 || s.status === "busy" || s.status === "needs-you") && <><dt>Stops</dt><dd>{lost(stops)}</dd></>}</dl>
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button ref={send} className="btn primary" type="submit" disabled={!target || needsBrief}>{target ? `Continue in ${target.name}` : "Continue"}</button></div></>}
  </form>;
}

export function Place({ t, cwd, on, pick, again }: { t: Target; cwd: string; on: boolean; pick: () => void; again: () => Promise<void> }) {
  const [asks, setAsks] = useState(false), [back, setBack] = useState(""), press = useRef<HTMLButtonElement>(null);
  const split = () => attempt(press.current, async () => { const r = await call<{ back: string }>("/api/profiles/separate", { profile: t.profile, cwd }); setAsks(false); setBack(r.back); await again(); });
  return <div className="target" data-block={t.block || undefined}>
    <label className="choice"><input type="radio" name="to" checked={on} disabled={Boolean(t.block)} onChange={pick} /><span>{t.name}<small>{t.block ? t.why : usageOf(t)}</small>{!t.block && t.warn && <small className="warn">{t.warn}</small>}</span></label>
    {t.block === "off" && <a className="soft" href="#/settings/profiles" onClick={closeDialog}>Turn it on in Settings, Profiles</a>}
    {t.block === "link" && !asks && <button className="btn" type="button" onClick={() => setAsks(true)}>Separate the folders…</button>}
    {asks && <div className="how"><p>{`${t.name} gets its own folder for the sessions of this project. Only the memory of the project stays shared. In the other profile nothing changes, and sessions that ${t.name} saved there stay there.`}</p><code>{t.link}</code><div className="chips"><button className="btn" type="button" onClick={() => setAsks(false)}>Keep the link</button><button ref={press} className="btn primary" type="button" onClick={split}>Separate</button></div></div>}
    {back && <div className="how"><p>The folders are separate now. To go back, close its sessions there and run this in a terminal:</p><Command text={back} /></div>}
  </div>;
}
