import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DELETED_DIR } from "./paths.ts";

/* "Recently deleted": a file that you delete here moves to a folder of Hwee and can come back for 7 days. One press of Delete is one batch: a folder with the files, and a list of where they were. */
export const DAYS = 7;
export type File = { path: string; size: number; changed: number };
type About = { at: number; /** What you deleted from, for the list. */ title: string; files: File[] };
export type Batch = About & { id: string };
const isId = (name: string) => /^[0-9a-f-]{36}$/.test(name);
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? "";
/** Times are in milliseconds with a fraction, and a copy can lose the fraction. */
const isSame = (s: { size: number; mtimeMs: number }, f: File) => s.size === f.size && Math.abs(s.mtimeMs - f.changed) < 2;

/** Never puts a file in the place of another one. */
async function moveNew(from: string, to: string): Promise<void> {
  try { await link(from, to); } catch (e) {
    if (codeOf(e) === "EEXIST" || codeOf(e) === "ENOENT") throw e;
    // Another disk, or one that knows no links. First the whole copy, then the old one goes.
    const s = await lstat(from);
    if (!s.isFile()) throw new Error("It is not a file.");
    await copyFile(from, to, constants.COPYFILE_EXCL);
    await utimes(to, s.atimeMs / 1000, s.mtimeMs / 1000).catch(() => {});
    if ((await lstat(to)).size !== s.size) { await unlink(to); throw new Error("The copy is not complete."); }
  }
  await unlink(from).catch(async (e) => { await unlink(to); throw e; });
}
async function note(id: string, about: About): Promise<void> {
  const path = join(DELETED_DIR, id, "about.json");
  await writeFile(`${path}.new`, JSON.stringify(about), { mode: 0o600 }); await rename(`${path}.new`, path);
}

/** Moves these files away. `kept`: what stayed, and why. Each must still be what you saw. */
export async function trash(files: File[], title: string, now = Date.now()): Promise<{ batch: string | null; done: File[]; kept: { path: string; why: string }[] }> {
  const id = randomUUID(), done: File[] = [], kept: { path: string; why: string }[] = [], folder = join(DELETED_DIR, id);
  if (!files.length) return { batch: null, done, kept };
  await mkdir(folder, { recursive: true, mode: 0o700 });
  // The list comes first. When the computer stops in the middle, each file is at one of the two places, and the list knows both.
  await note(id, { at: now, title, files });
  for (const [i, f] of files.entries()) {
    const to = join(folder, String(i));
    try {
      if (!(await lstat(f.path)).isFile()) { kept.push({ path: f.path, why: "It is a link now." }); continue; }
      await moveNew(f.path, to);
      // Looked at after the move: nothing can come between this and the move.
      const s = await lstat(to);
      if (!s.isFile() || !isSame(s, f)) { await moveNew(to, f.path); kept.push({ path: f.path, why: "It changed a moment ago." }); continue; }
      done.push(f);
    } catch (e) { kept.push({ path: f.path, why: codeOf(e) === "ENOENT" ? "It is already gone." : ["EACCES", "EPERM", "EROFS"].includes(codeOf(e)) ? "Hwee may not delete it." : (e as Error).message }); }
  }
  if (!done.length) await rm(folder, { recursive: true });
  return { batch: done.length ? id : null, done, kept };
}

async function read(id: string): Promise<Batch | null> {
  const about = await readFile(join(DELETED_DIR, id, "about.json"), "utf8").then((t) => JSON.parse(t) as About, () => null);
  return about && Array.isArray(about.files) && Number.isFinite(about.at) ? { ...about, id } : null;
}
const isIn = (b: Batch, i: number) => lstat(join(DELETED_DIR, b.id, String(i))).then((s) => s.isFile(), () => false);
const batchIds = async () => (await readdir(DELETED_DIR).catch((e) => { if (codeOf(e) === "ENOENT") return []; throw e; })).filter(isId);
/** What can come back, the newest first. */
export async function trashed(): Promise<Batch[]> {
  const all = await Promise.all((await batchIds()).map(async (id) => { const b = await read(id); return b && { ...b, files: (await Promise.all(b.files.map(async (f, i) => ((await isIn(b, i)) ? [f] : [])))).flat() }; }));
  return all.filter((b): b is Batch => Boolean(b?.files.length)).sort((a, b) => b.at - a.at);
}
/** Puts files back at their place. Without `paths`: all of that batch. */
export async function restore(id: string, paths?: string[]): Promise<{ done: string[]; kept: { path: string; why: string }[] }> {
  const b = isId(id) ? await read(id) : null, done: string[] = [], kept: { path: string; why: string }[] = [];
  if (!b) throw new Error("This is no longer in Recently deleted.");
  let rest = 0;
  for (const [i, f] of b.files.entries()) {
    if (!(await isIn(b, i))) continue;
    if (paths && !paths.includes(f.path)) { rest++; continue; }
    try { await mkdir(dirname(f.path), { recursive: true }); await moveNew(join(DELETED_DIR, id, String(i)), f.path); done.push(f.path); }
    catch (e) { rest++; kept.push({ path: f.path, why: codeOf(e) === "EEXIST" ? "There is a new file at its place." : (e as Error).message }); }
  }
  if (!rest) await drop(id);
  return { done, kept };
}
async function drop(id: string): Promise<void> { await rm(join(DELETED_DIR, id), { recursive: true, force: true }); }
/** For good: the space comes back now. */
export async function emptyTrash(): Promise<void> { for (const id of await batchIds()) await drop(id); await rmdir(DELETED_DIR).catch(() => {}); }
/** What is there for more than 7 days goes for good. That counts from the day you deleted it: the file itself can be much older. */
export async function sweepTrash(now = Date.now()): Promise<void> {
  for (const id of await batchIds()) { const b = await read(id); if (b && now - b.at > DAYS * 86_400_000) await drop(id); }
}
