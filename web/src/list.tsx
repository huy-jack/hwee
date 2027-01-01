import { Component, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { stopLine, stopSign } from "../../src/stopsays.ts";
import { idsOf, TaskButtons, TaskHead, TasksEmpty, TasksTop, TaskWhy } from "./agenda.tsx";
import { appOf, canEnd, endSession, holderOf, holderSign, hrefOf, takeOver, PinChoice, TellChoice } from "./actions.tsx";
import { attempt, call, message, outgoing, refreshList } from "./api.ts";
import { askLine, askPanel, HaltedButtons } from "./asks.tsx";
import { boxes } from "./boxes.ts";
import { MessageBox } from "./compose.tsx";
import { answeredOne, AskHint } from "./first.tsx";
import { Icon } from "./icons.tsx";
import { canMove, carryPanel } from "./carry.tsx";
import { filesOf } from "./kept.ts";
import { AddTag, LabelChoice, TagOf } from "./label.tsx";
import { $, ago, joined, shortPath, store } from "./lib.ts";
import { askFirst, moveLine } from "./moves.tsx";
import { allPanel, renameDialog } from "./panels.tsx";
import { RecallLines, recalls } from "./recall.tsx";
import { focusHome, pickables } from "./route.ts";
import { sendOnce, wentOut } from "./send.ts";
import { useSwipe } from "./swipe.ts";
import { showsTasks, TaskChoices } from "./tasks.tsx";
import { get, isNew, isOldPart, isOpen, isPinned, isWorking, keepOpen, needing, needsYou, place, pullsIn, set, setNow, toast, useApp, type Pull } from "./state.ts";
import type { AgendaRow, Ask, Option, Session } from "./types.ts";
import { Choice, confirmDialog, panel, Soft, useMedia } from "./ui.tsx";

type DotKind = "need" | "busy" | "new" | "";
const NEED = "Needs you", EARLIER = "Earlier", OLD = "Before /clear", DOT = { need: NEED, busy: "Working", new: "New answer" };
export const Dot = ({ kind }: { kind: DotKind }) => (kind ? <span className={`dot ${kind}`} role="img" aria-label={DOT[kind]} /> : <span className="dot" />);
export const dotOf = (s: Session): DotKind => (s.status === "busy" ? "busy" : isNew(s) ? "new" : isWorking(s) ? "busy" : ""); // an answer that you did not read shows, also while more runs
/** Claude said its last word for now, so what runs says more. */
const lineOf = (s: Session) => (s.status === "idle" && isWorking(s) ? `Runs in the background: ${s.runs!.join(", ")}` : s.line);

/** Cards that just moved do not take a tap for a moment: it was meant for another one. */
let moved = 0;
const isSteady = () => Date.now() - moved >= 700;

/* ---------- the list ---------- */
/** The groups that you folded, on this device. For the last two, which are folded at first: that you opened. The same ones on the start screen, beside a session, and in both profiles. */
/** Its own name in what is saved: before 1.27 "Earlier" there said that you folded it. */
const OPENED = "Earlier, open";
/** The group Later was "Not started" in Hwee 1.43 and 1.44: one you folded then stays folded. */
const foldedNow = (): string[] => { try { const saved = JSON.parse(store.get("folded", "[]")); return Array.isArray(saved) ? saved.map((n) => (n === "Tasks: Not started" ? "Tasks: Later" : n)) : []; } catch { return []; } };
/** "Needs you" always says how many it has. A folded group does too, and that one waits for you or has a new answer. A press with the mouse leaves the cursor where it is: you may be writing. */
function Heading({ name, folded, flip, hidden, count, always = false }: { name: string; folded: boolean; flip: () => void; hidden: Session[]; count: number; /** The count of tasks shows also when the group is open. */ always?: boolean }) {
  const kind = hidden.some(needsYou) ? "need" : hidden.some((s) => dotOf(s) === "new") ? "new" : "", n = always ? count : folded ? hidden.length : name === NEED ? count : 0;
  return <h2 className={folded ? "folded" : undefined}><button type="button" aria-expanded={!folded} onMouseDown={(e) => e.preventDefault()} onClick={flip}>{name}{n > 0 && <small className={name === NEED ? "need" : undefined}>{n}</small>}{kind && <Dot kind={kind} />}<Icon name={folded ? "right" : "down"} /></button></h2>;
}
export function List() {
  const sessions = useApp((s) => s.sessions), errors = useApp((s) => s.listErrors), loaded = useApp((s) => s.listLoaded), pins = useApp((s) => s.pins), picked = useApp((s) => s.picked);
  const profile = useApp((s) => s.profile), reply = useApp((s) => s.reply), search = useApp((s) => s.search).trim(), q = search.toLowerCase(), [folded, setFolded] = useState(foldedNow), phone = useMedia("(max-width: 800px)");
  /** With the first label, every row gets a place for one, so all names start at the same place. */
  const labels = useApp((s) => s.labels), tagged = sessions.some((x) => labels[x.id]);
  const tasks = useApp(showsTasks), agenda = useApp((s) => s.agenda), opened = useApp((s) => s.openTasks), [long, setLong] = useState(false);
  useApp((s) => s.cleared); useApp((s) => s.view?.id); useApp((s) => s.seen); // for `isOldPart`, `isOpen` and `isNew`
  const shown = sessions.filter((x) => !q || `${x.title} ${x.cwd} ${labels[x.id]?.text ?? ""}`.toLowerCase().includes(q)), old = shown.filter(isOldPart), away = new Set(old), free = shown.filter((x) => !isPinned(x.id) && !away.has(x) && !needsYou(x)), rest = (status: Session["status"]) => free.filter((x) => x.status === status && !isWorking(x));
  // Working rows are in order of name: their time changes every second, and a row must not move under a finger.
  const need = needing(shown), pinned = pins.flatMap((id) => shown.filter((x) => x.id === id && !needsYou(x) && !away.has(x))), work = free.filter(isWorking).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const order = JSON.stringify(need.map((x) => [x.id, x.ask?.requestId]));
  useLayoutEffect(() => { moved = Date.now(); }, [order]);

  const kids: { id?: string; node: ReactNode }[] = errors.map((t, i) => ({ node: <p key={`error ${i}`} className="empty error">{t}</p> }));
  // A search opens every group, or it would find nothing in a folded one. The open session and the one you reply to always show.
  const section = (name: string, of: Session[], draw: (of: Session[]) => typeof kids) => {
    if (!of.length) return;
    const key = name === EARLIER ? OPENED : name, isFolded = !q && folded.includes(key) !== (name === EARLIER || name === OLD), stays = isFolded ? of.filter((x) => isOpen(x) || x.id === reply?.id) : of;
    const flip = () => { const next = folded.includes(key) ? folded.filter((n) => n !== key) : [...folded, key]; store.set("folded", JSON.stringify(next)); setFolded(next); };
    kids.push({ node: q ? <h2 key={name}>{name}</h2> : <Heading key={name} name={name} folded={isFolded} flip={flip} count={of.length} hidden={of.filter((x) => !stays.includes(x))} /> }, ...(stays.length ? draw(stays) : []));
  };
  const rows = (of: Session[]) => of.map((x) => ({ id: x.id, node: <Row key={x.id} s={x} on={x.id === picked} phone={phone} /> }));
  const cards = (need: Session[]) => [{ id: need.some((x) => x.id === reply?.id) ? reply!.id : undefined, node: <div key="cards" className="cards">{need.map((x) => <Card key={x.id} s={x} on={x.id === picked} />)}</div> }];
  if (tasks && agenda) {
    // The Tasks view: each row with its sessions under it, then the sessions of no row, in the groups of the list of sessions.
    const all = new Map(sessions.map((x) => [x.id, x])), hits = new Set(shown.map((x) => x.id)), placed = new Set(agenda.rows.flatMap(idsOf));
    const found = agenda.rows.map((r) => { const named = Boolean(q) && `${r.title} ${r.ref}`.toLowerCase().includes(q); return { r, named, of: idsOf(r).map((id) => all.get(id)).filter((x): x is Session => x !== undefined && (named || hits.has(x.id))) }; }).filter((t) => !q || t.named || t.of.length);
    type Task = (typeof found)[number];
    const asks = (t: Task) => t.of.some(needsYou), rest = found.filter((t) => !asks(t)), loose = shown.filter((x) => !placed.has(x.id));
    const flipTask = (key: string) => keepOpen(opened.includes(key) ? opened.filter((k) => k !== key) : [...opened, key]);
    // A task is one line. Only a session that asks you shows under it while it is shut. Open, it says why it is in its state, then its sessions, the open ones first, then its buttons.
    const prio = agenda.rows.some((r) => r.level > 0 || Boolean(r.priority));
    const drawTask = ({ r, of }: Task): typeof kids => {
      const open = Boolean(q) || opened.includes(r.key), live = of.filter((x) => x.status !== "stopped" && !isOldPart(x)), closed = of.filter((x) => !live.includes(x));
      const shown = open ? [...live, ...closed] : of.filter((x) => needsYou(x) || x.id === reply?.id);
      return [{ node: <TaskHead key={`t ${r.key}`} row={r as AgendaRow} open={open} flip={() => flipTask(r.key)} prio={prio} /> },
        ...(open ? [{ node: <TaskWhy key={`w ${r.key}`} row={r as AgendaRow} /> }] : []),
        ...shown.map((x) => ({ id: x.id, node: needsYou(x) ? <div key={x.id} className="in cards"><Card s={x} on={x.id === picked} /></div> : <div key={x.id} className="in"><Row s={x} on={x.id === picked} phone={phone} /></div> })),
        ...(open ? [{ node: <TaskButtons key={`b ${r.key}`} row={r as AgendaRow} /> }] : [])];
    };
    /** Later can be long: the first 5, and the rest after a press. */
    const FEW = 5;
    // Not "Not started": a task that was started and paused waits here too. The heading says when, the pill says where it is.
    const LATER = "Later";
    const group = (name: string, of: Task[], more: typeof kids = [], count = of.length) => {
      if (!of.length && !more.length) return;
      const key = `Tasks: ${name}`, isFolded = !q && folded.includes(key), stays = isFolded ? of.filter((t) => t.of.some((x) => x.id === reply?.id)) : of;
      const flip = () => { const next = folded.includes(key) ? folded.filter((n) => n !== key) : [...folded, key]; store.set("folded", JSON.stringify(next)); setFolded(next); };
      const cut = name === LATER && !q && !long && stays.length > FEW + 1, few = cut ? stays.filter((t, i) => i < FEW || t.of.some((x) => x.id === reply?.id)) : stays;
      kids.push({ node: <Heading key={key} name={name} folded={isFolded} flip={flip} count={count} always hidden={isFolded ? of.flatMap((t) => t.of) : []} /> }, ...few.flatMap(drawTask),
        ...(cut ? [{ node: <button key="long" className="in showmore" type="button" aria-expanded={false} onClick={() => setLong(true)}><Icon name="right" />{`Show ${stays.length - few.length} more`}</button> }] : []), ...(isFolded ? [] : more));
    };
    if (!q) kids.unshift({ node: <TasksTop key="top" /> }, ...(agenda.rows.length ? [] : [{ node: <TasksEmpty key="none" /> }]));
    const needLoose = needing(loose);
    group(NEED, found.filter(asks), needLoose.length ? cards(needLoose) : [], need.length);
    group("Your move", rest.filter((t) => t.r.group === "move")); group("In progress", rest.filter((t) => t.r.group === "wait" && t.r.step === "works"));
    group("Waiting", rest.filter((t) => t.r.group === "wait" && t.r.step !== "works")); group(LATER, rest.filter((t) => t.r.group === "new"));
    const free = loose.filter((x) => !away.has(x) && !needsYou(x)), pins = free.filter((x) => isPinned(x.id)), others = free.filter((x) => !isPinned(x.id) && x.status !== "stopped");
    section("Sessions without a task", [...pins, ...others.filter(isWorking).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)), ...others.filter((x) => !isWorking(x))], rows);
    section(EARLIER, free.filter((x) => !isPinned(x.id) && x.status === "stopped"), rows); section(OLD, loose.filter((x) => away.has(x)), rows);
    if (!found.length && !shown.length && !errors.length && (!loaded || q)) kids.push({ node: <p key="empty" className="empty">{!loaded ? "Loading sessions…" : "No task or session matches this search."}</p> });
  } else {
    section(NEED, need, cards);
    section("Pinned", pinned, rows); section("Working", work, rows); section("Ready", rest("idle"), rows); section(EARLIER, rest("stopped"), rows); section(OLD, old, rows);
    if (!shown.length && !errors.length) kids.push({ node: <p key="empty" className="empty">{!loaded ? "Loading sessions…" : q ? "No session matches this search." : "No sessions yet. Start one in the box below."}</p> });
  }
  if (q.length > 2) kids.push({ node: <button key="all" className="all" type="button" onClick={() => allPanel(search)}><b>{`Search all conversations for “${search}”`}</b><small>In the text of every saved session</small></button> });
  const at = reply ? kids.findIndex((k) => k.id === reply!.id) + 1 : kids.length;
  return <Steady tasks={tasks} tagged={tagged} picked={picked} id={reply?.id} before={kids.slice(0, at).map((k) => k.node)} reply={reply && <Reply key={`${profile} ${reply.id}`} first={reply} />} after={kids.slice(at).map((k) => k.node)} />;
}
type SteadyProps = { /** The Tasks view. */ tasks: boolean; /** Some row has a label. */ tagged: boolean; picked: string; /** The session of the open reply box. */ id?: string; before: ReactNode[]; reply: ReactNode; after: ReactNode[] };
type Held = { was: number; id?: string; nth: number; /** Where the open reply box is on the screen. */ top?: number };
const replyTop = () => $("#list > .reply")?.getBoundingClientRect().top;
/** Keeps your place when rows move or go: the focus stays on its button, and the chosen row stays chosen. The reply box keeps its place on the screen. It also never moves in the page, because that would close the phone's keyboard. */
class Steady extends Component<SteadyProps> {
  override getSnapshotBeforeUpdate(was: SteadyProps): Held {
    const at = document.activeElement, row = at?.closest<HTMLElement>("#list [data-id]");
    return { was: pickables().findIndex((n) => n.dataset.id === was.picked), id: row?.dataset.id, nth: row ? [...row.querySelectorAll("a, button")].indexOf(at!) : -1, top: was.id === this.props.id ? replyTop() : undefined };
  }
  override componentDidMount() { this.choose(0); }
  override componentDidUpdate(_props: SteadyProps, _state: unknown, { was, id, nth, top }: Held) {
    const now = top === undefined ? undefined : replyTop();
    if (now !== undefined && Math.abs(now - top!) >= 1) $("#list")!.scrollTop += now - top!; // you may be typing in it
    if (id && nth >= 0 && !document.activeElement?.closest("#list [data-id]")) document.getElementById(`s-${id}`)?.querySelectorAll<HTMLElement>("a, button")[nth]?.focus({ preventScroll: true });
    this.choose(was);
  }
  /** The chosen row is gone: the one in its place is next. */
  choose(was: number) {
    const ids = pickables().map((n) => n.dataset.id!), { picked } = get(), next = ids.includes(picked) ? picked : ids[Math.min(Math.max(was, 0), ids.length - 1)] ?? "";
    if (next !== picked) set({ picked: next });
  }
  override render() { const { before, reply, after, tagged, tasks } = this.props; return <div id="list" className={[tagged && "tagged", tasks && "tasks"].filter(Boolean).join(" ") || undefined}><>{before}</>{reply}<>{after}</></div>; }
}

