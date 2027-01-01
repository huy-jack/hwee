import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { appOf, endThere, takeOver } from "./actions.tsx";
import { AskCard, HaltedCard } from "./asks.tsx";
import { answeredIn, attempt, call, outgoing } from "./api.ts";
import { boxes } from "./boxes.ts";
import { EffortPick, MessageBox, ModelPick, ModePick, useModels } from "./compose.tsx";
import { draftOf, Editing, savedEdit, sendEdit, type Sent } from "./edit.tsx";
import { Icon } from "./icons.tsx";
import { isNear, toBottom } from "./layout.tsx";
import { filesOf } from "./kept.ts";
import { modelName, store } from "./lib.ts";
import { askFirst, isOnWay, MoveCard, StopCard } from "./moves.tsx";
import { contextPanel } from "./panels.tsx";
import { giveBack } from "./prompt.tsx";
import { sendOnce, wentOut } from "./send.ts";
import { get, isCurrent, listed, setView, toast, useApp, useView } from "./state.ts";
import type { Meter } from "./types.ts";

/** Under the conversation: what waits for you, then the message box. */
export function Foot() {
  const v = get().view!, [open, setOpen] = useState(() => Boolean(store.get(draftOf(v.id), "") || filesOf(draftOf(v.id)).length));
  const halted = useView((v) => v.halted), pending = useView((v) => v.pending), control = useView((v) => v.session?.control), onWay = useView((v) => isOnWay(v.move)), also = useApp((x) => x.sessions.find((s) => s.id === v.id)?.also);
  const place = (yes: boolean) => { if (yes === open) return; const near = isNear(); flushSync(() => setOpen(yes)); if (near) toBottom(); };
  return <div id="foot" className={open ? "open" : undefined}>
    {halted && <HaltedCard of={halted} id={v.id} />}
    <MoveCard />
    {!onWay && <StopCard />}
    {pending.map((p) => <AskCard key={p.requestId} p={p} id={v.id} />)}
    {also && <div className="box locked also"><p>{`This conversation is open in ${appOf(also)} too. Two programs that write to it can mix it up.`}</p><button className="btn" type="button" onClick={() => endThere({ ...get().view!.session!, also }, also)}>Close it there</button></div>}
    {control === "view" || control === "background" ? <TakeOver /> : control && !onWay && <Message place={place} full={control === "full"} />}
  </div>;
}
/** It is open in another program. That one must end first: two on one conversation would mix it up. */
function TakeOver() {
  const s = useView((v) => v.session)!, background = s.control === "background";
  if (!background && !s.held) return <div className="box locked"><p>View only. This session is open in another program. Close it there, then you can continue it here.</p></div>;
  return <div className="box locked"><p>{background ? "This session runs in the background. Take it over to reply." : `This session is open in ${appOf(s.held)}. Take it over to reply.`}</p>{s.held && <button className="btn" type="button" onClick={() => endThere(s, s.held!)}>Close it there</button>}<button className="btn primary" type="button" onClick={(e) => takeOver(s, e.currentTarget)}>Take over</button></div>;
}

