import { useEffect, useRef, useState } from "react";
import { attempt, call, message } from "./api.ts";
import { boxes, write } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { joined, plural, store } from "./lib.ts";
import { Markdown } from "./markdown.tsx";
import { before, Comment, Outside, toLinks } from "./prs.tsx";
import { Card, offerSide, Row } from "./side.tsx";
import { get, isCurrent, setView, toast, useApp, useView, type View } from "./state.ts";
import { ticketText } from "./text.ts";
import type { Group, Link, Named, Ticket, TicketLook, Why } from "./types.ts";
import { Choice, closeDialog, Command, confirmDialog, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* The ticket that the session works on: a part of the right sidebar, and the whole of it when you open that. */
const address = (v: View, what: string) => `/api/sessions/${v.id}/${what}?profile=${v.session!.profile}`;
/** When a session opens, the number and what the server still has come first, so the sidebar does not wait for Linear or Jira. */
export async function loadTicket(fresh = false) {
  const v = get().view!, put = (ticket: TicketLook | null) => { if (isCurrent(v)) { setView({ ticket: ticket ?? get().view!.ticket ?? null }); offerSide(v); } };
  if (v.ticket === undefined) put(await call<TicketLook>(`${address(v, "ticket")}&peek=1`).catch(() => null));
  const now = isCurrent(v) && get().view!.ticket;
  if (now && !now.main && !now.wait && !fresh && v.ticket === undefined) return; // the first answer was the whole one
  // Hwee itself can fail here too: then what is known stays, and it says so.
  if (isCurrent(v)) put(await call<TicketLook>(`${address(v, "ticket")}${fresh ? "&fresh=1" : ""}`).catch((e) => { const old = isCurrent(v) && get().view!.ticket; return old && old.main ? { ...old, problem: message(e), trouble: "down" as const } : null; }));
}
/** When Claude is connected you can always choose one. Else only when the session names one. */
export const hasTicket = (t: TicketLook | null | undefined): t is TicketLook => Boolean(t && (t.main || t.others || (t.set && !t.wait)));

const LOOK: Record<Group, [kind: string, sign: string]> = { todo: ["off", "todo"], doing: ["wait", "doing"], done: ["good", "yes"], dropped: ["skip", "skip"] };
const StatusMark = ({ of }: { of: Group }) => <i className={`mark ${LOOK[of][0]}`}><Icon name={LOOK[of][1]} /></i>;

/* ---------- in the sidebar ---------- */
export function TicketCard({ t }: { t: TicketLook }) {
  const { main, ticket, others } = t;
  return <Card name="Ticket">
    {main && <Row go="ticket" sign={ticket ? <StatusMark of={ticket.status.group} /> : "ticket"} label={joined(ticket?.id ?? main.id, ticket?.title)} end={ticket?.status.name || (t.problem && "Not loaded")} fn={ticketPanel} />}
    {!main && <Row go="tickets" sign="ticket" label="Choose a ticket" end={others > 0 && `${others} named here`} fn={choosePanel} />}
    {main && others > 0 && <button className="siderow more" type="button" data-go="tickets" onClick={choosePanel}>{`${others} more named here`}</button>}
  </Card>;
}

/* ---------- the whole ticket ---------- */
const FOUND: Record<Why, string> = { you: "You chose this ticket", branch: "Found in the branch name", message: "Found in your first message", only: "The only ticket named here" };
export const openTicket = () => (get().view!.ticket?.main ? ticketPanel : choosePanel)();
const ticketPanel = () => void panel("Ticket", <Whole />, { kind: "ticket", doc: true });
function Whole() {
  const look = useView((v) => v.ticket), control = useView((v) => v.session?.control), writes = control === "full" || control === "resume" /* else another program has it, and there is no message box */, [asks, setAsks] = useState(false), alive = useRef(true), top = useRef<HTMLDivElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (!look?.main) return <Soft>This session has no ticket.</Soft>;
  const { main, ticket: t, problem } = look, url = t?.url || main.url, name = main.service, can = look.trouble !== "login" && look.trouble !== "gone", reload = async () => { setAsks(true); await loadTicket(true); if (!alive.current) return; setAsks(false); top.current?.parentElement?.scrollTo(0, 0); /* why it failed shows there */ };
  return <>
    <div className="dochead" ref={top}><small>{FOUND[main.why]}</small><span><Small label="Switch" sign="ticket" onClick={choosePanel} />{look.set && (asks ? <button className="copy" type="button" disabled>Loading…</button> : <Small label="Reload" sign="reload" onClick={reload} />)}{url && <Outside className="copy" href={url}><Icon name="out" />{`Open in ${name}`}</Outside>}</span></div>
    {problem && <ErrorLine>{t ? `${problem} This is from ${before(look.at)}.` : problem}</ErrorLine>}
    <h2 className="prtitle">{t ? <>{t.title} <span>{t.id}</span></> : main.id}</h2>
    {look.trouble === "login" && <div className="actions tokeys"><button className="btn" type="button" onClick={toLinks}>{`Connect ${name} again`}</button></div>}
    {!look.set ? <><Soft>{look.off ? `You disconnected ${name} in this profile. When you connect it again, the title, status, description and comments show here.` : `When Claude is connected to ${name}, its title, status, description and comments show here.`}</Soft><div className="actions tokeys"><button className="btn primary" type="button" onClick={toLinks}>{`Connect ${name}`}</button></div></>
      : !t ? !problem && <Soft>{`Asking ${name}…`}</Soft> : <>
        <p className="prline">{can ? <button className="tstate" type="button" aria-label={`Status: ${t.status.name}. Change it`} onClick={statusPanel}><StatusMark of={t.status.group} /><b>{t.status.name}</b><Icon name="down" /></button> : <span className="tstate"><StatusMark of={t.status.group} /><b>{t.status.name}</b></span>}<span>{joined(t.priority && `${t.priority} priority`, t.person || "Assigned to nobody", `changed ${before(t.changed)}`)}</span></p>
        {writes && <div className="actions tokeys"><button className="btn" type="button" onClick={() => give(t)}>Give to Claude</button></div>}
        {t.pulls.length > 0 && <ul className="prbox">{t.pulls.map((p) => <li key={p.url}><Icon name="pull" /><div><Outside href={p.url}><b>{p.title}</b></Outside></div></li>)}</ul>}
        {t.text.trim() ? <Markdown text={t.text} base={null} /> : <Soft>No description.</Soft>}
        <h4 className="tickettalk">{t.older ? `The latest ${t.talk.length} comments` : t.talk.length ? plural(t.talk.length, "comment") : "No comments"}</h4>
        {t.older && <Soft>{`The older ones are in ${name}.`}</Soft>}
        {t.talk.map((c, i) => <Comment key={c.id || i} who={c.who} at={c.at} said="commented" text={c.text} />)}
        {can && <Say key={main.id} id={main.id} t={t} />}
      </>}
  </>;
}

/** It only fills the message box: you read it, and you send it. */
function give(t: Ticket) {
  const box = boxes.session;
  if (!box) return toast("Close the question first, then try again.");
  const had = box.text.value.trimEnd().length;
  closeDialog(); write(box, ticketText(box.text.value, t));
  box.text.setSelectionRange(had && had + 2, had && had + 2); if (!had) box.text.scrollTop = 0; // to read it from its start
  toast("The ticket is in the message box. Read it before you send it.");
}

/* ---------- changes: everybody who can see the ticket sees them ---------- */
/** Sends one change. Gives false when it did not work. When the login is over, a notice is not enough. */
async function change(v: View, what: "ticketstatus" | "ticketcomment", body: object): Promise<boolean> {
  try {
    const ticket = await call<TicketLook>(`/api/sessions/${v.id}/${what}`, { profile: v.session!.profile, ...body });
    if (isCurrent(v)) setView({ ticket });
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 403) confirmDialog("Claude is not connected any more", `${message(e)} The settings say how. Your change is not saved.`, "Open the settings", toLinks);
    else toast(message(e));
    return false;
  }
}
const statusPanel = () => void panel("Change the status", <Statuses />);
function Statuses() {
  const [v] = useState(() => get().view!), look = useView((v) => v.ticket), t = look?.ticket;
  if (!t) return <Soft>This session has no ticket.</Soft>;
  // The new one shows at once. When it is not saved, the old one comes back.
  const pick = async (id: string) => {
    if (get().review?.kind === "ticket") closeDialog(); else ticketPanel();
    if (id === t.statusId) return;
    const { name, group } = t.statuses.find((s) => s.id === id)!, next = { ...look!, ticket: { ...t, statusId: id, status: { name, group } } };
    setView({ ticket: next });
    if (await change(v, "ticketstatus", { ticket: look!.main!.id, status: id })) toast(`${t.id} is ${name} now.`); else if (isCurrent(v) && get().view!.ticket === next) setView({ ticket: look });
  };
  return <><Soft>{`Everybody who can see ${t.id} in ${t.service} sees this.`}</Soft><div className="choices tickets">{t.statuses.map((s) => <button key={s.id} type="button" aria-current={s.id === t.statusId || undefined} onClick={() => void pick(s.id)}><StatusMark of={s.group} /><b>{s.name}</b>{s.id === t.statusId && <small>now</small>}</button>)}</div></>;
}
type Draft = { text: string; /** When you tried to send exactly this text the first time. */ tried?: number };
/** Two profiles can have two tickets with the same number. */
const nameOf = (v: View, id: string, t: Ticket) => `${v.session!.profile}:${t.service}:${id}`;
const draftOf = (name: string): Draft => { try { return JSON.parse(store.get(`draft:ticket:${name}`, "") || '{"text":""}'); } catch { return { text: "" }; } };
const keep = (name: string, d: Draft) => store.set(`draft:ticket:${name}`, d.text ? JSON.stringify(d) : "");
/** The comments on their way. You can close the ticket and open it again before the answer is there. */
const sending = new Map<string, Promise<boolean>>();
/** What you write stays on this device until the ticket has it. */
function Say({ id, t }: { id: string; t: Ticket }) {
  const [v] = useState(() => get().view!), name = nameOf(v, id, t), [text, setText] = useState(() => draftOf(name).text), [sends, setSends] = useState(() => sending.has(name));
  const wait = () => void sending.get(name)?.then(() => { setText(draftOf(name).text); setSends(false); });
  useEffect(wait, []);
  const send = () => {
    if (!text.trim() || sending.has(name)) return;
    const was = draftOf(name), tried = (was.text === text && was.tried) || 0; // then Hwee looks first if it is there already
    keep(name, { text, tried: tried || Date.now() }); setSends(true);
    sending.set(name, change(v, "ticketcomment", { ticket: id, text, tried }).then((ok) => { sending.delete(name); if (ok) keep(name, { text: "" }); return ok; }));
    wait();
  };
  return <form className="ticketsay" onSubmit={(e) => { e.preventDefault(); send(); }}>
    <textarea value={text} rows={3} maxLength={20_000} readOnly={sends} placeholder="Write a comment" aria-label={`Comment on ${t.id}`} onChange={(e) => { setText(e.target.value); keep(name, { text: e.target.value }); }} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
    <small>{t.desk ? "It is an internal note: your team sees it, with your name. The customer does not." : `Everybody who can see ${t.id} in ${t.service} sees it, with your name.`}</small>
    <div className="actions"><button className="btn primary" type="submit" disabled={sends || !text.trim()}>{sends ? "Sending…" : `Send to ${t.service}`}</button></div>
  </form>;
}

