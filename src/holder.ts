import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, slash } from "./path.ts";
import { promisify } from "node:util";
import { HttpError } from "./http.ts";
import { LINUX, OS } from "./paths.ts";
import { dirOf, type Profile } from "./profile.ts";
import { listPrograms } from "./windows.ts";

/** A program outside this dashboard that has a session open. */
export type Holder = { pid: number; /** "Claude Desktop". For a terminal: the program that it is in, empty when that is not known. */ app: string; terminal: boolean };
export const OTHER = "another program";

type Stat = { state: string; parent: number; /** When it started. A number that is given out again has a new one. */ start: string };
type Seen = Stat & { command: string; /** The start as a time. */ began: number };
export function parseStat(text: string): Stat {
  const f = text.slice(text.lastIndexOf(")") + 2).split(" "); // the name before it can hold anything, also ")"
  return { state: f[0], parent: Number(f[1]), start: f[19] };
}
/** One line for each process: number, parent, state, start in UTC, command. */
export function parsePs(text: string): Map<number, Seen> {
  const all = new Map<number, Seen>();
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\w{3} \w{3}\s+\d+ [\d:]{8} \d{4})\s+(.*)$/), began = m ? Date.parse(`${m[4]} UTC`) : NaN;
    if (m && !Number.isNaN(began)) all.set(Number(m[1]), { parent: Number(m[2]), state: m[3][0], start: String(began), began, command: m[5].trim() });
  }
  return whole(all);
}
/** Never take an empty list as "all of them ended". */
function whole<T extends Seen>(all: Map<number, T>): Map<number, T> { if (!all.has(process.pid)) throw new HttpError(500, "The list of programs on this computer could not be read."); return all; }
/** The same from Windows: number, parent, start in milliseconds, memory in KB, command. */
export function parseList(text: string): Map<number, Seen & { kb: number }> {
  return whole(new Map([...text.matchAll(/^(\d+) (\d+) (\d+) (\d+) (.*?)\r?$/gm)].map((m) => [Number(m[1]), { parent: Number(m[2]), state: "R", start: m[3], began: Number(m[3]), kb: Number(m[4]), command: m[5] }])));
}
const run = promisify(execFile);
let next: Promise<Map<number, Seen>> | null = null;
/** A Mac and Windows have no /proc. Everybody who asks in the same moment shares one look, and it is always newer than the question. */
export const psNow = (): Promise<Map<number, Seen>> => (next ??= new Promise((r) => setImmediate(r)).then(async () => {
  next = null;
  if (OS === "win32") return parseList(await listPrograms());
  const { stdout } = await run("/bin/ps", ["-axww", "-o", "pid=", "-o", "ppid=", "-o", "stat=", "-o", "lstart=", "-o", "command="], { env: { LC_ALL: "C", TZ: "UTC" }, timeout: 10_000, maxBuffer: 32_000_000 });
  return parsePs(stdout);
}));
/** Null: there is no such process. On a Mac and on Windows this throws when that is not known. */
const statOf = (pid: number): Promise<Stat | Seen | null> => (LINUX ? readFile(`/proc/${pid}/stat`, "utf8").then(parseStat, () => null) : psNow().then((all) => all.get(pid) ?? null));
const commandOf = (pid: number) => readFile(`/proc/${pid}/cmdline`, "utf8").then((t) => t.replaceAll("\0", " ").trim(), () => "");
/** Ended, also when its parent has not read that yet, or when its number belongs to a new process. When it is not known, it still runs: a second one on the same conversation would damage it. */
export async function isOver(pid: number, start?: string): Promise<boolean> {
  if (OS === "win32") { try { process.kill(pid, 0); if (start === undefined) return false; } catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") return true; } } // the whole list takes half a second there
  const now = await statOf(pid).catch(() => undefined);
  if (now === undefined) return false;
  return !now || now.state === "Z" || (start !== undefined && now.start !== start);
}
/** The command lines of its parents, the nearest first. */
async function parentsOf(pid: number): Promise<string[]> {
  const above: string[] = [], all = LINUX ? null : await psNow().catch(() => new Map<number, Seen>()), stat = (at: number) => (all ? all.get(at) : statOf(at));
  // Windows keeps the number of a parent that ended, and a newer program can have that number then.
  const up = async (at: number) => { const mine = await stat(at), above = mine?.parent ?? 0; return mine && OS === "win32" && !((all!.get(above)?.began ?? Infinity) <= (mine as Seen).began) ? 0 : above; };
  for (let at = await up(pid); at > 1 && above.length < 12; at = await up(at)) above.push(all ? slash(all.get(at)?.command ?? "") : await commandOf(at));
  return above;
}

const APPS: [RegExp, string][] = [[/^(\S*\/)?herdr\b/, "herdr"], [/^(\S*\/)?tmux\b/, "tmux"], [/^(\S*\/)?screen\b/i, "screen"], [/\/\.cursor-server\//, "Cursor"], [/\/\.vscode-server\/|\/code-server\//, "VS Code"],
  [/^\/.*\/Cursor\.app\//, "Cursor"], [/^\/.*\/Visual Studio Code[^/]*\.app\//, "VS Code"], [/^\/.*\/Terminal\.app\//, "Terminal"], [/^\/.*\/iTerm[^/]*\.app\//, "iTerm"], [/^\/.*\/Ghostty\.app\//i, "Ghostty"], [/^\/.*\/Warp\.app\//, "Warp"],
  [/\/Cursor\.exe\b/i, "Cursor"], [/\/Code( - Insiders)?\.exe\b/i, "VS Code"], [/\/WindowsTerminal\.exe\b/i, "Windows Terminal"], [/\/wezterm-gui\.exe\b/i, "WezTerm"], [/\/alacritty\.exe\b/i, "Alacritty"], [/\/warp\.exe\b/i, "Warp"]];
/** `above`: the command lines of its parents, the nearest first. */
export function nameHolder(entry: string, above: string[]): Omit<Holder, "pid"> {
  if (entry.startsWith("claude-desktop")) return { app: "Claude Desktop", terminal: false };
  if (entry === "claude-vscode") return { app: "VS Code", terminal: false };
  if (entry !== "cli") return { app: OTHER, terminal: false };
  for (const line of above) { const hit = APPS.find(([is]) => is.test(line)); if (hit) return { app: hit[1], terminal: true }; }
  return { app: "", terminal: true };
}

/** What Claude Code writes down about each of its processes. That file is its own and can change; then nothing is ended, and the name is "another program". */
type Note = { sessionId: string; procStart: string; startedAt: number; kind: string; entrypoint: string };
const noteOf = (profile: Profile, pid: number): Promise<Partial<Note> | null> => readFile(join(dirOf(profile), "sessions", `${pid}.json`), "utf8").then((t) => JSON.parse(t), () => null);
export async function holderOf(profile: Profile, pid: number): Promise<Holder> {
  const note = await noteOf(profile, pid), above = note?.entrypoint === "cli" ? await parentsOf(pid) : [];
  return { pid, ...nameHolder(note?.entrypoint ?? "", above) };
}

/**
 * Is this still the process that has the session open? Everything must match, so a number that now belongs to a new process is refused.
 * On Linux the note has the start of the process. On a Mac the form of that start is not known. There the process must be Claude, and older
 * than the note: a process that got the same number later began after the note was written.
 */
export const isHolder = (note: Partial<Note> | null, stat: Stat | Seen | null, id: string) => Boolean(note && stat && note.kind === "interactive" && note.sessionId === id
  && ("began" in stat ? typeof note.startedAt === "number" && stat.began <= note.startedAt && /claude/i.test(stat.command) : note.procStart === stat.start));
/**
 * Asks the program to end, as closing its window does, and waits. Claude Code saves the conversation first.
 * It is never forced: that could cut the last line of the conversation.
 */
export async function endHolder(profile: Profile, pid: number, id: string, seconds = 10): Promise<void> {
  // Windows has no way to ask a program in a terminal to end. It can only stop it at once.
  if (OS === "win32") throw new HttpError(409, "On Windows, Hwee cannot close this session without force, and that could damage the conversation. Close it where it is open: type /exit there. Then open it here.");
  const [note, stat] = await Promise.all([noteOf(profile, pid), statOf(pid).catch(() => null)]);
  if (!isHolder(note, stat, id)) throw new HttpError(409, "The program that had this session open has changed. Nothing was closed. Look at the session again.");
  try { process.kill(pid, "SIGTERM"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw new HttpError(409, "This program belongs to another user, so it cannot be closed from here."); }
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await isOver(pid, stat!.start)) return;
  throw new HttpError(504, `The program did not close within ${seconds} seconds. Nothing was opened here.`);
}