/* ---------- a row ---------- */
const numbers = (pulls: Pull[]) => pulls.map((p) => `#${p.number}`).join(", ");
function Row({ s, on, phone }: { s: Session; on: boolean; phone: boolean }) {
  const where = place(s.cwd), kind = dotOf(s), move = moveLine(s, useApp((x) => x.moves[s.id])), pulls = pullsIn(s), end = s.control === "background" ? "Stop" : "Close", labelled = useApp((x) => Boolean(x.labels[s.id])), swipe = useSwipe(canEnd(s) ? () => endSession(s) : null);
  return <div className={["row", s.status === "stopped" && kind !== "new" && "old", on && "picked"].filter(Boolean).join(" ")} id={`s-${s.id}`} data-id={s.id} data-swipe={canEnd(s) ? end : undefined} {...swipe}>
    <a href={hrefOf(s)} aria-current={isOpen(s) ? "page" : undefined} {...recalls(s.id)}><Dot kind={kind} /><TagOf id={s.id} /><span className="t">{s.title}</span><span className="l">{move ? move[0] : s.stop ? stopLine(s.stop) : lineOf(s)}</span>{phone && (move || s.stop) && <small className="held">{move ? move[1] : stopSign(s.stop!)}</small>}{s.control === "view" ? <small className="held" title={holderOf(s)}>{holderSign(s.held)}</small> : s.also && <small className="held also" title={`Open here and in ${appOf(s.also)}`}>{`Also ${holderSign(s.also).replace("In", "in")}`}</small>}{where && <span className="p">{where}</span>}
      {pulls.length > 0 && <span className="pr" title={numbers(pulls)}>{pulls.length === 1 ? numbers(pulls) : `${pulls.length} PRs`}</span>}{kind !== "busy" && <time>{ago(s.updatedAt)}</time>}</a>
    <span className="do"><button className="ico more" type="button" aria-label={`More: ${s.title}`} title="More" onClick={() => rowPanel(s)}><Icon name="dots" /></button>{/* on a phone, instead of the buttons */}
      {s.control !== "view" ? <Mini s={s} sign="reply" label="Reply" fn={() => openReply(s.id)} /> : s.held && <Mini s={s} sign="take" label="Take over" fn={() => takeOver(s)} />}{canEnd(s) && <Mini s={s} sign={s.control === "background" ? "stop" : "close"} label={end} fn={() => endSession(s)} />}</span>
    {!labelled && <AddTag s={s} />}
  </div>;
}
const Mini = ({ s, sign, label, fn }: { s: Session; sign: string; label: string; fn: () => void }) => <button className="mini" type="button" aria-label={`${label}: ${s.title}`} title={label} onClick={fn}><Icon name={sign} /><span>{label}</span></button>;
function rowPanel(s: Session) {
  const stop = s.control === "background", move = moveLine(s, get().moves[s.id]);
  panel(s.title, <><Soft>{joined(holderOf(s), place(s.cwd), numbers(pullsIn(s)))}</Soft>{move ? <p>{move[0]}</p> : s.stop ? <p>{stopLine(s.stop)}</p> : lineOf(s) && <p>{lineOf(s)}</p>}
    <RecallLines s={s} />
    <div className="choices">
      {s.control !== "view" ? <Choice sign="reply" label="Reply" fn={() => openReply(s.id)} /> : s.held && <Choice sign="take" label="Take over" note="Close it there and open it here" fn={() => takeOver(s)} />}
      <Choice sign="out" label="Open" fn={() => { location.hash = hrefOf(s); }} />
      {canMove(s) && <Choice sign="move" label="Continue in another profile" fn={(b) => void attempt(b, () => carryPanel(s))} />}
      <hr /><TaskChoices s={s} /><LabelChoice s={s} />{s.control === "full" && <Choice sign="pencil" label="Rename" fn={() => renameDialog(s)} />}<PinChoice s={s} /><TellChoice s={s} />{canEnd(s) && <hr />}
      {canEnd(s) && <Choice sign={stop ? "stop" : "close"} label={stop ? "Stop session" : s.held ? "Close it there" : "Close session"} fn={() => endSession(s)} bad />}
    </div></>);
}

