import { useEffect, useRef, useState, type ReactNode } from "react";
import { attempt, call, message, refreshList, saveSetting } from "./api.ts";
import { Icon } from "./icons.tsx";
import { joined, plural } from "./lib.ts";
import { Markdown } from "./markdown.tsx";
import { Chips } from "./settings.tsx";
import { get, useApp } from "./state.ts";
import type { Update } from "./types.ts";
import { Command, confirmDialog, ErrorLine, Soft } from "./ui.tsx";

/* New versions of Hwee: one line under the header when there is something to know, and a part of the settings page. */
const HERE = "#/settings/updates", day = (t: string | number) => new Date(t).toLocaleDateString([], { dateStyle: "medium" }), moment = (t: number) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
/** The version of the server when this page came from it. After an update the server is another one, and this page is still the old one. */
let mine = "";
const isOld = (id: string) => { mine ||= id; return id !== "" && id !== mine; };
const Reload = () => <button className="btn primary" type="button" onClick={() => location.reload()}>Reload the page</button>;

export function UpdateRow() {
  const u = useApp((s) => s.update);
  if (!u) return null;
  // It does not reload by itself: you can be in the middle of a message.
  if (isOld(u.id)) return <button id="news" type="button" title="This page is still from the old version" onClick={() => location.reload()}><Icon name="reload" /><b>{`Hwee ${u.id} is live.`}</b><span>Reload</span></button>;
  if (u.busy) return <a id="news" href={HERE}><Icon name="install" /><b>Hwee updates itself…</b></a>;
  if (!u.next) return null;
  return u.failed ? <a id="news" className="warn" href={HERE}><Icon name="alert" /><b>{`The update to ${u.next} did not work.`}</b><span>Look</span></a> : <a id="news" href={HERE}><Icon name="install" /><b>{`Hwee ${u.next} is out.`}</b><span>Look</span></a>;
}

const STEPS = [["download", "Load the new version and check its signature"], ["install", "Install the packages it needs"], ["switch", "Start it, and see if it answers"], ["command", "Renew the command hwee"]] as const;
function Progress({ job }: { job: NonNullable<Update["job"]> }) {
  const at = STEPS.findIndex(([k]) => k === job.step);
  return <section className="set newer" role="status"><h4>{`Hwee ${job.version} comes now`}</h4>
    <ol className="steps">{STEPS.map(([k, text], i) => <li key={k} className={i < at ? "done" : i === at ? "now" : undefined}><Icon name={i < at ? "yes" : i === at ? "doing" : "todo"} />{text}</li>)}</ol>
    <small>The page has no connection for some seconds. You can close it, the update goes on.</small></section>;
}
/** What is left to do by hand. A command in it can be copied. */
function Rest({ text }: { text: string }) { const [says, command] = text.split(/(?=npm install)/); return <><small>{says}</small>{command && <Command text={command} />}</>; }
/** What the update does to your open sessions. */
function effect(n: NonNullable<Update["next"]>): string {
  if (n.terminals) { const closed = `${plural(n.terminals, "open terminal")} ${n.terminals === 1 ? "closes" : "close"}, with what runs in ${n.terminals === 1 ? "it" : "them"}.`; return n.open === 0 ? closed : `${effect({ ...n, terminals: 0 })} ${closed}`; }
  if (n.open === 0) return "No session is open now.";
  if (!n.stops) return `Your ${n.open === 1 ? "open session goes" : `${n.open} open sessions go`} on.`;
  const what = n.open === null ? "Open sessions restart." : `${plural(n.open, "open session")} ${n.open === 1 ? "restarts" : "restart"}.`;
  return `${what} ${get().settings.reopen ? "One that works waits for your Continue." : "They stay closed until your next message, because opening them again is off in Sessions."}`;
}
function Newer({ u, start, skip }: { u: Update; start: (button: HTMLButtonElement) => void; skip: (version: string, button: HTMLButtonElement) => void }) {
  const n = u.next!, byHand = u.way === "hand" || n.node !== null, command = `npm install -g ${n.url}`;
  return <section className="set newer"><h4>{`Hwee ${n.version}`}<small>{joined(`From ${day(n.date)}`, u.skipped && "you skipped it")}</small></h4>
    {n.notes && <Markdown text={n.notes} base={null} />}
    {n.node !== null ? <p>{`It needs Node.js ${n.node} or newer. Install that first, then run this command and start Hwee again:`}</p> : byHand ? <p>Hwee was started in a way that it cannot restart itself. Run this command, then start Hwee again:</p> : <p className="effect">{effect(n)}</p>}
    {byHand && <Command text={command} />}
    <div className="actions">{u.skipped ? <button className="btn" type="button" onClick={(e) => skip("", e.currentTarget)}>Do not skip it</button> : <button className="btn" type="button" onClick={(e) => skip(n.version, e.currentTarget)}>Skip this version</button>}
      {!byHand && <button className="btn primary" type="button" onClick={(e) => start(e.currentTarget)}>{u.job?.step === "failed" && u.job.version === n.version ? "Try again" : "Update now"}</button>}</div></section>;
}

