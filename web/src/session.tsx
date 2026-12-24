import { memo, useEffect, useRef, useState } from "react";
import { attempt, call } from "./api.ts";
import { boxes, write } from "./boxes.ts";
import { DiffView } from "./asks.tsx";
import { openFile } from "./files.tsx";
import { Foot } from "./foot.tsx";
import { Icon } from "./icons.tsx";
import { showList, toBottom } from "./layout.tsx";
import { $, KEY, toolName } from "./lib.ts";
import { QuoteButton } from "./quote.tsx";
import { loadEarlier } from "./live.ts";
import { STEP_ICON, stepsText, type Block, type ShellBlock, type StepsBlock, type Tool, type UserBlock } from "./log.ts";
import { Markdown, Page, SHOWN } from "./markdown.tsx";
import { Painted } from "./painter.tsx";
import { sessionMenu, tasksPanel, Tools, useWorkLine, ViewButtons } from "./panels.tsx";
import { RunButtons } from "./runs.tsx";
import { get, isCurrent, newKey, place, useApp, useView } from "./state.ts";
import { Small } from "./ui.tsx";

export function SessionView() {
  const visit = useView((v) => v.visit);
  return <>
    <Top />
    <div id="log" aria-live="polite"><Earlier /><Blocks key={visit} /><Partial /></div>
    <Newest />
    <QuoteButton />
    <Strip />
    <Foot />
  </>;
}
const STATE: Partial<Record<string, string>> = { busy: "Working", "needs-you": "Needs you" };
function Top() {
  const s = useView((v) => v.session), lost = useView((v) => v.lost), where = useApp(() => (s ? place(s.cwd) : "")), state = STATE[s?.status ?? ""] ?? "";
  return <div className="top">
    <button className="ico show" type="button" aria-label="Show the session list" title={`Show the session list (${KEY}B)`} onClick={() => showList(true)}><Icon name="side" /></button>
    <a className="ico back" href="#/" aria-label="Back to all sessions" title="Back to all sessions (← or Esc)"><Icon name="back" /></a>
    <div className="name"><b>{s?.title ?? "Loading…"}</b><small>{lost ? "Connection lost. Trying again…" : s && <><span className="where">{where && state ? `${where} · ` : where}</span>{state}</>}</small></div>
    <span className="dot busy" hidden={s?.status !== "busy"} />
    <nav id="views" aria-label="Tools of this session">{s && <><Tools /><ViewButtons place="top" /></>}</nav>
    <div id="topaction">{s && <button className="ico" type="button" aria-label="Session menu" title="Session menu" onClick={sessionMenu}><Icon name="dots" /></button>}</div>
  </div>;
}
/** Above the message box. The way to the browser is always there. */
function Strip() {
  const line = useWorkLine(), some = useView((v) => Boolean(v.session));
  return <div id="strip" hidden={!line && !some}>{some && <ViewButtons place="strip" /> /* shown on a phone only */}{line && <button type="button" onClick={tasksPanel}>{line}</button>}</div>;
}

/* ---------- the conversation ---------- */
/** The page starts with the end of a long conversation. */
function Earlier() {
  const past = useView((v) => v.past), [waits, setWaits] = useState(false);
  const load = async () => { setWaits(true); await attempt(null, loadEarlier); setWaits(false); };
  return past && <div className="earlier"><button className="btn" type="button" disabled={waits} onClick={load}>{waits ? "Loading…" : "Show earlier messages"}</button></div>;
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
    case "text": return <Page of={b.page} buttons={(code) => <RunButtons code={code} />} />;
    case "shell": return <Shell b={b} />;
    case "steps": return <Steps b={b} />;
    case "note": return <p className="note">{b.text}</p>;
  }
});
const User = ({ b }: { b: UserBlock }) => <div className={b.queued ? "user queued" : "user"}>
  {b.photos.length > 0 && <div className="sent">{b.photos.map((src, i) => <img key={i} src={src} alt="Photo you sent" />)}</div>}
  {b.files.length > 0 && <div className="sent">{b.files.map((f, i) => <span key={i}><Icon name="page" />{f.name}</span>)}</div>}
  <Painted text={b.text} />
  {b.queued && b.uuid && <Waiting b={b} uuid={b.uuid} />}
</div>;
/** Until Claude reads it, you can change your mind. */
function Waiting({ b, uuid }: { b: UserBlock; uuid: string }) {
  const take = (edit: boolean) => (e: React.MouseEvent<HTMLButtonElement>) => void attempt(e.currentTarget, async () => {
    const v = get().view!, { photos } = await call<{ photos: { data: string; thumb: string }[] }>(`/api/sessions/${v.id}/takeback`, { uuid });
    const box = boxes.session;
    if (!edit || !isCurrent(v) || !box) return;
    v.files.push(...b.files.map((f) => ({ ...f, id: newKey(), busy: false, photo: false })), ...photos.map(({ data, thumb }) => ({ id: newKey(), name: "photo", busy: false, photo: true, data, thumb })));
    write(box, [b.text, box.text.value].filter((t) => t.trim()).join("\n\n")); // what you wrote since then stays
    box.redraw();
  });
  return <span className="waiting">Queued<button type="button" onClick={take(true)}>Edit</button><button type="button" onClick={take(false)}>Cancel</button></span>;
}
const Shell = ({ b }: { b: ShellBlock }) => <div className={b.failed ? "shell failed" : "shell"}><b>{`! ${b.command}`}</b>{b.output !== null && <pre>{b.output}</pre>}</div>;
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
    {t.diff ? <DiffView diff={t.diff} /> : <pre>{t.detail}</pre>}
    {t.results.map((r, i) => <pre key={i}>{r}</pre>)}
  </details>;
});