/* ---------- a session that waits for you ---------- */
/** Allow and Deny, or the options of a question, are here only when the card shows the whole request. Everything else opens it. */
function Card({ s, on }: { s: Session; on: boolean }) {
  const { ask } = s, where = place(s.cwd), open = isOpen(s), said = s.question || s.line, plain = !ask && !s.halted && s.control !== "view" && said; // the heading says "Needs you" already
  return <div className={["card", plain && "plain", open && "on", on && "picked"].filter(Boolean).join(" ")} id={`s-${s.id}`} data-id={s.id}>
    <a href={hrefOf(s)}><TagOf id={s.id} /><b>{s.title}</b>{where && <span className="p">{where}</span>}<time>{ago(s.updatedAt)}</time></a>
    <p>{s.halted ? "Stopped by a restart" : ask ? askLine(ask) : s.control === "view" ? `Waits for you in ${appOf(s.held)}` : "Waits for your answer"}</p>
    {ask?.text ? <Request ask={ask} /> : said && <span className="part">{said}</span>}
    {!open && s.ask?.options && !s.browsing && !s.halted && <Options s={s} ask={s.ask} options={s.ask.options} />}{!open && canAllow(s) && <CardHint id={s.id} />}{!open && <CardActions s={s} />}{/* else the full request is already on the screen */}
  </div>;
}
/** Its card has the buttons Allow and Deny. */
const canAllow = (s: Session) => Boolean(s.ask?.whole && s.ask.tool !== "AskUserQuestion" && !s.halted);
/** On the first card only, and not in the narrow list beside a session. */
const CardHint = ({ id }: { id: string }) => useApp((x) => !x.view && !x.setPage && needing(x.sessions).find(canAllow)?.id === id) && <AskHint allow="Allow" />;
function Request({ ask }: { ask: NonNullable<Session["ask"]> }) {
  const cls = ask.whole ? undefined : "part", text = ask.whole || ask.tool === "Bash" || ask.tool === "PowerShell" ? ask.text : shortPath(ask.text);
  return ask.tool === "AskUserQuestion" ? <span className={cls}>{text}</span> : <code className={cls}>{text}</code>;
}
/** One answer from the card. No button of it takes a second one until the list is new. */
const answerFrom = (s: Session, answer: object) => async (e: React.MouseEvent<HTMLButtonElement>) => {
  if (!isSteady()) return;
  const buttons = [...e.currentTarget.closest(".card")!.querySelectorAll("button")];
  for (const b of buttons) b.disabled = true;
  try { await call(`/api/sessions/${s.id}/answer`, { requestId: s.ask!.requestId, ...answer }); if (s.ask!.tool !== "AskUserQuestion") answeredOne(); } catch (e) { toast(message(e)); }
  await refreshList();
  for (const b of buttons) b.disabled = false;
};
/** One tap answers a question. Not in `.actions`: there the keys press the first and the last button, and that must not choose for you. While Claude has a browser open, "Done" can be an option, so you go and look first. */
const Options = ({ s, ask, options }: { s: Session; ask: Ask; options: Option[] }) => <div className="options" role="group" aria-label={ask.text}>
  {options.map((o) => <button key={o.label} className="btn" type="button" onClick={answerFrom(s, { decision: "allow", answers: { [ask.text]: o.label } })}><b>{o.label}</b>{o.description && <small>{o.description}</small>}</button>)}</div>;
