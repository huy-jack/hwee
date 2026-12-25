import { useEffect, useRef, useState } from "react";
import { attempt, call, message } from "./api.ts";
import { Icon } from "./icons.tsx";
import { joined, plural } from "./lib.ts";
import { Markdown } from "./markdown.tsx";
import { before, Comment, Outside } from "./prs.tsx";
import { go } from "./route.ts";
import { Card, offerSide, Row } from "./side.tsx";
import { get, isCurrent, setView, toast, useApp, useView, type View } from "./state.ts";
import type { Group, KeyState, Named, TicketLook, Why } from "./types.ts";
import { Choice, closeDialog, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* The ticket that the session works on: a part of the right sidebar, and the whole of it when you open that. */
const address = (v: View, what: string) => `/api/sessions/${v.id}/${what}?profile=${v.session!.profile}`;
/** When a session opens, the number and what the server still has come first, so the sidebar does not wait for Linear. */
export async function loadTicket(fresh = false) {
  const v = get().view!, put = (ticket: TicketLook | null) => { if (isCurrent(v)) { setView({ ticket: ticket ?? get().view!.ticket ?? null }); offerSide(v); } };
  if (v.ticket === undefined) put(await call<TicketLook>(`${address(v, "ticket")}&peek=1`).catch(() => null));
  const now = isCurrent(v) && get().view!.ticket;
  if (now && !now.main && !fresh && v.ticket === undefined) return; // the first answer was the whole one
  // Hwee itself can fail here too: then what is known stays, and it says so.
  if (isCurrent(v)) put(await call<TicketLook>(`${address(v, "ticket")}${fresh ? "&fresh=1" : ""}`).catch((e) => { const old = isCurrent(v) && get().view!.ticket; return old && old.main ? { ...old, problem: message(e), trouble: "down" as const } : null; }));
}
/** With a key you can always choose one. Without it, only when the session names one. */
export const hasTicket = (t: TicketLook | null | undefined): t is TicketLook => Boolean(t && (t.main || t.others || t.set));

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
const toKeys = () => { closeDialog(); go("#/settings/tickets"); };
function Whole() {
  const look = useView((v) => v.ticket), [asks, setAsks] = useState(false), alive = useRef(true), top = useRef<HTMLDivElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (!look?.main) return <Soft>This session has no ticket.</Soft>;
  const { main, ticket: t, problem } = look, url = t?.url || main.url, reload = async () => { setAsks(true); await loadTicket(true); if (!alive.current) return; setAsks(false); top.current?.parentElement?.scrollTo(0, 0); /* why it failed shows there */ };
  return <>
    <div className="dochead" ref={top}><small>{FOUND[main.why]}</small><span><Small label="Change" sign="ticket" onClick={choosePanel} />{look.set && (asks ? <button className="copy" type="button" disabled>Loading…</button> : <Small label="Reload" sign="reload" onClick={reload} />)}{url && <Outside className="copy" href={url}><Icon name="out" />Open in Linear</Outside>}</span></div>
    {problem && <ErrorLine>{t ? `${problem} This is from ${before(look.at)}.` : problem}</ErrorLine>}
    <h2 className="prtitle">{t ? <>{t.title} <span>{t.id}</span></> : main.id}</h2>
    {look.trouble === "key" && <div className="actions tokeys"><button className="btn" type="button" onClick={toKeys}>Change the Linear key</button></div>}
    {!look.set ? <><Soft>With a Linear key, its title, status, description and comments show here.</Soft><div className="actions tokeys"><button className="btn primary" type="button" onClick={toKeys}>Add a Linear key</button></div></>
      : !t ? !problem && <Soft>Asking Linear…</Soft> : <>
        <p className="prline"><span className="tstate"><StatusMark of={t.status.group} /><b>{t.status.name}</b></span><span>{joined(t.priority && `${t.priority} priority`, t.person || "Assigned to nobody", `changed ${before(t.changed)}`)}</span></p>
        {t.pulls.length > 0 && <ul className="prbox">{t.pulls.map((p) => <li key={p.url}><Icon name="pull" /><div><Outside href={p.url}><b>{p.title}</b></Outside></div></li>)}</ul>}
        {t.text.trim() ? <Markdown text={t.text} base={null} /> : <Soft>No description.</Soft>}
        <h4 className="tickettalk">{t.older ? `The latest ${t.talk.length} comments` : t.talk.length ? plural(t.talk.length, "comment") : "No comments"}</h4>
        {t.older && <Soft>The older ones are in Linear.</Soft>}
        {t.talk.map((c, i) => <Comment key={i} who={c.who} at={c.at} said="commented" text={c.text} />)}
      </>}
  </>;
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

/* ---------- Settings, Tickets ---------- */
export function Keys() {
  const all = useApp((s) => s.profiles);
  return <><small>Hwee shows the Linear ticket of a session in its details. For this it needs a key that you make in Linear. Each profile has its own.</small>
    <ol className="keysteps"><li>Open <Outside href="https://linear.app/settings/account/security">Security &amp; access in Linear</Outside> and make a personal API key.</li><li>Give it only the permission <b>Read</b>, and only your teams. Hwee changes nothing in Linear.</li><li>Paste it below.</li></ol>
    {all.map((p) => <Key key={p.id} id={p.id} name={p.name} />)}
    <small>The key is in a file on your computer that only you can read. Programs that run as you, such as Claude, can read it too. It never goes to this page again.</small></>;
}
function Key({ id, name }: { id: string; name: string }) {
  const [is, setIs] = useState<KeyState | null>(null), [error, setError] = useState(""), [text, setText] = useState(""), send = useRef<HTMLButtonElement>(null);
  useEffect(() => { call<KeyState>(`/api/tickets/key?profile=${id}`).then(setIs, (e) => setError(message(e))); }, [id]);
  const save = (button: HTMLButtonElement | null, key: string) => attempt(button, async () => { const next = await call<KeyState>("/api/tickets/key", { profile: id, key }); setIs(next); setError(""); setText(""); toast(next.set ? `${name} is connected to ${next.name}.` : `The Linear key of ${name} is removed.`); });
  return <form className="set ticketkey" onSubmit={(e) => { e.preventDefault(); void save(send.current, text); }}>
    <h3>{name}</h3>
    <small role="status">{error || (!is ? "Loading…" : is.set ? `Connected to ${is.name} as ${is.who}.` : "No key yet.")}</small>
    {is && <><label>{is.set ? "Another Linear key" : "Linear key"}<input type="password" value={text} onChange={(e) => setText(e.target.value)} required maxLength={200} autoComplete="off" spellCheck={false} /></label>
      <div className="actions"><button ref={send} className={`btn ${is.set ? "" : "primary"}`} type="submit" aria-label={`Save the key of ${name}`}>Save</button>{is.set && <button className="btn bad" type="button" aria-label={`Remove the key of ${name}`} onClick={(e) => void save(e.currentTarget, "")}>Remove the key</button>}</div></>}
  </form>;
}