const MODES = { off: "Hwee does not look for new versions.", tell: "Once a day Hwee asks GitHub for the newest version, and a line above the list tells you. Nothing about you goes with it.", auto: "Once a day Hwee asks GitHub for the newest version. It updates by itself when the version is 3 days old, no session works, and no open session has to restart. Else it tells you." };
export function Updates() {
  const mode = useApp((s) => s.settings.updates), now = useApp((s) => s.update), [u, setU] = useState<Update | null>(null), [error, setError] = useState(""), [started, setStarted] = useState(0), look = useRef<HTMLButtonElement>(null);
  const job = u?.job, runs = job !== null && job !== undefined && job.step !== "done" && job.step !== "failed", on = useRef(true);
  const load = async () => { try { const got = await call<Update>("/api/update"); if (on.current) { setU(got); setError(""); } } catch (e) { if (on.current) setError(message(e)); } };
  useEffect(() => { on.current = true; void call<{ started: number }>("/api/version").then((v) => { if (on.current) setStarted(v.started); }, () => {}); return () => { on.current = false; }; }, [now?.id]);
  useEffect(() => { void load(); }, [now?.id, now?.next, now?.busy, now?.failed]);
  useEffect(() => { if (!runs) return; const t = setInterval(() => void load(), 1500); return () => { clearInterval(t); void refreshList(); }; }, [runs]);
  const ask = (path: string, body: object, button: HTMLButtonElement | null) => attempt(button, async () => { try { const got = await call<Update>(`/api/update/${path}`, body); if (on.current) setU(got); } catch (e) { void load(); throw e; } await refreshList(); });
  const start = (button: HTMLButtonElement) => {
    const n = u!.next!, go = () => void ask("start", { version: n.version, sessions: n.stops }, button);
    if (n.stops && (n.open !== 0 || n.terminals)) confirmDialog(`Update to ${n.version}?`, effect(n), "Update now", go); else go();
  };
  if (!u) return error ? <ErrorLine>{error}</ErrorLine> : <Soft>Loading…</Soft>;
  const is = <Soft>{joined(u.version ? `Version ${u.version}` : "The project folder", started > 0 && `running since ${moment(started)}`)}</Soft>;
  if (u.way === "source") return <>{is}<Soft>This Hwee runs from its project folder, so new versions come with Git and not from here.</Soft></>;
  let state: ReactNode;
  if (runs) state = <Progress job={job!} />;
  else if (isOld(u.version)) state = <section className="set newer"><h4>{`Hwee ${u.version} is live`}</h4><p>This page is still from the old version.</p><div className="actions"><Reload /></div></section>;
  else state = <>
    {job?.step === "failed" && (!u.next || u.next.version === job.version) && <div className="set"><ErrorLine>{`The update to ${job.version} did not work. ${job.text}`}</ErrorLine><small>{`You are still on ${u.version}.`}</small></div>}
    {job?.step === "done" && job.version === u.version && <div className="set"><Soft>{`Updated from ${job.from} on ${moment(job.at)}.`}</Soft>{job.text && <Rest text={job.text} />}</div>}
    {u.next ? <Newer u={u} start={start} skip={(version, button) => void ask("skip", { version }, button)} /> : u.checked > 0 && !u.problem && <p className="state"><Icon name="check" />You have the newest version.</p>}
  </>;
  return <>{is}{state}
    {!runs && <div className="set">{u.problem && <ErrorLine>{`The last look for a new version did not work. ${u.problem}`}</ErrorLine>}
      <div className="look"><button ref={look} className="btn" type="button" onClick={() => void ask("check", {}, look.current)}>Look for a new version</button><small>{u.checked ? `Looked on ${moment(u.checked)}` : "Not looked yet"}</small></div></div>}
    <Chips label="New versions" of={u.way === "hand" ? [["off", "Off"], ["tell", "Tell me"]] : [["off", "Off"], ["tell", "Tell me"], ["auto", "Automatic"]]} value={u.way === "hand" && mode === "auto" ? "tell" : mode} pick={(v) => void saveSetting("updates", v)} note={u.way === "hand" && mode === "auto" ? MODES.tell : MODES[mode]} />
  </>;
}