function CardActions({ s }: { s: Session }) {
  const { ask } = s;
  if (s.halted) return <div className="actions"><HaltedButtons id={s.id} ready={isSteady} /></div>;
  if (!ask) return <div className="actions"><a className="btn" href={hrefOf(s)}>Open</a>{s.control === "view" ? s.held && <button className="btn primary" type="button" aria-label={`Take over: ${s.title}`} onClick={() => takeOver(s)}>Take over</button> : <button className="btn primary" type="button" aria-label={`Reply: ${s.title}`} onClick={() => openReply(s.id)}>Reply</button>}</div>;
  if (!ask.whole) {
    const other = ask.options && !s.browsing, label = other ? "Other answer" : ask.tool === "AskUserQuestion" ? "Answer" : "Review";
    return <div className="actions"><button className={other ? "btn" : "btn primary"} type="button" aria-label={`${label}: ${s.title}`} onClick={(e) => { if (isSteady()) void attempt(e.currentTarget, () => askPanel(s)); }}>{label}</button></div>;
  }
  return <div className="actions"><button className="btn" type="button" aria-label={`Deny: ${ask.text}`} onClick={answerFrom(s, { decision: "deny" })}>Deny</button><button className="btn primary" type="button" aria-label={`Allow once: ${ask.text}`} onClick={answerFrom(s, { decision: "allow" })}>Allow</button></div>;
}

