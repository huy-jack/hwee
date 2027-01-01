import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readlinkSync, renameSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { join, slash, WINDOWS } from "./path.ts";
import { HttpError } from "./http.ts";
import { nameOf, profileIds, real, type Profile } from "./profile.ts";
import { projectOf } from "./project.ts";
import { listRunning } from "./sessions.ts";

/* "junction" counts only on Windows: a link to a folder that each user may make. Another link needs Developer Mode there. */

const quoted = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;
/**
 * The project folder of a profile is a link into another profile. This gives the profile a folder of its own, where only the memory of the
 * project is still a link. In the other profile nothing changes. `back` is the command that makes the link again.
 */
export async function separate(profile: Profile, cwd: string): Promise<{ from: string; back: string }> {
  const path = projectOf(profile, cwd);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new HttpError(409, `${nameOf(profile)} has its own folder already for this project.`);
  // A session that runs keeps the name of its file: it would write one half of its conversation in each folder.
  const running = (await Promise.all(profileIds().map((p) => listRunning(p, 0)))).flat();
  if (running.some((r) => r.on === profile && projectOf(profile, r.cwd) === path)) throw new HttpError(409, `A session of ${nameOf(profile)} runs in this project. Close it first.`);
  const as = slash(readlinkSync(path)), from = real(path), memory = join(from, "memory"), next = `${path}.${randomBytes(4).toString("hex")}`, own = join(path, "memory"), has = existsSync(memory);
  mkdirSync(next, { mode: 0o700 });
  try {
    if (has) symlinkSync(memory, join(next, "memory"), "junction");
    unlinkSync(path);
    try { renameSync(next, path); } catch (e) { symlinkSync(as, path, "junction"); throw e; }
  } catch (e) { rmSync(next, { recursive: true, force: true }); throw e; }
  // "rmdir" refuses when the folder has a conversation by then.
  if (WINDOWS) { const at = (p: string) => `"${p.replaceAll("/", "\\").replaceAll("'", "''")}"`; return { from, back: `cmd /c '${has ? `rmdir ${at(own)} && ` : ""}rmdir ${at(path)} && mklink /J ${at(path)} ${at(as)}'` }; } // for PowerShell
  return { from, back: `${has ? `rm ${quoted(own)} && ` : ""}rmdir ${quoted(path)} && ln -s ${quoted(as)} ${quoted(path)}` };
}
