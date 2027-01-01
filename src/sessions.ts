import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { open, stat } from "node:fs/promises";
import { delimiter, join, slash, WINDOWS } from "./path.ts";
import { promisify } from "node:util";
import type { Uses } from "./door.ts";
import { codexBin } from "./codex.ts";
import { codexHeader, codexName, codexPrompt } from "./codex-files.ts";
import { holderOf, type Holder } from "./holder.ts";
import { claudeEnv, dirOf, HOME, isCodex, nameOf, profileIds, type Profile } from "./profile.ts";
import { stopIn, type Stop } from "./stop.ts";
import { FILLER, findTranscript, parseLines, statusLine } from "./transcript.ts";
import { placesOf } from "./windows.ts";

const run = promisify(execFile);
/** Where Claude Code is. Its own installer uses the first place; npm and others put it somewhere in PATH. */
export function claudeBin(env = process.env): string | null {
  if (env.DASHBOARD_CLAUDE_BIN) return env.DASHBOARD_CLAUDE_BIN;
  // npm puts a script beside its folder there, and Node cannot start that one. The program is inside the folder.
  if (WINDOWS) return [`${HOME}/.local/bin/claude.exe`, ...placesOf(env).flatMap((d) => [join(d, "claude.exe"), join(d, "node_modules/@anthropic-ai/claude-code/bin/claude.exe")])].find((p) => existsSync(p)) ?? null;
  const runs = (path: string) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
  return [`${HOME}/.local/bin/claude`, ...(env.PATH ?? "").split(delimiter).filter(Boolean).map((d) => join(d, "claude")), `${HOME}/.claude/local/claude`, "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].find(runs) ?? null;
}
/** Asks Codex itself if this profile is logged in. It answers on the error output. */
export async function codexLogin(profile: Profile): Promise<{ ok: boolean; text: string }> {
  const bin = codexBin();
  if (!bin) return { ok: false, text: "Codex was not found on this computer." };
  try { const { stdout, stderr } = await run(bin, ["login", "status"], { env: claudeEnv(profile), cwd: HOME, timeout: 30_000 }); return { ok: true, text: (stdout + stderr).trim().split("\n").at(-1)! }; }
  catch (e) { return { ok: false, text: ((e as { stderr?: string }).stderr ?? "").trim().split("\n").at(-1) || (e as Error).message.split("\n")[0] }; }
}
export const LOGIN_HELP = "Put the key in the file env beside profiles.json, then restart the app.";

/** How far the dashboard may control a session. */
export type Control =
  | "full" // started or resumed here
  | "background" // may be stopped, then taken over
  | "view" // open in a terminal or in Desktop: a second process on it would corrupt the conversation, so that one must end first
  | "resume"; // not running

export type Session = {
  id: string;
  profile: Profile;
  title: string;
  cwd: string;
  control: Control;
  status: "needs-you" | "busy" | "idle" | "stopped";
  updatedAt: number;
  /** When Claude last wrote text to you. 0 means not known. */
  answeredAt: number;
  /** What it asks now. Only a session open here can say. */
  ask?: Ask;
  /** Where it stands, in one line. */
  line: string;
  /** Pull requests it opened or worked on. */
  prs: number[];
  /** The program that has it open. Only with "view", and not when it is a background session of another profile. */
  held?: Holder;
  /** It is open here and in this program too, so two processes write to one conversation. */
  also?: Holder;
  /** Why it cannot go on: its account refused the last answer. */
  stop?: Stop;
  /** A restart of the dashboard stopped its work. */
  halted?: true;
  /** What still runs in the background, by name. Claude goes on by itself when it ends. Only a session open here can say. */
  runs?: string[];
  /** The name under which its browsers are shared. Only between the two services: the page gets `browsing`. */
  browser?: string;
  /** Your own Chrome, when this session uses it. Only between the two services. */
  chrome?: Uses;
  /** When Claude last did a step in a browser. Only between the two services. */
  used?: number;
  /** The dashboard restarted at this time, and that closed its browser. */
  lost?: number;
  /** Claude has a browser open that you can see and use. */
  browsing?: true;
};
/** `whole` means `text` is the complete request, so it may be answered without opening the session. `options` means the same for a question: `text` and these are all of it, and one of them is the answer. */
export type Ask = { requestId: string; tool: string; text: string; whole: boolean; more: number; options?: Option[] };
export type Option = { label: string; description: string };

export type Running = { sessionId: string; pid?: number; id?: string; kind: string; name?: string; cwd: string; status?: string; state?: string; waitingFor?: string; startedAt: number; /** The profile it runs on. */ on?: Profile; held?: Holder };

export async function claude(profile: Profile, args: string[]): Promise<string> {
  if (isCodex(profile)) throw new Error(`The profile ${nameOf(profile)} uses Codex.`); // else Claude Code would use the normal login
  const bin = claudeBin();
  if (!bin) throw new Error("Claude Code was not found on this computer. Install it from https://claude.com/claude-code, then try again.");
  const { stdout } = await run(bin, args, { env: claudeEnv(profile), cwd: HOME, timeout: 30_000, maxBuffer: 8_000_000 });
  return stdout;
}

async function agents(profile: Profile): Promise<Running[]> {
  const all = (JSON.parse(await claude(profile, ["agents", "--json"])) as Running[]).map((s) => ({ ...s, cwd: slash(s.cwd ?? "") })).filter((s) => s.sessionId && !s.cwd.includes("/.claude-mem/"));
  return Promise.all(all.map(async (s) => ({ ...s, on: profile, ...(s.kind !== "background" && s.pid ? { held: await holderOf(profile, s.pid) } : {}) })));
}

const cache = new Map<Profile, { at: number; value: Promise<Running[]> }>();
/** What Claude Code says for one profile. One process answers for everybody who asks in the same moment. */
function agentsOf(profile: Profile, maxAge: number): Promise<Running[]> {
  const hit = cache.get(profile);
  if (hit && Date.now() - hit.at < maxAge) return hit.value;
  // Before the first login the folder is not there, and nothing can run in it.
  // Codex has no such list. It refuses a second program on one conversation by itself.
  const value = existsSync(dirOf(profile)) && !isCodex(profile) ? agents(profile).catch((e: Error) => { throw new Error(`${nameOf(profile)}: ${e.message.split("\n")[0]}`); }) : Promise.resolve([]);
  const entry = { at: Date.now(), value };
  cache.set(profile, entry);
  value.catch(() => { if (cache.get(profile) === entry) cache.delete(profile); });
  return value;
}

/** Which of the sessions belong to `profile`. `savedIn` says if a profile has the conversation. */
export async function belonging(profile: Profile, lists: [Profile, Running[]][], savedIn: (p: Profile, id: string) => Promise<boolean>): Promise<Running[]> {
  const others = lists.map(([p]) => p).filter((p) => p !== profile);
  const anywhereElse = async (id: string) => (await Promise.all(others.map((p) => savedIn(p, id)))).includes(true);
  return (await Promise.all(lists.flatMap(([p, list]) => list.map(async (s): Promise<Running[]> => {
    if (p === profile) return (await savedIn(profile, s.sessionId)) || !(await anywhereElse(s.sessionId)) ? [s] : [];
    return (await savedIn(profile, s.sessionId)) ? [{ ...s, kind: "interactive" }] : [];
  })))).flat();
}
/**
 * Running sessions of one profile. A session belongs to the profile that saves its conversation,
 * which is not always the one it runs on: Claude Desktop runs on the normal profile, but a project folder of it can be a
 * link into another one. Those are view only until you take them over. Without them they would look stopped, and
 * continuing one would put two processes on one conversation. So if the list of any profile fails, this fails.
 */
export async function listRunning(profile: Profile, maxAge = 3_000): Promise<Running[]> {
  dirOf(profile); // refuses one that is gone
  const lists = await Promise.all(profileIds().map(async (p): Promise<[Profile, Running[]]> => [p, await agentsOf(p, maxAge)]));
  return belonging(profile, lists, async (p, id) => (await findTranscript(p, id)) !== null);
}

export function runningToSession(profile: Profile, r: Running, saved?: Saved): Session {
  const background = r.kind === "background";
  return {
    id: r.sessionId,
    profile,
    title: saved?.name || saved?.made || r.name || r.sessionId.slice(0, 8), // the process can still have an old name, when another one renamed the conversation
    cwd: r.cwd,
    control: background ? "background" : "view",
    // Background sessions say "blocked", terminal sessions say "waiting".
    status: r.state === "blocked" || r.status === "waiting" ? "needs-you" : r.status === "busy" ? "busy" : "idle",
    updatedAt: saved?.mtime ?? r.startedAt,
    answeredAt: saved?.answeredAt ?? 0,
    line: r.status === "waiting" && r.waitingFor ? r.waitingFor : (saved?.line ?? ""),
    prs: saved?.prs ?? [],
    ...(saved?.stop && r.status !== "busy" ? { stop: saved.stop } : {}),
    ...(r.held ? { held: r.held } : {}),
  };
}

type Described = { title: string; /** Given with /rename. */ name: string; /** The name that Claude made. The title is the first of: `name`, `made`, your last message. */ made: string; cwd: string; answeredAt: number; line: string; prs: number[]; stop?: Stop };
export type Saved = Described & { mtime: number };

export async function describe(path: string): Promise<Described> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const span = Math.min(size, 200_000);
    const buffer = Buffer.alloc(span);
    await file.read(buffer, 0, span, size - span);
    let custom = "", auto = "", prompt = "", cwd = "", answeredAt = 0, line = "";
    const prs = new Set<number>();
    const lines = parseLines(buffer.toString("utf8")), stop = stopIn(lines);
    for (const l of lines) {
      if (l.type === "custom-title") custom = l.customTitle ?? custom;
      if (l.type === "ai-title") auto = l.aiTitle ?? auto;
      if (l.type === "last-prompt") prompt = l.lastPrompt ?? prompt;
      if (typeof l.cwd === "string") cwd = slash(l.cwd);
      if (l.type === "pr-link" && Number.isInteger(l.prNumber)) prs.add(l.prNumber);
      const text = l.type === "assistant" && !l.isSidechain && Array.isArray(l.message?.content) ? l.message.content.findLast((b: any) => b.type === "text" && b.text?.trim() && b.text !== FILLER) : undefined;
      if (text) { answeredAt = Date.parse(l.timestamp) || answeredAt; line = statusLine(text.text) || line; }
    }
    if (!cwd && size > span) cwd = (await codexHeader(path))?.cwd ?? "";
    if (!cwd && size > span) { // the first request alone can be longer than the part read above
      const head = Buffer.alloc(64_000);
      const { bytesRead } = await file.read(head, 0, head.length, 0);
      cwd = slash(parseLines(head.toString("utf8", 0, bytesRead)).find((l) => typeof l.cwd === "string")?.cwd ?? "");
    }
    custom ||= await codexName(path); prompt ||= await codexPrompt(path);
    return { title: (custom || auto || prompt).slice(0, 120), name: custom.slice(0, 120), made: auto.slice(0, 120), cwd, answeredAt, line, prs: [...prs], ...(stop && { stop }) };
  } finally {
    await file.close();
  }
}

const described = new Map<string, { size: number; saved: Saved }>();
/** Reads a conversation again only after it changed. Two lines can have the same time, above all on Windows, so its size counts too. */
export async function saved(path: string, mtime: number, size: number): Promise<Saved> {
  let hit = described.get(path);
  if (hit?.saved.mtime !== mtime || hit.size !== size) described.set(path, (hit = { size, saved: { mtime, ...(await describe(path)) } }));
  const saved = hit.saved, name = await codexName(path); // it is in another file, so a new name does not change this one
  return name && name !== saved.name ? { ...saved, name, title: name.slice(0, 120) } : saved;
}

/** The saved conversation of a session, when there is one already. */
export async function savedOf(profile: Profile, id: string): Promise<Saved | undefined> {
  const path = await findTranscript(profile, id);
  if (!path) return undefined;
  const { mtimeMs, size } = await stat(path);
  return saved(path, mtimeMs, size);
}
export type Names = Pick<Described, "name" | "made">;
/** The name given with /rename, in the dashboard or in a terminal, and the one that Claude made. Empty when there is none. */
export async function savedNames(profile: Profile, id: string): Promise<Names> { const { name = "", made = "" } = (await savedOf(profile, id)) ?? {}; return { name, made }; }
