import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, realpathSync, resolve, same } from "./path.ts";
import { DIR, full, HOME } from "./paths.ts";

export { FILES_DIR, HOME } from "./paths.ts";

/*
 * A profile is one login of Claude Code or Codex with its own folder. They are in profiles.json. The page service writes that file
 * (src/profiles.ts), and both services read it again when it changed, so a new profile needs no restart.
 */

/** The id of a profile. It is in addresses, in file names and in every saved setting, so it never changes. */
export type Profile = string;
export const COLOURS = ["pink", "teal", "blue", "orange", "purple", "green"] as const;
export type Colour = (typeof COLOURS)[number];
export type ProfileInfo = {
  id: Profile; name: string;
  /** Not there: Claude Code. */ agent?: "codex";
  /** The folder of Claude Code (CLAUDE_CONFIG_DIR). Null: the normal one, ~/.claude. A profile of Codex always names its folder (CODEX_HOME). */ dir: string | null;
  /** Projects in these folders start in this profile only. */ folders: string[];
  colour: Colour;
  /** Uses an API key or a cloud provider from the environment of the service, not the login. */ keys: boolean;
  /** Your sessions here may go on in these profiles. Each one is off until you turn it on: the whole conversation goes to the organization of that account. */ sendsTo: Profile[];
};
export const FILE = "profiles.json";
export const isId = (v: unknown): v is Profile => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,30}$/.test(v);
/** What a new user has: one profile, with the normal folder. */
const FIRST: ProfileInfo[] = [{ id: "main", name: "Claude", dir: null, folders: [], colour: "pink", keys: false, sendsTo: [] }];

/** Null for one that cannot be used. A bad one must not stop the others. */
function clean(p: any, at: number): ProfileInfo | null {
  const codex = p?.agent === "codex" || (typeof p?.dir === "string" && isCodexDir(full(p.dir)));
  if (!isId(p?.id) || (codex && p.dir === null) || (p.dir !== null && typeof p.dir !== "string") || (p.dir !== null && !isAbsolute(full(p.dir)))) return null;
  return {
    id: p.id, name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 40) : p.id, ...(codex ? { agent: "codex" } : {}), dir: p.dir === null ? null : full(p.dir),
    folders: Array.isArray(p.folders) ? p.folders.filter((f: unknown): f is string => typeof f === "string" && isAbsolute(full(f))).map(full) : [],
    colour: COLOURS.includes(p.colour) ? p.colour : COLOURS[at % COLOURS.length], keys: p.keys === true,
    sendsTo: Array.isArray(p.sendsTo) ? [...new Set<Profile>(p.sendsTo.filter(isId))] : [],
  };
}
export function parseProfiles(text: string): ProfileInfo[] {
  const list: unknown = JSON.parse(text).profiles, out: ProfileInfo[] = [];
  for (const p of Array.isArray(list) ? list : []) { const one = clean(p, out.length); if (one && !out.some((o) => o.id === one.id)) out.push(one); }
  if (!out.length) throw new Error("it has no profile that can be used");
  // A conversation goes on only between profiles of Claude Code: Codex saves it in another form.
  const codex = new Set(out.filter((p) => p.agent).map((p) => p.id));
  return out.map((p) => ({ ...p, sendsTo: p.agent ? [] : p.sendsTo.filter((id) => !codex.has(id)) }));
}

let read: { at: string | null; list: ProfileInfo[] } = { at: null, list: FIRST };
export function profiles(): ProfileInfo[] {
  const path = join(DIR, FILE), is = statSync(path, { throwIfNoEntry: false }), at = is ? `${is.ino} ${is.mtimeMs} ${is.size}` : ""; // two saves can have the same time
  if (at === read.at) return read.list;
  // With a broken file the last good list stays.
  try { read = { at, list: at ? parseProfiles(readFileSync(path, "utf8")) : FIRST }; } catch (e) { console.error(`${path} is not readable: ${(e as Error).message}`); read = { ...read, at }; }
  return read.list;
}
export const profileIds = (): Profile[] => profiles().map((p) => p.id);
export const findProfile = (id: unknown): ProfileInfo | undefined => profiles().find((p) => p.id === id);
export const nameOf = (id: Profile): string => findProfile(id)?.name ?? id;
export const isCodex = (id: Profile): boolean => findProfile(id)?.agent === "codex";
export const maySend = (from: Profile, to: Profile): boolean => from !== to && findProfile(to) !== undefined && findProfile(from)?.sendsTo.includes(to) === true;
export const NORMAL_DIR = `${HOME}/.claude`;
export function dirOf(id: Profile): string {
  const p = findProfile(id);
  if (!p) throw Object.assign(new Error(`The profile "${id}" does not exist any more.`), { status: 400 });
  return p.dir ?? NORMAL_DIR;
}