/* ---------- another ticket ---------- */
const choosePanel = () => void panel("Choose a ticket", <Choose />, { kind: "ticket" });
function Choose() {
  const [v] = useState(() => get().view!), look = useView((v) => v.ticket), [found, setFound] = useState<{ list: Named[]; more: number; problem: string } | null>(null), [error, setError] = useState(""), [text, setText] = useState(""), send = useRef<HTMLButtonElement>(null);
  useEffect(() => { call(address(v, "tickets")).then(setFound, (e) => setError(message(e))); }, []);
  const pick = (ticket: string | null, button: { disabled: boolean } | null) => attempt(button, async () => {
    const next = await call<TicketLook>(`/api/sessions/${v.id}/ticket`, { profile: v.session!.profile, ticket });
    if (!isCurrent(v)) return;
    setView({ ticket: next });
    if (next.main) ticketPanel(); else toast(ticket === null ? "Hwee found no ticket by itself." : "This session has no ticket now.");
  });
  // A row closes a window before it does its work, so on a phone the ticket opens after the answer.
  return <>
    {error ? <ErrorLine>{error}</ErrorLine> : !found ? <Soft>Loading…</Soft> : <>
      {found.problem && <ErrorLine>{`${found.problem} So the titles are missing.`}</ErrorLine>}
      {found.list.length > 0 ? <><Soft>The tickets that this session names, the most named first.</Soft><div className="choices tickets">{found.list.map((n) => <button key={n.id} type="button" aria-current={n.id === look?.main?.id || undefined} onClick={(e) => void pick(n.id, e.currentTarget)}>{n.status ? <StatusMark of={n.status.group} /> : <Icon name="ticket" />}<b>{joined(n.id, n.title)}</b><small>{joined(n.id === look?.main?.id && "shown now", n.status?.name, `named ${n.count === 1 ? "once" : `${n.count} times`}`)}</small></button>)}</div></> : <Soft>This session names no ticket.</Soft>}
      {found.more > 0 && <Soft>{`${found.more} more are not in this list. Write the number of one below.`}</Soft>}
    </>}
    <form className="set" onSubmit={(e) => { e.preventDefault(); void pick(text.trim(), send.current); }}><label>Another ticket<input value={text} onChange={(e) => setText(e.target.value)} required maxLength={500} placeholder="ENG-123, or its link" autoCapitalize="off" autoComplete="off" spellCheck={false} /></label><div className="actions"><button ref={send} className="btn" type="submit">Show this ticket</button></div></form>
    <div className="choices others">{(look?.main?.why === "you" || look?.none) && <Choice sign="search" label="Find it by itself again" note="From the branch name or your first message." fn={() => void pick(null, null)} />}{!look?.none && <Choice sign="skip" label="No ticket for this session" fn={() => void pick("", null)} />}</div>
  </>;
}

