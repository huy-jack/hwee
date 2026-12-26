import { useRef } from "react";
import { call, attempt } from "./api.ts";
import { boxes } from "./boxes.ts";
import { Code } from "./colour.tsx";
import { Icon } from "./icons.tsx";
import { isNear, toBottom } from "./layout.tsx";
import { shortPath, store } from "./lib.ts";
import { changeRun, type Run, type ShellBlock } from "./log.ts";
import type { Code as Block } from "./markdown.tsx";
import { get, isCurrent, setView, toast, useView } from "./state.ts";
import { terminalPanel } from "./terminal.tsx";
import { blankOf, risksOf } from "./text.ts";
import { closeDialog, confirmDialog, openDialog, Small, Soft } from "./ui.tsx";

/** A Run button on each command that Claude gives you. It does the same as "!" and the command. */
export function RunButtons({ code }: { code: Block }) {
  const r = useView((v) => v.log.runs.find((r) => r.code === code)), control = useView((v) => v.session!.control);
  return r && <span className="runs">{(control === "full" || control === "resume") && <Parts r={r} />}</span>;
}
function Parts({ r }: { r: Run }) {
  const first = useRef(r.state).current, fresh = r.state !== first ? " fresh" : ""; // a run that ended while you look comes in softly
  if (r.why) return <><small title="The Run button cannot run this one.">{r.why}</small>{r.why !== "For your Mac" && <OpenInTerminal command={r.command} />}</>;
  if (r.wait) return <Small key="wait" className="copy wait" label="Starting…" disabled />;
  const edit = <Small label="Edit" sign="pencil" title="Put it in the message box" aria-label="Edit" onClick={() => editRun(r.command)} />; // on a phone only its icon has room after a run
  if (r.state === "running") return <><small className="wait">Running</small><ToTerminal id={r.id} command={r.command} /><StopShell key="stop" id={r.id} /></>;
  return <>
    {r.state && <button className={`copy ${r.state}${fresh}`} type="button" title="Show the output" onClick={() => document.querySelectorAll("#log > :not(.earlier)")[get().view!.log.blocks.findIndex((b) => b.key === r.shell)]?.scrollIntoView({ block: "center" })}><Icon name={r.state === "done" ? "check" : "no"} /><span>{r.state === "done" ? "Done" : "Failed"}</span></button>}
    {!blankOf(r.command) && <Small key={r.state ?? "run"} label={r.state ? "Run again" : "Run"} sign={r.state ? "reload" : "play"} onClick={() => askRun(r)} />}
    {edit}
  </>;
}
const StopShell = ({ id }: { id: string }) => <Small label="Stop" sign="stop" onClick={(e) => attempt(e.currentTarget, () => call(`/api/sessions/${get().view!.id}/stopshell`, { id }))} />;
/** It is typed there, and you press Enter. */
const OpenInTerminal = ({ command }: { command: string }) => <Small label="Open in terminal" sign="run" title="Types it in a terminal. You press Enter." onClick={() => terminalPanel(command)} />;
/** For one that takes longer than a command may take here, or that asks you something. A running program cannot move, so it starts again. */
const ToTerminal = ({ id, command }: { id: string; command: string }) => <Small label="Move to terminal" sign="run" onClick={() => confirmDialog("Move it to a terminal?", "The command stops here. A terminal opens with the command typed in, and it starts again from the beginning when you press Enter.", "Stop and move", () => attempt(null, async () => { await call(`/api/sessions/${get().view!.id}/stopshell`, { id }); terminalPanel(command); }))} />;
/** Under the output of a command that runs, and of one that took too long. */
export const ShellButtons = ({ b: { id, command, running } }: { b: ShellBlock }) => <div className="runs">{running ? <><small className="wait">Running</small><ToTerminal id={id} command={command} /><StopShell id={id} /></> : <OpenInTerminal command={command} />}</div>;
/** What the server writes when a command took too long. */
export const isTooLong = (b: ShellBlock) => !b.running && b.failed && /(?:^|\n)Stopped after 2 minutes\.$/.test(b.output ?? "");
/** Asks first when the command can do harm, or when a small screen hides a part of it. */
function askRun(r: Run) {
  const risks = risksOf(r.command), hidden = matchMedia("(max-width: 800px), (pointer: coarse)").matches && r.code.pre.scrollWidth > r.code.pre.clientWidth;
  if (!risks.length && !hidden && get().settings.run !== "always") return startRun(r);
  openDialog(<><h3>Run this command?</h3><Code className="whole" text={r.command} language="shellscript" />{risks.map((x) => <p key={x.says} className="risk">{x.says}</p>)}<Soft>{`It runs on the computer, in ${shortPath(get().view!.session!.cwd)}.`}</Soft>
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button className={risks.length ? "btn danger" : "btn primary"} type="button" onClick={() => { closeDialog(); startRun(r); }}>{risks.length ? `Run and ${risks[0].verb}` : "Run"}</button></div></>);
}
function startRun(r: Run) {
  const v = get().view!, near = isNear(), wait = (on: boolean) => { const now = get().view; if (now && isCurrent(v)) setView({ log: changeRun(now.log, r.code, { wait: on }) }); };
  wait(true);
  void attempt(null, async () => {
    try { await call(`/api/sessions/${v.id}/run`, { profile: v.session!.profile, mode: store.get("mode", "default"), command: r.command }); if (isCurrent(v) && near) toBottom(); }
    catch (e) { wait(false); throw e; }
  });
}
/** Puts the command in the message box, with "!" before it. The part to fill in is marked, so you can type over it. */
function editRun(command: string) {
  const box = boxes.session;
  if (!box) return;
  const { text } = box, put = () => {
    text.focus(); text.select();
    if (!document.execCommand("insertText", false, `! ${command}`)) { text.value = `! ${command}`; box.changed(); } // this way, undo brings back what was there
    const blank = blankOf(command), at = blank ? text.value.indexOf(blank) : text.value.length;
    text.setSelectionRange(at, at + blank.length);
  };
  if (box.isBusy()) toast("Remove the attached files first. A command cannot have files.");
  else if (text.value.trim()) confirmDialog("Replace what you wrote?", "The message box is not empty. The command takes its place.", "Replace", put);
  else put();
}
/** The cursor stays in the message box. Else the saved prompts above it hide, the button moves away from under the mouse, and your click is lost. */
export const keepCursor = (e: MouseEvent) => { if ((e.target as Element).closest?.("#log :is(button, summary)")) e.preventDefault(); };