const holds = (folder: string, path: string) => same(`${path}/`).startsWith(folder === "/" ? "/" : same(`${folder}/`));
/** The profile that a project folder belongs to. The longest rule wins. */
export function ownerOf(cwd: string, all = profiles()): ProfileInfo | undefined {
  return all.flatMap((p) => p.folders.filter((f) => holds(f, cwd)).map((f) => ({ p, long: f.length }))).sort((a, b) => b.long - a.long)[0]?.p;
}
/** What is wrong with this folder in this profile, or "". */
export function wrongFolder(id: Profile, cwd: string): string {
  const owner = ownerOf(cwd);
  return owner && owner.id !== id ? `This folder belongs to the profile ${owner.name}. Switch to it first, or change its folders in Settings, Profiles.` : "";
}
/** Where a new session starts on a device that has not started one yet. */
export function firstFolder(p: ProfileInfo): string {
  const at = [...p.folders, `${HOME}/dev`, `${HOME}/projects`, HOME].find((f) => (f === HOME || f.startsWith(`${HOME}/`)) && existsSync(f))!;
  return at === HOME ? "~" : at.replace(HOME, "~");
}

/** The same folder under two names is one folder. */
export const real = (path: string): string => { try { return realpathSync(path); } catch { return resolve(path); } };
/** The normal folder of Codex is never one of Claude Code, also when the page or the file does not say so. */
export const isCodexDir = (dir: string): boolean => same(real(dir)) === same(real(`${HOME}/.codex`));
/** Folders beside ~/.claude that Claude Code uses too, and the one of Codex. A copy or the folder of a plugin has none of these files, or a dot before the rest of its name. */
export function foundDirs(home = HOME, used = profiles().map((p) => p.dir ?? NORMAL_DIR)): string[] {
  const taken = new Set(used.map(real));
  return readdirSync(home, { withFileTypes: true }).filter((e) => /^\.claude(-[\w-]+)?$/.test(e.name) && !e.isFile()).map((e) => join(home, e.name))
    .filter((d) => !taken.has(real(d)) && (existsSync(join(d, ".credentials.json")) || (existsSync(join(d, "projects")) && (d === join(home, ".claude") || existsSync(join(d, ".claude.json"))))))
    .concat([join(home, ".codex")].filter((d) => !taken.has(real(d)) && existsSync(join(d, "sessions")))).sort();
}

/** An API key or a cloud provider. Not a login token: this mode is there to work without a login. */
const KEYS = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_SKIP_\w+_AUTH$)/;
/**
 * Environment for a Claude Code process. Every inherited CLAUDE* and ANTHROPIC* variable is
 * dropped: an API key would silently outrank the subscription, and an inherited config dir would
 * pick the wrong profile. A profile with `keys` gets the ones for a key or a provider back. The normal
 * folder must leave CLAUDE_CONFIG_DIR unset, because its main config file is ~/.claude.json, outside ~/.claude.
 * A profile of Codex gets the same care with the names of Codex, and nothing of Claude.
 */
export function claudeEnv(id: Profile, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}, p = findProfile(id), codex = isCodex(id), others = codex ? /^(CLAUDE|ANTHROPIC|CODEX|OPENAI)/ : /^(CLAUDE|ANTHROPIC)/, keys = codex ? /^OPENAI_/ : KEYS;
  dirOf(id); // refuses a profile that is gone: without its folder, the normal login would be used
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && (!others.test(key) || (!codex && key === "CLAUDE_CODE_GIT_BASH_PATH") || (p!.keys && keys.test(key)))) env[key] = value;
  }
  if (p!.dir) env[codex ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = p!.dir;
  return env;
}

/**
 * Environment for a session, and for the list of its commands. Claude Code leaves the artifact tools and their commands
 * out of every session that the Agent SDK starts, unless this is set. An account or a setting that has them off still wins.
 * Every start of the SDK asks here. So a profile of Codex can never start Claude Code, which would use the normal login.
 */
export function sessionEnv(profile: Profile, base?: NodeJS.ProcessEnv): Record<string, string> {
  if (isCodex(profile)) throw Object.assign(new Error(`This needs Claude Code, and the profile ${nameOf(profile)} uses Codex.`), { status: 409 });
  return { ...claudeEnv(profile, base), CLAUDE_CODE_ARTIFACT: "1" };
}

/** The Git folder that holds `dir`. A deleted folder has none: its parent is another checkout. */
export function gitTop(dir: string): string | null {
  if (!existsSync(dir)) return null;
  for (let at = dir; at.startsWith(`${HOME}/`); at = dirname(at)) if (existsSync(join(at, ".git"))) return at;
  return null;
}
