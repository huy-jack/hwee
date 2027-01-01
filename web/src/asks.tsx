import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { answeredIn, attempt, call, refreshList } from "./api.ts";
import { browserPanel, freeBrowser, takeBrowser } from "./browser.tsx";
import { Code, Coloured, useColours } from "./colour.tsx";
import { answeredOne, AskHint } from "./first.tsx";
import { DONE, handoffOf, siteOf, SKIP } from "./handoff.ts";
import { KEY, shortPath, toolName } from "./lib.ts";
import { askMoved, sawAll } from "./shortcuts.tsx";
import { Icon } from "./icons.tsx";
import { isNear, toBottom } from "./layout.tsx";
import { Markdown } from "./markdown.tsx";
import { toast, useApp } from "./state.ts";
import { languageOf, signedLines } from "./syntax.ts";
import type { Ask, Halted, Pending, Session } from "./types.ts";
import { closeDialog, panel, Soft } from "./ui.tsx";

export function DiffView({ diff, path }: { diff: string; path: string }) {
  const lines = useMemo(() => signedLines(diff), [diff]), signs = useMemo(() => diff.split("\n").map((l) => l.slice(0, 1)), [diff]), { node, parts } = useColours(lines, languageOf(path));
  return <pre className="diff" ref={node}>{lines.map((l, i) => <span key={i} className={l.kind || undefined}>{signs[i]}<Coloured text={l.text} parts={parts?.[i]} />{"\n"}</span>)}</pre>;
}
type Answer = { decision: "allow" | "deny" | "always"; reason?: string; answers?: Record<string, string> };
type Reply = (button: HTMLButtonElement, answer: Answer) => void;
/** `after` runs when the answer is in, or when somebody else already answered. */
export function AskCard({ p, id, after }: { p: Pending; id: string; after?: () => Promise<void> }) {
  const reason = useRef<HTMLInputElement>(null), /** Claude has the answer to this one. The card stays until the session says so, and a second press must not send it again. */ answered = useRef("");
  useLayoutEffect(() => { askMoved(); return askMoved; }, []);
  const reply: Reply = (button, answer) => void attempt(button, async () => { if (answered.current === p.requestId) return; try { await call(`/api/sessions/${id}/answer`, { requestId: p.requestId, ...answer }); answered.current = p.requestId; if (p.tool !== "AskUserQuestion") answeredOne(); if (!after) answeredIn(id); } finally { await after?.(); } });
  if (p.tool === "AskUserQuestion") return <QuestionCard id={p.requestId} of={id} questions={p.input.questions as Question[]} reply={reply} folds={!after} />;
  const i = p.input as { command?: string; plan?: string; description?: string; file_path?: string };
  return <section className="ask" data-request={p.requestId}><h3>{`Allow ${toolName(p.tool)}?`}</h3>{i.file_path && <p>{shortPath(i.file_path)}</p>}{i.description && <p>{i.description}</p>}
    {p.diff ? <DiffView diff={p.diff} path={i.file_path ?? ""} /> : i.plan ? <Markdown text={i.plan} /> : <Code text={i.command ?? JSON.stringify(i, null, 2)} language={i.command ? "shellscript" : "json"} />}
    <AskHint allow="Allow once" />
    <input ref={reason} placeholder="Reason, if you deny (optional)" aria-label="Reason for denying" />
    <div className="actions"><button className="btn bad" title={`Deny (${KEY}Backspace)`} onClick={(e) => reply(e.currentTarget, { decision: "deny", reason: reason.current!.value })}>Deny</button><button className="btn primary" title={`Allow once (${KEY}Enter)`} onClick={(e) => { if (sawAll(e.currentTarget)) reply(e.currentTarget, { decision: "allow" }); }}>Allow once</button></div>
    {p.always.length > 0 && <button className="btn wide" onClick={(e) => reply(e.currentTarget, { decision: "always" })}>Always allow in this session<small>{p.always.join("\n")}</small></button>}
  </section>;
}
type Question = { question: string; multiSelect?: boolean; options: { label: string; description: string }[] };
function QuestionCard({ id, of, questions, reply, folds }: { id: string; /** The session. */ of: string; questions: Question[]; reply: Reply; /** It lies over the conversation, so it can make room for it. */ folds: boolean }) {
  const [folded, setFolded] = useState(false), fold = () => { const near = isNear(); flushSync(() => setFolded(!folded)); if (near) toBottom(); };
  const send = useRef<HTMLButtonElement>(null), browsing = useApp((s) => s.view?.id === of && s.sessions.some((x) => x.id === of && x.browsing));
  /** Your answer means that Claude goes on, so it gets the browser back first. */
  const answer: Reply = async (button, a) => { if (await attempt(button, () => freeBrowser(of))) reply(button, a); };
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const answers = Object.fromEntries(questions.map((q, n) => [q.question, String(data.get(`other${n}`)).trim() || data.getAll(`q${n}`).join(", ")]));
    const open = questions.findIndex((q) => !answers[q.question]);
    if (open >= 0) { e.currentTarget.querySelectorAll("fieldset")[open].querySelector("input")!.focus(); return toast("Answer every question, or press Skip."); }
    void answer(send.current!, { decision: "allow", answers });
  };
  const [own, setOwn] = useState(false), drives = useApp((s) => s.drives === of), asked = folds && !own ? handoffOf({ tool: "AskUserQuestion", input: { questions } }) : "", site = siteOf(asked), handoff = browsing || site ? asked : "";
  if (site) return <section className="ask handoff" data-request={id}><p className="who"><Icon name="web" />Claude waits for you in your own Chrome</p>
    <h4>{`Allow ${site}?`}</h4><p>A small window asks you there. Your yes in it is enough.</p>
    <div className="actions"><button className="copy" type="button" onClick={() => setOwn(true)}>Write an answer</button><button className="btn" type="button" onClick={(e) => void answer(e.currentTarget, { decision: "allow", answers: { [handoff]: SKIP } })}>{SKIP}</button><button className="btn primary" type="button" onClick={(e) => void answer(e.currentTarget, { decision: "allow", answers: { [handoff]: DONE } })}>{DONE}</button></div>
  </section>;
  // Claude waits for you in its browser. The panel says the same, and answers for you when you are done.
  if (handoff) return <section className="ask handoff" data-request={id}><p className="who"><Icon name="web" />{drives ? "You have the browser. Claude waits." : "Claude waits for you in its browser"}</p>
    {!drives && <><h4>{handoff}</h4><div className="actions"><button className="copy" type="button" onClick={() => setOwn(true)}>Write an answer</button><button className="btn" type="button" onClick={(e) => void answer(e.currentTarget, { decision: "allow", answers: { [handoff]: SKIP } })}>{SKIP}</button><button className="btn primary" type="button" onClick={takeBrowser}>Take control</button></div></>}
  </section>;
  return <form className={folded ? "ask shut" : "ask"} data-request={id} onSubmit={submit}>
    {folds && <button className="fold" type="button" aria-expanded={!folded} title={folded ? "Show the question" : "Hide the question, to read the conversation"} onClick={fold}><span>{folded ? <><b>Claude asks:</b> {questions[0].question}</> : "Claude asks"}</span>{folded ? "Show" : "Hide"}<Icon name="down" /></button>}
    {browsing && <button className="btn tobrowser" type="button" onClick={browserPanel}><Icon name="web" />Open Claude's browser</button>}
    {questions.map((q, n) => <fieldset key={n}><legend>{q.question}</legend>
      {q.options.map((o) => <label key={o.label} className="choice"><input type={q.multiSelect ? "checkbox" : "radio"} name={`q${n}`} value={o.label} /><span>{o.label}<small>{o.description}</small></span></label>)}
      <input name={`other${n}`} placeholder="Or write your own answer" aria-label={`Own answer: ${q.question}`} /></fieldset>)}
    <div className="actions"><button className="btn" type="button" onClick={(e) => void answer(e.currentTarget, { decision: "deny", reason: "The user skipped the question." })}>Skip</button><button ref={send} className="btn primary" type="submit">Send answers</button></div>
  </form>;
}
/** The full request over the list, so you can answer it and stay here. */
export async function askPanel(s: Session): Promise<void> {
  const { pending } = await call<{ pending: Pending[] }>(`/api/sessions/${s.id}/pending`);
  if (!pending.length) { closeDialog(); void refreshList(); return; }
  panel(s.title, <><a className="soft toit" href={`#/s/${s.profile}/${s.id}`}>Open the session</a><AskCard key={pending[0].requestId} p={pending[0]} id={s.id} after={() => askPanel(s)} /></>);
}

