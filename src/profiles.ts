import { existsSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, same, WINDOWS } from "./path.ts";
import { HttpError } from "./http.ts";
import { full, HOME } from "./paths.ts";
import { claudeEnv, COLOURS, dirOf, FILE, findProfile, firstFolder, foundDirs, isCodex, isCodexDir, isId, nameOf, NORMAL_DIR, profiles, real, type Colour, type Profile, type ProfileInfo } from "./profile.ts";
import { claude, codexLogin, LOGIN_HELP } from "./sessions.ts";
import { writeState } from "./state.ts";

/** Changes the list of profiles. Only the page service uses this file, so the list has one writer. */

/** A path in your home folder with "~". Here and not in paths.ts: the sessions load that one, and an update would restart them. */
export const tilde = (path: string) => (path === HOME || path.startsWith(`${HOME}/`) ? path.replace(HOME, "~") : path);
const save = (list: ProfileInfo[]) => writeState(FILE, { profiles: list });

/** What the page needs to draw the profiles. `first` is the folder of a new session. */
export type ShownProfile = Pick<ProfileInfo, "id" | "name" | "agent" | "colour"> & { first: string };
export const shown = (): ShownProfile[] => profiles().map((p) => ({ id: p.id, name: p.name, ...(p.agent && { agent: p.agent }), colour: p.colour, first: firstFolder(p) }));
/** What the settings show. `login` is the command for a terminal. */
export type Detail = Omit<ProfileInfo, "dir"> & { dir: string; normal: boolean; exists: boolean; login: string };
export const details = (): { profiles: Detail[]; found: string[] } => ({
  profiles: profiles().map((p) => ({ ...p, dir: tilde(p.dir ?? NORMAL_DIR), normal: p.dir === null, folders: p.folders.map(tilde), exists: existsSync(p.dir ?? NORMAL_DIR), login: loginCommand(p) })),
  found: foundDirs().map(tilde),
});
/** You log in with Claude Code itself, in a terminal. This app never sees a password or a token. */
export const loginCommand = (p: Pick<ProfileInfo, "dir" | "agent">) => inFolder(p, p.agent === "codex" ? "codex login" : "claude auth login");
/** The same command for the folder of this profile. On Windows for PowerShell, which keeps the folder for the whole window, so it goes away again. */
export const inFolder = (p: Pick<ProfileInfo, "dir" | "agent">, command: string) => {
  const key = p.agent === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
  return WINDOWS ? (p.dir ? `$env:${key} = '${p.dir.replaceAll("'", "''")}'; ${command}; Remove-Item Env:${key}` : command) : `${p.dir ? `${key}=${/^[\w./~-]+$/.test(tilde(p.dir)) ? tilde(p.dir) : `'${p.dir.replaceAll("'", `'\\''`)}'`} ` : ""}${command}`;
};

/** A free id from the name. */
function freeId(name: string): Profile {
  const base = name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("đ", "d").replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 24).replace(/-+$/, "") || "profile";
  for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!findProfile(id)) return id; }
}
const MAX = 10;
/** Do not make a Codex folder through a link out of the home folder, or on a missing drive. */
function canMakeHome(dir: string): boolean {
  if (!dir.startsWith(`${HOME}/`) || dir.includes("/..")) return false;
  let parent = dirname(dir);
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  const folder = real(parent), home = real(HOME);
  return folder === home || folder.startsWith(`${home}/`);
}
/** Codex needs its folder even for "codex login". */
function codexHome(dir: string): void {
  if (same(real(dir)) === same(real(NORMAL_DIR))) throw new HttpError(400, "This is the folder of Claude Code. The one of Codex is ~/.codex.");
  if (!existsSync(dir) && !canMakeHome(dir)) throw new HttpError(400, "The Codex folder must be inside your home folder.");
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  catch { throw new HttpError(400, `Could not make the Codex folder ${tilde(dir)}. Check its name and permissions.`); }
}

/** Makes a profile, or changes one when `id` is there. The Claude folder of a profile never changes: its sessions are in it. */
export function saveProfile(body: Record<string, any>): Profile {
  const all = profiles(), old = body.id === undefined ? undefined : findProfile(body.id);
  if (body.id !== undefined && !old) throw new HttpError(404, "This profile does not exist any more.");
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 40) throw new HttpError(400, "Give the profile a name of at most 40 letters.");
  if (all.some((p) => p !== old && p.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There is already a profile with the name ${name}.`);
  const folders = [...new Set((Array.isArray(body.folders) ? body.folders : []).map((f: unknown) => full(String(f))).filter(Boolean))] as string[];
  for (const f of folders) {
    if (!f.startsWith(`${HOME}/`) || f.includes("/../") || f.endsWith("/..")) throw new HttpError(400, `${f} is not a folder inside your home folder.`);
    const other = all.find((p) => p !== old && p.folders.includes(f));
    if (other) throw new HttpError(409, `${tilde(f)} belongs to the profile ${other.name} already.`);
  }
  // A page from before this choice sends no list.
  const sendsTo = Array.isArray(body.sendsTo) ? all.filter((p) => p !== old && body.sendsTo.includes(p.id)).map((p) => p.id) : (old?.sendsTo ?? []);
  const more = { name, folders, sendsTo, colour: COLOURS.includes(body.colour) ? body.colour as Colour : (old?.colour ?? COLOURS[all.length % COLOURS.length]), keys: body.keys === true };
  if (old) {
    if (old.agent === "codex" && old.dir && !existsSync(old.dir) && canMakeHome(old.dir)) codexHome(old.dir);
    save(all.map((p) => (p === old ? { ...old, ...more } : p)));
    return old.id;
  }

  if (all.length >= MAX) throw new HttpError(409, `You have ${MAX} profiles. Remove one first.`);
  const dir = full(String(body.dir ?? ""));
  if (!isAbsolute(dir) || !dir.startsWith(`${HOME}/`) || dir.includes("/..")) throw new HttpError(400, "The Claude folder must be inside your home folder, for example ~/.claude-work.");
  const same = all.find((p) => real(p.dir ?? NORMAL_DIR) === real(dir));
  if (same) throw new HttpError(409, `The profile ${same.name} uses this Claude folder already.`); // two of them would show each session twice
  const id = freeId(name), codex = body.agent === "codex" || isCodexDir(dir);
  if (codex) codexHome(dir);
  save([...all, { id, ...(codex ? { agent: "codex" as const } : {}), ...more, dir: dir === NORMAL_DIR ? null : dir }]);
  return id;
}
/** Forgets a profile. The Claude folder, its login and its conversations stay. */
export function removeProfile(id: unknown, open: Profile[]): void {
  const all = profiles();
  if (!isId(id) || !findProfile(id)) throw new HttpError(404, "This profile does not exist any more.");
  if (all.length === 1) throw new HttpError(409, "This is your only profile, so it stays.");
  if (open.includes(id)) throw new HttpError(409, `Sessions of ${nameOf(id)} are open here. Close them first.`);
  save(all.filter((p) => p.id !== id).map((p) => ({ ...p, sendsTo: p.sendsTo.filter((x) => x !== id) })));
}

