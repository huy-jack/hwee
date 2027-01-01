import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { dirname, isRooted, join, resolve, same, slash } from "./path.ts";
import { parseFolder } from "./http.ts";
import { HOME, OS } from "./paths.ts";
import { gitTop, ownerOf, wrongFolder, type Profile } from "./profile.ts";
import { tilde } from "./profiles.ts";

/* The window that chooses a folder: what is in it, and if a session can start there. */

export type FolderRow = { path: string; name: string; git: boolean; /** The other profile that it belongs to, or "". */ owner: string };
export type FolderLook = {
  /** What you wrote, as "~/dev/shop". */ path: string;
  /** "part": it is not a folder, but the start of one. */ state: "ok" | "part" | "no";
  say: string; git: boolean;
  /** The folder around the one that is listed, or "". */ up: string;
  folders: FolderRow[]; /** How many are not in the list. */ more: number;
};
const MAX = 100;
/** A Mac can store "à" as two letters, and its disk takes "Dev" for "dev". */
const plain = (name: string) => name.normalize("NFC").toLowerCase();
/** macOS asks you before a program may look in these. So Hwee looks only when you open one, not for each row of your home folder. */
const ASKS = OS === "darwin" ? new Set(["Desktop", "Documents", "Downloads"].map((n) => join(HOME, n))) : new Set<string>();
const inHome = (path: string) => same(path) === same(HOME) || same(path).startsWith(`${same(HOME)}/`);

/** The names of the folders in this one, also those behind a link. Null: it cannot be read. */
async function foldersOf(dir: string): Promise<string[] | null> {
  const all = await readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!all) return null;
  const is = await Promise.all(all.map((e) => e.isDirectory() || (e.isSymbolicLink() && stat(join(dir, e.name)).then((s) => s.isDirectory(), () => false))));
  return all.filter((_, i) => is[i]).map((e) => e.name);
}

/** The path as the disk writes it. On a Mac "~/Dev" opens "~/dev", but the rules of a profile and Claude Code see two folders. */
async function asWritten(path: string): Promise<string> {
  if (!existsSync(path)) return path;
  let at = HOME;
  for (const part of path.slice(HOME.length + 1).split("/").filter(Boolean)) { const names = (await foldersOf(at)) ?? []; at = join(at, names.includes(part) ? part : (names.find((n) => plain(n) === plain(part)) ?? part)); }
  return at;
}

/** One level only: what is before the last slash is the folder to list, what is after it is the start of a name in it. */
export async function lookFolder(profile: Profile, text: string, max = MAX): Promise<FolderLook> {
  const typed = slash(text.trim()), raw = (isRooted(typed) || typed === "~" ? typed : `~/${typed}`).replace(/^~/, HOME), asked = resolve(raw); // "dev" is a folder in your home folder
  const cut = raw.lastIndexOf("/") + 1, around = resolve(raw.slice(0, cut)), opened = /\/(\.\.)?$/.test(raw) || !inHome(around), part = opened ? "" : raw.slice(cut);
  const none = { git: false, up: "", folders: [], more: 0 };
  if (!inHome(asked)) return { ...none, path: asked, state: "no", say: "The folder must be inside your home folder." };

  const path = await asWritten(asked), at = opened ? path : await asWritten(around), names = await foldersOf(at), want = plain(part);
  const rank = (n: string) => (n === part ? 0 : plain(n).startsWith(want) ? 1 : 2);
  // Your home folder is full of hidden folders. They are there when you write the dot.
  const fit = (names ?? []).filter((n) => (part.startsWith(".") ? plain(n).startsWith(want) : !n.startsWith(".") && plain(n).includes(want))).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "en", { numeric: true }));
  const folders = fit.slice(0, max).map((name) => { const dir = join(at, name), owner = ownerOf(dir); return { path: tilde(dir), name, git: !ASKS.has(dir) && existsSync(join(dir, ".git")), owner: owner && owner.id !== profile ? owner.name : "" }; });
  const found = { ...none, path: tilde(path), up: opened && at !== HOME ? tilde(dirname(at)) : "", folders, more: fit.length - folders.length };

  // The same two checks as for a new session, so the window never says yes to a folder that is refused later.
  try { parseFolder(path); } catch {
    if (folders.length) return { ...found, state: "part", say: "No folder has exactly this name. Choose one below, or write on." };
    return { ...found, state: "no", say: names && !opened ? `There is no folder “${part}” in ${tilde(at)}.` : `There is no folder ${tilde(at)}.` };
  }
  const wrong = wrongFolder(profile, path);
  if (wrong) return { ...found, state: "no", say: wrong };
  // Claude Code runs with the same rights, so a session could not read it either.
  if (!(opened ? names : await foldersOf(path))) return { ...found, state: "no", say: `Hwee may not read this folder.${OS === "darwin" ? " Allow it on the Mac: System Settings, Privacy & Security, Files and Folders." : ""}` };
  const git = gitTop(path) === path;
  return { ...found, state: "ok", git, say: git ? "This folder is a Git project." : "This folder exists. It is not the top of a Git project." };
}