/** Claude goes on only when you say so: a command can have run before the restart. */
export function HaltedButtons({ id, ready = () => true }: { id: string; ready?: () => boolean }) {
  const act = (what: "leave" | "continue") => (e: React.MouseEvent<HTMLButtonElement>) => { if (ready()) void attempt(e.currentTarget, async () => { try { await call(`/api/sessions/${id}/${what}`, {}); answeredIn(id); } finally { await refreshList(); } }); };
  return <><button className="btn" type="button" onClick={act("leave")}>Not now</button><button className="btn primary" type="button" onClick={act("continue")}>Continue</button></>;
}
export function HaltedCard({ of: { unsent, codex }, id }: { of: NonNullable<Halted>; id: string }) {
  return <section className="ask"><h3>Stopped by a restart</h3><p>{codex ? "Codex disconnected. Continue asks it to check what finished before resuming. Commands are never replayed automatically." : "Hwee restarted while Claude was working. With Continue, Claude first checks what is done, then goes on."}</p>
    {unsent.length > 0 && <><Soft>Continue also sends your waiting messages:</Soft><pre>{unsent.join("\n\n")}</pre></>}
    <div className="actions"><HaltedButtons id={id} /></div></section>;
}

const ASKS: Record<string, string> = { Bash: "Asks to run a command", PowerShell: "Asks to run a command", Edit: "Asks to edit a file", Write: "Asks to write a file", ExitPlanMode: "Has a plan for you to approve", AskUserQuestion: "Has a question" };
export const askLine = (ask: Ask) => `${ASKS[ask.tool] ?? `Asks to use ${toolName(ask.tool)}`}${ask.more ? `, and ${ask.more} more` : ""}`;
