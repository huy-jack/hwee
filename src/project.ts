import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "./path.ts";
import { dirOf, real, type Profile } from "./profile.ts";

/*
 * Claude Code keeps the conversations of a project in one folder of the profile, named after the path of the project.
 * Such a folder can be a link into another profile. Then what the first one saves there belongs to the second one.
 */
const NAME_MAX = 200;
/** `like`: a conversation of this project in another profile. Claude Code cuts a long name and adds letters of its own, so then that name counts. */
export function projectOf(profile: Profile, cwd: string, like?: string): string {
  const name = real(cwd).replace(/[^a-zA-Z0-9]/g, "-"), root = join(dirOf(profile), "projects");
  if (name.length <= NAME_MAX) return join(root, name);
  const cut = name.slice(0, NAME_MAX), was = like && basename(dirname(like));
  if (was && was.startsWith(cut)) return join(root, was);
  try { const there = readdirSync(root).find((n) => n.startsWith(cut)); if (there) return join(root, there); } catch { /* nothing is saved there yet */ }
  return join(root, name);
}
/** Where the folder of this project really is, when that is not in this profile. Null: it is its own. */
export function linkOf(profile: Profile, cwd: string, like?: string): string | null {
  const path = projectOf(profile, cwd, like);
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ? real(path) : null;
}
/** Both profiles keep all conversations in one folder. */
export const sameProjects = (a: Profile, b: Profile): boolean => real(join(dirOf(a), "projects")) === real(join(dirOf(b), "projects"));