/* ---------- Settings, Connections ---------- */
export function Links() {
  const all = useApp((s) => s.profiles);
  return <><small>Hwee shows the ticket and the pull requests of a session in its details. For Linear, Jira and Bitbucket it uses the connections that Claude has already, so there is no key to make here. Jira and Bitbucket share one connection. GitHub needs none of them.</small>
    {all.map((p) => <Place key={p.id} id={p.id} name={p.name} />)}
    <small>Hwee changes a ticket only when you press a button. It can read a ticket, change its status and add a comment, with your name. In Bitbucket it only reads. Everything else that these connections can do stays off.</small>
    <small>When you disconnect one, only Hwee stops using it. Claude keeps its connection.</small></>;
}
const SAYS: Record<Link["state"], [kind: string, sign: string, text: string]> = { on: ["good", "yes", "Connected"], login: ["wait", "alert", "Log in again"], none: ["off", "todo", "Not connected"], odd: ["wait", "alert", "This version of Hwee does not know its tools"], down: ["wait", "alert", "Does not answer now"], off: ["off", "skip", "Disconnected"] };
function Place({ id, name }: { id: string; name: string }) {
  const [links, setLinks] = useState<Link[] | null>(null), [error, setError] = useState(""), [looks, setLooks] = useState(true), [turns, setTurns] = useState<Link["service"] | null>(null), alive = useRef(true);
  const read = (fresh: boolean) => call<{ links: Link[] | null }>(`/api/tickets/links?profile=${id}${fresh ? "&fresh=1" : ""}`).then((r) => { if (alive.current && r.links) setLinks(r.links); });
  const look = async () => { setLooks(true); setError(""); await read(true).catch((e) => { if (alive.current) setError(message(e)); }); if (alive.current) setLooks(false); };
  // Only Hwee leaves it alone, and you can connect it again, so nothing asks first.
  const turn = async (service: Link["service"], on: boolean) => {
    setTurns(service); setError("");
    try { const r = await call<{ links: Link[] | null }>("/api/tickets/connect", { profile: id, service, on }); if (alive.current && r.links) setLinks(r.links); } catch (e) { if (alive.current) setError(message(e)); }
    if (alive.current) setTurns(null);
  };
  // What was true the last time comes first. A new look starts Claude Code, and that takes some seconds.
  useEffect(() => { alive.current = true; void read(false).catch(() => {}).then(() => { if (alive.current) void look(); }); return () => { alive.current = false; }; }, [id]);
  return <section className="set ticketlinks"><h3>{name}</h3>
    {error && <ErrorLine>{error}</ErrorLine>}
    {links?.map((l) => { const only = l.service === "Bitbucket" && l.state === "on" && !l.where.length, [kind, sign, text] = only ? ["off", "todo", "Claude may not read it"] : SAYS[l.state]; return <div key={l.service}>
      <p><i className={`mark ${kind}`}><Icon name={sign} /></i><b>{l.service}</b><span>{l.state === "on" && l.where.length ? `Connected to ${l.where.join(", ")}` : text}</span>{l.state !== "none" && <button className="copy" type="button" disabled={turns !== null} aria-label={`${l.state === "off" ? "Connect" : "Disconnect"} ${l.service} in ${name}`} onClick={() => void turn(l.service, l.state === "off")}>{l.state === "off" ? turns === l.service ? "Connecting…" : "Connect" : "Disconnect"}</button>}</p>
      {(l.state === "none" || l.state === "login") && <details open={l.state === "login" || undefined}><summary>{l.state === "none" ? `How to connect ${l.service}` : "How to log in"}</summary><small>{l.state === "none" ? "Run this in a terminal on the computer. Then start claude there, write /mcp and log in." : "Run this in a terminal on the computer, write /mcp and log in."}</small><Command text={l.how} /><small>A connection of your Claude account counts too. You find it in claude.ai, in the settings, at Connectors.</small></details>}
      {only && <details><summary>How to allow it</summary><small>Claude is connected to Atlassian, but it sees no workspace of Bitbucket. Run this in a terminal on the computer, write /mcp, log in to Atlassian again and allow Bitbucket.</small><Command text={l.how} /></details>}
    </div>; })}
    <div className="actions"><small role="status">{looks && "Looking at the connections of Claude…"}</small>{!links?.every((l) => l.state === "off") && <button className="btn" type="button" disabled={looks} aria-label={`Look again at the connections of ${name}`} onClick={() => void look()}>Look again</button>}</div>
  </section>;
}
