import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { attempt } from "./api.ts";
import { DiffView } from "./asks.tsx";
import { hrefOf } from "./actions.tsx";
import { Dot } from "./list.tsx";
import { openFile } from "./files.tsx";
import { Foot } from "./foot.tsx";
import { Icon } from "./icons.tsx";
import { TagOf, TopTag } from "./label.tsx";
import { isNear, showList, toBottom, toggleFocus } from "./layout.tsx";
import { $, FOCUS_KEY, KEY, toolName } from "./lib.ts";
import { QuoteButton } from "./quote.tsx";
import { loadEarlier } from "./live.ts";
import { STEP_ICON, stepsText, type Block, type ShellBlock, type StepsBlock, type Tool } from "./log.ts";
import { Markdown, Page, SHOWN } from "./markdown.tsx";
import { sessionMenu, useWorkLine, ViewButtons } from "./panels.tsx";
import { User } from "./prompt.tsx";
import { isTooLong, RunButtons, ShellButtons } from "./runs.tsx";
import { sidePanel } from "./side.tsx";
import { hushSpeech, Speak } from "./speak.tsx";
import { get, nextNeed, place, useApp, useView } from "./state.ts";
import type { Session } from "./types.ts";
import { Small } from "./ui.tsx";

export function SessionView() {
  const visit = useView((v) => v.visit), id = useView((v) => v.id);
  const waits = useWaits();
  useEffect(() => () => { hushSpeech(true); }, [id]); // its Stop button is gone
  return <>
    <Top />
    <div id="log" className={waits ? "waits" : undefined} aria-live="polite"><Earlier /><Blocks key={visit} /><Partial /></div>
    <Newest />
    <QuoteButton />
    <Strip />
    <Foot />
  </>;
}
/** While a session opens, its pictures and files are not known yet, and each picture and card would push the text away when it comes. So the page waits for them, but never long. */
function useWaits(): boolean {
  const asks = useView((v) => (v.gallery === undefined && v.log.blocks.some((b) => b.kind === "text" && b.page.sets.length > 0)) || (v.files === undefined && v.log.blocks.some((b) => b.kind === "text" && b.page.finished))), [late, setLate] = useState(false);
  useEffect(() => { if (!asks) return; const timer = setTimeout(() => setLate(true), 300); return () => clearTimeout(timer); }, [asks]);
  return asks && !late;
}
const STATE: Partial<Record<string, string>> = { busy: "Working", "needs-you": "Needs you" };
function Top() {
  const s = useView((v) => v.session), lost = useView((v) => v.lost), where = useApp(() => (s ? place(s.cwd) : "")), state = STATE[s?.status ?? ""] ?? "";
  /** The other sessions that need you. With the list hidden, nothing else on the page says it. */
  const waiting = useApp((x) => x.sessions.filter((y) => y.status === "needs-you" && y.id !== x.view?.id).length), says = `Show the session list${waiting ? `, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : ""}`;
  return <div className="top">
    <button className="ico show" type="button" aria-label={says} title={`${says} (${KEY}B)`} onClick={() => showList(true)}><Icon name="side" />{waiting > 0 && <small>{waiting}</small>}</button>
    <a className="ico back" href="#/" aria-label="Back to all sessions" title="Back to all sessions (← or Esc)"><Icon name="back" /></a>
    <TopTag />
    <div className="name"><b>{s?.title ?? "Loading…"}</b><small>{lost ? "Connection lost. Trying again…" : s && <><span className="where">{where && state ? `${where} · ` : where}</span>{state}</>}</small></div>
    <span className="dot busy" hidden={s?.status !== "busy"} />
    <nav id="views" aria-label="Tools of this session">{s && <ViewButtons place="top" />}</nav>
    <div id="topaction">{s && <button className="ico" type="button" aria-label="Session menu" title="Session menu" onClick={sessionMenu}><Icon name="dots" /></button>}<button className="ico unfocus" type="button" aria-label="Leave focus mode" title={`Leave focus mode (Esc or ${FOCUS_KEY})`} onClick={toggleFocus}><Icon name="shrink" /></button></div>
  </div>;
}
/** Above the message box. The way to the browser is always there. */
function Strip() {
  const line = useWorkLine(), some = useView((v) => Boolean(v.session));
  return <div id="strip" hidden={!line && !some} onMouseDown={(e) => e.preventDefault() /* the box keeps the focus. Without it an empty one closes on a phone, and what you tap moves away */}><Onward />{some && <ViewButtons place="strip" /> /* shown on a phone only */}{line && <button type="button" onClick={() => sidePanel()}>{line}</button>}</div>;
}

/* ---------- the conversation ---------- */
/** The page starts with the end of a long conversation. */
/** You answered here, so this is the way to the next session that needs you. It never goes there by itself: you may want to read on. */
function Onward() {
  const free = useView((v) => v.answered > 0 && !v.pending.length && !v.halted), next = useApp((s) => (free ? nextNeed(s) : undefined));
  return next && <OnwardLink key={next.id} s={next} />;
}
function OnwardLink({ s }: { s: Session }) {
  const since = useRef(Date.now());
  // It takes a line from the conversation. The end stays on the screen.
  useLayoutEffect(() => { const stay = () => { if ($("#log") && isNear()) toBottom(); }; stay(); return stay; }, []);
  /** It comes where a button was, so the second tap of two is not for it. */
  const steady = (e: React.MouseEvent) => { if (Date.now() - since.current < 700) e.preventDefault(); };
  return <a className="onward" href={hrefOf(s)} title={`The next session that needs you: ${s.title}`} onClick={steady}><Dot kind="need" /><TagOf id={s.id} /><span>Next: <b>{s.title}</b></span><Icon name="right" /></a>;
}
function Earlier() {
  const past = useView((v) => v.past), [waits, setWaits] = useState(false);
  const load = async () => { setWaits(true); await attempt(null, loadEarlier); setWaits(false); };
  const id = useView((v) => v.id), before = useApp((s) => Object.entries(s.cleared).find(([, c]) => c.to === id)?.[0]);
  if (!past) return before && <div className="earlier"><a className="btn" href={`#/s/${get().profile}/${before}`}>The conversation before /clear</a></div>;
  return <div className="earlier"><button className="btn" type="button" disabled={waits} onClick={load}>{waits ? "Loading…" : "Show earlier messages"}</button></div>;
}
/** Only while you read above the end. The dot says that something came in since. */
function Newest() {
  const end = useView((v) => v.log.blocks.at(-1)?.key), [far, setFar] = useState(false), [seen, setSeen] = useState(end);
  useEffect(() => {
    const l = $("#log")!, look = () => setFar(l.scrollHeight - l.scrollTop - l.clientHeight > 300);
    l.addEventListener("scroll", look, { passive: true });
    return () => l.removeEventListener("scroll", look);
  }, []);
  useEffect(() => { if (!far) setSeen(end); }, [far, end]);
  const says = end === seen ? "Go to the newest message" : "New messages. Go to the newest one";
  return far && <div id="newest"><button type="button" aria-label={says} title={says} onClick={() => toBottom(true)}><Icon name="godown" />{end !== seen && <i />}</button></div>;
}
function Blocks() {
  const blocks = useView((v) => v.log.blocks), first = useView((v) => v.firstNew);
  return blocks.flatMap((b) => [b.key === first && <p key="since" className="since">New since you left</p>, <One key={b.key} b={b} />]);
}
function Partial() {
  const text = useView((v) => v.partial);
  return text && <div id="partial"><Markdown text={text} live /></div>;
}
const One = memo(function One({ b }: { b: Block }) {
  switch (b.kind) {
    case "user": return <User b={b} />;
    case "text": return <><Page of={b.page} uuid={b.uuid} buttons={(code) => <RunButtons code={code} />} /><Speak b={b} /></>;
    case "shell": return <Shell b={b} />;
    case "steps": return <Steps b={b} />;
    case "note": return <p className="note">{b.text}</p>;
  }
});
function Shell({ b }: { b: ShellBlock }) {
  const out = useRef<HTMLPreElement>(null), atEnd = useRef(true);
  // New lines come in at the end. When you scroll up in them, they stay where you read.
  useLayoutEffect(() => { if (b.running && atEnd.current) out.current?.scrollTo(0, out.current.scrollHeight); }, [b.output, b.running]);
  return <div className={b.failed ? "shell failed" : "shell"}><b>{`! ${b.command}`}</b>
    {b.output !== null && <pre ref={out} onScroll={(e) => { const p = e.currentTarget; atEnd.current = p.scrollHeight - p.scrollTop - p.clientHeight < 30; }}>{b.output || "Running…"}</pre>}
    {(b.running || isTooLong(b)) && <ShellButtons b={b} />}
  </div>;
}
/** Tool calls in a row become one line. While Claude works, the line also shows the step it is on. */
function Steps({ b: { tools, live } }: { b: StepsBlock }) {
  const [first] = useState(() => get().settings.steps === "open"), bySetting = useRef(first), list = useRef<HTMLDivElement>(null), failed = tools.filter((t) => t.failed).length;
  /** A single step opens with its line. Not when the setting opened the line. */
  const toggled = (e: React.ToggleEvent<HTMLDetailsElement>) => {
    if (e.target !== e.currentTarget) return; // a step inside
    if (bySetting.current) bySetting.current = false;
    else if (e.currentTarget.open && tools.length === 1) (list.current!.firstElementChild as HTMLDetailsElement).open = true;
  };
  return <details className="steps" open={first} onToggle={toggled}>
    <summary><span>{stepsText(tools)}</span><em>{failed > 0 && `${failed} failed`}</em><code>{live && tools.at(-1)!.label}</code><Icon name="right" /></summary>
    <div ref={list}>{tools.map((t) => <Step key={t.id} t={t} />)}</div>
  </details>;
}
const Step = memo(function Step({ t }: { t: Tool }) {
  return <details className={t.failed ? "tool failed" : "tool"}>
    <summary><Icon name={STEP_ICON[t.kind]} /><b>{toolName(t.name)}</b><span>{t.label}</span></summary>
    {/^(Read|Write|Edit|MultiEdit)$/.test(t.name) && SHOWN.test(t.path) && <Small label="Preview file" sign="eye" onClick={() => openFile(t.path, get().view!.session!.cwd)} />}
    {t.diff ? <DiffView diff={t.diff} path={t.path} /> : <pre>{t.detail}</pre>}
    {t.results.map((r, i) => <pre key={i}>{r}</pre>)}
  </details>;
});