/* ---------- reply from the list ---------- */
export function openReply(id: string) {
  const s = get().sessions.find((x) => x.id === id);
  if (!s || s.control === "view") return;
  const top = () => document.getElementById(`s-${id}`)?.getBoundingClientRect().top ?? 0, was = top();
  if (get().reply?.id !== id) setNow({ reply: s, picked: id });
  $("#list")!.scrollTop += top() - was; // the row that you clicked stays under your finger
  boxes.reply!.text.focus(); $(".reply")!.scrollIntoView({ block: "nearest" });
}
export function closeReply() { setNow({ reply: null }); focusHome(); }
export function answerOrReply(id: string) {
  const s = get().sessions.find((x) => x.id === id);
  if (s?.control === "view") { if (s.held) takeOver(s); else toast("View only. This session is open in another program."); }
  else if (s?.ask) void attempt(null, () => askPanel(s));
  else if (s) openReply(id);
}
function Reply({ first }: { first: Session }) {
  const { id, profile, title } = first, draft = `draft:${id}`, found = useApp((x) => x.sessions.find((y) => y.id === id)), last = useRef(first), send = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (found) last.current = found; });
  const now = found ?? last.current, busy = now.status === "busy";
  const note = { background: busy ? "It works in the background now. A reply stops that work first." : "It runs in the background. Your reply opens it in Hwee first.", resume: "It is stopped. Your reply starts it again.", full: busy ? "Claude is working. It reads your reply next." : "", view: "" }[now.control];
  const deliver = () => attempt(send.current, async () => {
    const { value: text } = boxes.reply!.text, sent = [...filesOf(draft)], mode = store.get("mode", "default"), what = outgoing(text, sent);
    try {
      if ((get().sessions.find((x) => x.id === id) ?? now).control === "background") await call(`/api/sessions/${id}/takeover`, { profile, mode });
      await sendOnce(draft, `/api/sessions/${id}/message`, { profile, mode, ...what }, what);
      wentOut(draft, text, sent); if (get().reply?.id === id && boxes.reply?.isEmpty()) closeReply(); // you can have written on
      toast(`Sent to ${title}.`);
    } finally { await refreshList(); }
  });
  const submit = () => { if (now.control === "background" && busy) confirmDialog("Stop its work and reply?", `"${title}" is working in the background. Your reply stops that work, then continues the same conversation here.`, "Stop and reply", deliver); else askFirst(now, deliver); };
  return <section className="reply" aria-label="Reply"><p>Reply to <b>{title}</b><small>{note}</small></p>
    <MessageBox name="reply" draft={() => draft} placeholder="Write your reply" label={`Reply to ${title}`} where={() => [first.cwd]} fit={0} saved submit={submit}
      act={() => <span className="act"><button className="mini" type="button" onClick={closeReply}>Cancel</button><button ref={send} className="send" type="submit" aria-label="Send reply" title="Send reply"><Icon name="up" /></button></span>} /></section>;
}