export type LoginCheck = { ok: boolean; text: string };
/** Asks Claude Code itself if this profile is logged in. */
export async function checkProfile(id: Profile): Promise<LoginCheck> {
  if (isCodex(id)) {
    const dir = dirOf(id);
    if (existsSync(dir)) return codexLogin(id);
    return { ok: false, text: canMakeHome(dir) ? "The Codex folder is missing. Edit and save this profile to make it." : "The Codex folder is unavailable. Check the folder or reconnect its drive." };
  }
  if (!existsSync(dirOf(id)) && !findProfile(id)!.keys) return { ok: false, text: "Not logged in yet. Claude Code makes this folder when you log in." };
  let out = "";
  // It answers in the same way when you are not logged in, but ends with an error.
  try { out = await claude(id, ["auth", "status", "--json"]); } catch (e) { out = (e as { stdout?: string }).stdout ?? ""; if (!out.trim()) return { ok: false, text: (e as Error).message.split("\n")[0] }; }
  try {
    const s = JSON.parse(out), by = s.apiProvider && s.apiProvider !== "firstParty" ? `Uses ${s.apiProvider}` : s.email ? `Logged in as ${s.email}` : s.authMethod && s.authMethod !== "none" ? `Uses ${s.authMethod}` : "Logged in";
    return s.loggedIn ? { ok: true, text: s.subscriptionType && s.email ? `${by} (${s.subscriptionType})` : by } : { ok: false, text: claudeKeys(id) ? "No key was found. " + LOGIN_HELP : "Not logged in." };
  } catch { return { ok: false, text: "Claude Code gave an answer that this app does not understand." }; }
}
const claudeKeys = (id: Profile) => findProfile(id)!.keys && !Object.keys(claudeEnv(id)).some((k) => k.startsWith("ANTHROPIC_") || k.startsWith("CLAUDE_CODE_USE_"));