/** `full`: Claude runs here. Else the session is stopped, and your message starts it again. */
function Message({ place, full }: { place: (open: boolean) => void; full: boolean }) {
  const v = get().view!, form = useRef<HTMLSpanElement>(null);
  const cwd = useView((v) => v.session!.cwd), busy = useView((v) => v.session!.status) === "busy" && full, modelNow = useView((v) => v.meter?.model), hint = useView((v) => (full && v.session!.status === "idle" && !v.edit ? v.suggestion : "")), edit = useView((v) => v.edit);
  const mode = useChoice("mode"), model = useChoice("model"), effort = useChoice("effort"), { models, efforts } = useModels(model.value, full ? cwd : null, v.session!.profile); // asking for them starts Claude Code
  const codex = get().profiles.find((p) => p.id === v.session!.profile)?.agent === "codex";
  const pickMode = (m: string) => { store.set("mode", m); if (full) void mode.pick(m); else setView({ mode: m }); };
  const deliver = (steer = false) => attempt(form.current!.querySelector<HTMLButtonElement>("[type=submit]"), async () => {
    const { profile } = get(), { value: text } = boxes.session!.text, draft = draftOf(v.id), files = [...filesOf(draft)], what = { ...outgoing(text, files), ...(steer && { steer: true }) }, message = { profile, mode: mode.value, ...what };
    if (edit) return sendEdit(v, edit, message, text, files);
    await sendOnce(draft, `/api/sessions/${v.id}/message`, message, what);
    wentOut(draft, text, files);
    if (!isCurrent(v)) return;
    setView({ suggestion: "" }); answeredIn(v.id); toBottom();
  });
  const submit = () => { askFirst(listed(get().view!), () => deliver()); };
  /** Stop means stop: what waits does not start after it. It comes back, so you can change it or send it again. */
  const stop = (e: React.MouseEvent<HTMLButtonElement>) => attempt(e.currentTarget, async () => {
    const { back = [] } = await call<{ /** Not there from an older session service, which goes on through an update. */ back?: Sent[] }>(`/api/sessions/${v.id}/interrupt`, { back: true });
    giveBack(v, back);
    if (back.length) toast(`Stopped. Your waiting ${back.length > 1 ? "messages are" : "message is"} back in the message box${savedEdit(v.id) ? " after this edit" : ""}.`);
  });
  return <>{edit && <Editing uuid={edit} />}<MessageBox name="session" draft={() => draftOf(v.id)} placeholder={!full ? "Continue this session" : busy ? "Write the next message" : codex ? "Message Codex" : "Message Claude"} hint={hint} label="Message, / for commands, @ for files, ! for a shell command" where={() => [cwd]} fit={`${busy} ${full} ${cwd} ${edit}`} saved
    onFocus={() => place(true)} shrink={() => { if (boxes.session?.isEmpty()) place(false); }} submit={submit}
    mode={{ ...mode, pick: pickMode }} earlier={async () => (await call<{ prompts: string[] }>(`/api/sessions/${v.id}/prompts?profile=${get().profile}`)).prompts}
    picks={<>
      {full && <ModelPick {...model} models={models} usual={modelName(modelNow) || undefined} />}
      <ModePick {...mode} pick={pickMode} />
      {full && <EffortPick {...effort} efforts={efforts} first="Effort" fixed={!codex} />}
    </>}
    act={(shell) => <span ref={form} id="act" className="act">
      {busy && codex && !edit && !shell && <button className="btn steer" type="button" title="Send guidance without stopping this turn" onClick={() => deliver(true)}>Steer</button>}
      {busy && <button className="send stop" type="button" aria-label="Stop" title="Stop (Ctrl C)" onClick={stop}><Icon name="stop" /></button>}
      <Send label={shell ? "Run" : busy && !edit ? "Queue" : "Send"} shell={shell} />
    </span>}
    below={<Stats />} /></>;
}
const Send = ({ label, shell }: { label: string; shell: boolean }) => <button className={shell ? "send run" : "send"} type="submit" aria-label={label} title={label}>{shell ? "Run" : <Icon name="up" />}</button>;
/** Shows your new choice at once, locked until Claude Code has it. The old one comes back when that fails. */
function useChoice(key: "mode" | "model" | "effort") {
  const [waits, setWaits] = useState<string | null>(null), saved = useView((v) => v[key]), v = get().view!;
  const pick = async (value: string) => {
    setWaits(value);
    await attempt(null, async () => { await call(`/api/sessions/${v.id}/${key}`, { [key]: value }); if (isCurrent(v)) setView({ [key]: value }); });
    setWaits(null);
  };
  return { value: waits ?? saved, disabled: waits !== null, pick };
}

function Stats() {
  const m = useView((v) => v.meter), warnAt = useApp((s) => s.settings.warnAt);
  return <div className="stats">{m && <Meters m={m} warnAt={warnAt || 80} />}</div>;
}
function Meters({ m: { cost, context, fiveHour, sevenDay }, warnAt }: { m: Meter; warnAt: number }) {
  const level = (n: number, warn: number, bad: number) => (n >= bad ? "bad" : n >= warn ? "warn" : undefined);
  const said = (name: string, l: Meter["fiveHour"]) => l && `${name} limit: ${Math.round(l.used)}% used${l.resets ? `, resets ${new Date(l.resets).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}.`;
  const plan = [said("5-hour", fiveHour), said("7-day", sevenDay)].filter(Boolean).join(" "), tell = () => toast(plan);
  return <>
    {cost !== null && <span title="What this session would cost at API prices. Your subscription covers it."><b>{`$${cost.toFixed(2)}`}</b></span>}
    {context !== null && <Gauge unit="ctx" used={context} level={level(context, 70, 90)} title="Context used" fn={contextPanel} />}
    {fiveHour && <Gauge unit="5h" used={fiveHour.used} level={level(fiveHour.used, warnAt, 95)} title={plan} fn={tell} />}
    {sevenDay && <Gauge unit="7d" used={sevenDay.used} level={level(sevenDay.used, 80, 95)} title={plan} fn={tell} />}
  </>;
}
function Gauge({ unit, used, level, title, fn }: { unit: string; used: number; level?: string; title: string; fn: () => void }) {
  return <button type="button" className={level} title={title} onClick={fn}><small>{unit}</small><span className="gauge" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(3, used))}%` }} /></span><b>{`${Math.round(used)}%`}</b></button>;
}
