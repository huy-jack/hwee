import type { ChildProcess } from "node:child_process";
import { start } from "./contain.ts";
import { Output } from "./output.ts";
import { WINDOWS } from "./path.ts";
import { endTree, shellCommand } from "./windows.ts";

/* One command that you run with "!" or with a Run button: its output comes while it runs, and it ends after 2 minutes. */
export const LIMIT_MS = 120_000;
/** New output goes to the page this often, and no more than this at once: a command that writes without an end must not fill the line to your phone. */
const EVERY_MS = 150, AT_ONCE = 5_000;

export type Shell = { child: ChildProcess; /** What it wrote until now. */ output: () => string; /** Ends it, and what it started. `now`: Hwee ends right after this. */ stop: (now?: boolean) => void };
/** `part` gets the new output, `end` all of it and why it failed. An empty reason: it went well. */
export function runShell(command: string, o: { cwd: string; env: NodeJS.ProcessEnv; limitMs?: number }, on: { part: (text: string) => void; end: (output: string, reason: string) => void }): Shell {
  if (WINDOWS) return onWindows(command, o, on);
  // Errors go into the same pipe as the output, so both stay in the order in which the command wrote them. A second bash does that, so the line numbers in its errors are those of your command.
  const { child, limitGb } = start("bash", ["-c", 'exec bash -c "$0" 2>&1', command], { cwd: o.cwd, env: o.env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
  // Also what it started: it has its own process group.
  return follow(child, limitGb, o.limitMs, on, () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* it ended by itself */ } });
}
/** In Git Bash as Claude Code does it, and without that in PowerShell. */
function onWindows(command: string, o: { cwd: string; env: NodeJS.ProcessEnv; limitMs?: number }, on: Parameters<typeof runShell>[2]): Shell {
  const { file, args, bash } = shellCommand(command, o.env), { child, limitGb } = start(file, args, { cwd: o.cwd, env: o.env, stdio: ["ignore", "pipe", "pipe"] });
  let group = "", wanted: { now?: boolean } | null = null;
  // Its number can belong to another program once it ended. What it started can still run then.
  const end = () => { endTree(child.exitCode === null ? child.pid : undefined, { bash, group: group.match(/^(\d+)\r?\n/)?.[1], now: wanted?.now }); };
  // It says its number in the first milliseconds. A stop that comes before that waits for it.
  if (bash) child.stderr!.setEncoding("utf8").on("data", (d: string) => { const had = group.includes("\n"); group = (group + d).slice(0, 40); if (!had && group.includes("\n") && wanted) end(); });
  return follow(child, limitGb, o.limitMs, on, (now) => { wanted = { now }; if (!bash || group.includes("\n") || now) end(); }, !bash);
}
function follow(child: ChildProcess, limitGb: number, limitMs = LIMIT_MS, on: Parameters<typeof runShell>[2], end: (now?: boolean) => void, /** They come on a line of their own. */ errors = false): Shell {
  const all = new Output();
  let reason = "", fresh = "", stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (now?: boolean) => { stopped = true; end(now); };
  const tell = () => { timer = undefined; const text = fresh; fresh = ""; on.part(text.length > AT_ONCE ? `\n…\n${text.slice(-AT_ONCE)}`.toWellFormed() : text); };
  const hear = (d: string) => { all.add(d); fresh = (fresh + d).slice(-2 * AT_ONCE); timer ??= setTimeout(tell, EVERY_MS); };
  child.stdout!.setEncoding("utf8").on("data", hear);
  if (errors) child.stderr!.setEncoding("utf8").on("data", hear);
  const limit = setTimeout(() => { reason = "Stopped after 2 minutes."; stop(); }, limitMs);
  child.on("error", (e) => { reason = e.message; });
  child.on("close", (code, signal) => {
    clearTimeout(limit); clearTimeout(timer);
    if (code === 137 && limitGb) reason ||= `Exit code 137: it was stopped by force. Most likely memory ran out: this command can use ${limitGb} GB, and all sessions together have a limit too.`;
    else if (WINDOWS && stopped) reason ||= "Stopped."; // there is no signal there, only a number
    else if (code) reason ||= `Exit code ${code}`;
    else if (signal) reason ||= "Stopped.";
    on.end(all.text.trimEnd(), reason);
  });
  return { child, output: () => all.text, stop };
}
