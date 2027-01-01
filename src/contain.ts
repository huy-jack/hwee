import { execFile, spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { freemem } from "node:os";
import { promisify } from "node:util";
import { LINUX, OS } from "./paths.ts";
import { DIR, readState } from "./state.ts";

/*
 * Each session runs in its own memory group (a systemd scope). When one session takes too
 * much, its largest process ends. The dashboard and the other sessions are in other groups, so they go on.
 * There is no MemoryHigh (a limit that only slows down): tried on 23 December 2026, a test that needed too much then
 * hung without an end and without a message. With MemoryMax alone it ended in a second.
 * A Mac and Windows have no such groups, so there every session runs without a limit.
 */
const run = promisify(execFile);
// The port and the state folder are in the name: a second copy of this app must never end the sessions of the first one.
const NAME = `dashboard-${process.env.DASHBOARD_PORT ?? 5197}-${createHash("sha256").update(DIR).digest("hex").slice(0, 6)}-`;
/** What runs in the group. Each service ends only the groups of its own kind: a restart of the sessions leaves your terminals alone. */
export type Kind = "session" | "terminal";
/** All sessions together. Its limit is in units/dashboard.slice. */
const SLICE = "dashboard.slice";
/** In GB, for each session. 0 is no limit. */
export const SESSION_MEMORY = [0, 4, 6, 8, 12];
/** The page service writes the settings, so here the file is read again for each session. */
function limitNow(): number { const { sessionMemory: gb } = readState<{ sessionMemory: number }>("settings.json", { sessionMemory: 6 }); return SESSION_MEMORY.includes(gb) ? gb : 6; }
/** systemd gives this number only to the process it started itself, so a test copy inside a session does not count. */
const SERVICE = process.env.SYSTEMD_EXEC_PID === String(process.pid) ? (readFileSync("/proc/self/cgroup", "utf8").trim().match(/[^/]+\.service$/)?.[0] ?? "") : "";
/** Linux ends the highest number first when the whole computer has no memory left. The service itself has 100. */
const KILL_FIRST = "300";
const SWAP_MB = 1024;
let ready = false;

/** Ends what an earlier start left, so no two processes work on one conversation. Must finish before sessions open again. */
export async function prepareGroups(kind: Kind = "session"): Promise<void> {
  if (process.env.DASHBOARD_NO_GROUPS || !LINUX) return;
  try {
    await run("systemctl", ["--user", "stop", `${NAME}${kind}-*.scope`], { timeout: 30_000 });
    await run(...inGroup("true", [], 1, undefined, kind), { timeout: 10_000 });
    ready = true;
  } catch (e) { console.error(`Sessions run without a memory limit: ${(e as Error).message.split("\n")[0]}`); }
}
/** The command that starts a program inside its own group. systemd-run and choom replace themselves, so the process id, the pipes and signals stay those of the program. */
export function inGroup(command: string, args: string[], limitGb: number, name = randomBytes(6).toString("hex"), kind: Kind = "session"): [string, string[]] {
  return ["systemd-run", [
    "--user", "--scope", "--quiet", "--collect", "--expand-environment=no", `--description=${kind === "terminal" ? "A terminal of Hwee" : "A dashboard session"}`, `--slice=${SLICE}`, `--unit=${NAME}${kind}-${name}`,
    "-p", `MemoryMax=${limitGb}G`, "-p", `MemorySwapMax=${SWAP_MB}M`,
    "-p", "OOMPolicy=continue", "-p", "TimeoutStopSec=10", // one process ends, not the session
    // Stops with the service, but after it: it first saves which sessions were open and busy.
    ...(SERVICE ? ["-p", `PartOf=${SERVICE}`, "-p", `Before=${SERVICE}`] : []),
    "--", "choom", "-n", KILL_FIRST, "--", command, ...args]];
}
/** Ends all that still runs in a group, also what was started with nohup: nothing on the page shows it any more. */
export const endGroup = (name: string, kind: Kind): void => void run("systemctl", ["--user", "stop", `${NAME}${kind}-${name}.scope`], { timeout: 30_000 }).catch(() => {}); // most often it is gone with its last program
/** The limit for a program that starts now. 0: none. */
export const groupLimit = (): number => (ready ? limitNow() : 0);
export function start(command: string, args: string[], o: { cwd?: string; env: NodeJS.ProcessEnv; stdio: StdioOptions; signal?: AbortSignal; detached?: boolean }): { child: ChildProcess; /** 0 is no limit. */ limitGb: number } {
  const limitGb = groupLimit(), [c, a] = limitGb ? inGroup(command, args, limitGb) : [command, args];
  return { child: spawn(c, a, { ...o, windowsHide: true }), limitGb }; // else a black window opens on Windows
}

export type GroupState = { mb: number; /** How many processes Linux ended here, for any reason: this group was full, all sessions together were, or the computer. */ ended: number; /** How often this group itself was full. */ full: number };
/** Null when the process is not in a group of its own, or is gone. */
export function groupState(pid: number | undefined): GroupState | null {
  try {
    const path = readFileSync(`/proc/${pid}/cgroup`, "utf8").trim().slice(3);
    if (!path.includes(`/${NAME}`)) return null;
    const read = (name: string) => readFileSync(`/sys/fs/cgroup${path}/${name}`, "utf8"), field = (text: string, key: string) => Number(text.match(new RegExp(`^${key} (\\d+)$`, "m"))?.[1] ?? 0);
    // Files that Linux keeps in memory are left out: it gives them back when somebody needs the room.
    const events = read("memory.events");
    return { mb: Math.round((field(read("memory.stat"), "anon") + Number(read("memory.swap.current"))) / 1_048_576), ended: field(events, "oom_kill"), full: field(events, "oom") };
  } catch { return null; }
}

/** What the conversation says when Linux ended a command there. */
export const endedText = (own: boolean, limitGb: number) => `A command of this session was stopped, because ${own ? `the session used all of its ${limitGb} GB of memory` : "all sessions together used too much memory. This one was not over its own limit"}. Claude goes on.`;

/** Under 15% free, as in health.ts. Read here directly, so the session service does not load that file: each change in it would then stop your sessions at an update. */
export function isTight(meminfo: string): boolean {
  const kb = (key: string) => Number(meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, "m"))?.[1] ?? 0), total = kb("MemTotal");
  return total > 0 && kb("MemAvailable") / total < 0.15;
}
/** The same for a Mac, as macOS itself judges it: 4 is critical. When it does not answer, nothing waits. */
const isMacTight = () => run("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"], { env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/usr/sbin` }, timeout: 5_000 }).then((r) => Number(r.stdout) >= 4, () => false);
/** Windows is often over 85% full and still works well, so here it is an amount: two sessions have room in 1 GB. */
const isWindowsTight = () => freemem() < 1_073_741_824;
let holds = false;
/** Sessions wait for memory at this moment. */
export const isWaiting = () => holds;
/** Waits while the computer has almost no memory. Your own click still opens a session. */
export async function room(): Promise<void> {
  const tight = async () => readState("settings.json", { guard: true }).guard !== false && (LINUX ? isTight(readFileSync("/proc/meminfo", "utf8")) : OS === "win32" ? isWindowsTight() : await isMacTight());
  if ((holds = await tight())) console.error("Almost no memory is free, so the other sessions wait before they open again.");
  while (holds) { await new Promise((r) => setTimeout(r, 5_000)); holds = await tight(); }
}
