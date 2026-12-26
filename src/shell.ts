import type { ChildProcess } from "node:child_process";
import { start } from "./contain.ts";
import { Output } from "./output.ts";

/* One command that you run with "!" or with a Run button: its output comes while it runs, and it ends after 2 minutes. */
export const LIMIT_MS = 120_000;
/** New output goes to the page this often, and no more than this at once: a command that writes without an end must not fill the line to your phone. */
const EVERY_MS = 150, AT_ONCE = 5_000;

/** Also what it started: it has its own process group. */
export function killGroup(child: ChildProcess): void {
  try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* it ended by itself */ }
}

export type Shell = { child: ChildProcess; /** What it wrote until now. */ output: () => string };
/** `part` gets the new output, `end` all of it and why it failed. An empty reason: it went well. */
export function runShell(command: string, o: { cwd: string; env: NodeJS.ProcessEnv; limitMs?: number }, on: { part: (text: string) => void; end: (output: string, reason: string) => void }): Shell {
  // Errors go into the same pipe as the output, so both stay in the order in which the command wrote them. A second bash does that, so the line numbers in its errors are those of your command.
  const { child, limitGb } = start("bash", ["-c", 'exec bash -c "$0" 2>&1', command], { cwd: o.cwd, env: o.env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
  const all = new Output();
  let reason = "", fresh = "", timer: ReturnType<typeof setTimeout> | undefined;
  const tell = () => { timer = undefined; const text = fresh; fresh = ""; on.part(text.length > AT_ONCE ? `\n…\n${text.slice(-AT_ONCE)}`.toWellFormed() : text); };
  child.stdout!.setEncoding("utf8").on("data", (d: string) => { all.add(d); fresh = (fresh + d).slice(-2 * AT_ONCE); timer ??= setTimeout(tell, EVERY_MS); });
  const limit = setTimeout(() => { reason = "Stopped after 2 minutes."; killGroup(child); }, o.limitMs ?? LIMIT_MS);
  child.on("error", (e) => { reason = e.message; });
  child.on("close", (code, signal) => {
    clearTimeout(limit); clearTimeout(timer);
    if (code === 137 && limitGb) reason ||= `Exit code 137: it was stopped by force. Most likely memory ran out: this command can use ${limitGb} GB, and all sessions together have a limit too.`;
    else if (code) reason ||= `Exit code ${code}`;
    else if (signal) reason ||= "Stopped.";
    on.end(all.text.trimEnd(), reason);
  });
  return { child, output: () => all.text };
}
