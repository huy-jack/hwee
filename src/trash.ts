import { randomUUID } from "node:crypto";
import { chmod, copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, rmdir, unlink, utimes, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, WINDOWS } from "./path.ts";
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

/** One change at a time: a file that comes back must not be in the way of Empty. */
let last: Promise<unknown> = Promise.resolve();
function alone<T>(fn: () => Promise<T>): Promise<T> { const mine = last.then(fn); last = mine.catch(() => {}); return mine; }

const held = (id: string, i: number) => join(DELETED_DIR, id, String(i));
/** On another disk a file cannot move in one step. It first gets this name beside its place, so no program writes to it while it is copied. */
const aside = (id: string, i: number, path: string) => join(dirname(path), `.hwee-${id}-${i}`);
/** Only a clear "no such file" means that it is gone. A disk that does not answer can still have it. */
const isThere = (path: string) => lstat(path).then(() => true, (e) => !["ENOENT", "ENOTDIR"].includes(codeOf(e)));
/** Where a deleted file is now. After a stop in the middle it can still be beside its place. */
const placeOf = async (b: Batch, i: number): Promise<string | null> => { for (const p of [held(b.id, i), aside(b.id, i, b.files[i].path)]) if (await isThere(p)) return p; return null; };
/** A name beside the place, for a copy that comes back. */
const half = (id: string, i: number, path: string) => `${aside(id, i, path)}.back`;
const sync = async (path: string) => {
  // Windows does this only for a file that it may write, and never for a folder.
  const s = WINDOWS ? await lstat(path) : null, shut = s !== null && !(s.mode & 0o200);
  if (s?.isDirectory()) return;
  if (shut) await chmod(path, 0o600);
  try { const f = await open(path, WINDOWS ? "r+" : "r"); try { await f.sync(); } finally { await f.close(); } } finally { if (shut) await chmod(path, 0o400); }
};

/** The whole file is on the disk before this ends. */
async function copy(from: string, to: string): Promise<void> {
  const s = await lstat(from);
  await copyFile(from, to); await utimes(to, s.atimeMs / 1000, s.mtimeMs / 1000).catch(() => {});
  await sync(to);
  if ((await lstat(to)).size !== s.size) throw new Error("The copy is not complete.");
}
/** Never puts a file in the place of another one, and never half a file. */
async function putBack(from: string, to: string, part: string): Promise<void> {
  const taken = (e: unknown) => codeOf(e) === "EEXIST" || codeOf(e) === "ENOENT";
  // It stopped here before, on a disk that knows no links: the empty file at the place is ours.
  if (await lstat(part).then(() => true, () => false) && (await lstat(to).catch(() => null))?.size === 0) await rm(to);
  try { await link(from, to); } catch (e) {
    if (taken(e)) throw e;
    try {
      await copy(from, part);
      try { await link(part, to); } catch (e) {
        if (taken(e)) throw e;
        await (await open(to, "wx")).close(); // no links on this disk: take the place first
        try { await rename(part, to); } catch (e) { await rm(to, { force: true }); throw e; }
      }
    } finally { await rm(part, { force: true }).catch(() => {}); }
  }
  await unlink(from).catch(() => {}); // it is back. What is left here goes later
}
async function note(id: string, about: About): Promise<void> {
  const path = join(DELETED_DIR, id, "about.json");
  await writeFile(`${path}.new`, JSON.stringify(about), { mode: 0o600, flush: true }); await rename(`${path}.new`, path);
}

/** Moves these files away. `kept`: what stayed, and why. Each must still be what you saw. */
export const trash = (files: File[], title: string, now = Date.now()) => alone(async (): Promise<{ batch: string | null; done: File[]; kept: { path: string; why: string }[] }> => {
  const id = randomUUID(), done: File[] = [], kept: { path: string; why: string }[] = [], batch: Batch = { id, at: now, title, files };
  if (!files.length) return { batch: null, done, kept };
  await mkdir(join(DELETED_DIR, id), { recursive: true, mode: 0o700 });
  // The list comes first. When the computer stops in the middle, each file is at one of the places that `placeOf` knows.
  await note(id, { at: now, title, files });
  for (const [i, f] of files.entries()) {
    const to = held(id, i), side = aside(id, i, f.path); let here = to;
    try {
      if (!(await lstat(f.path)).isFile()) { kept.push({ path: f.path, why: "It is a link now." }); continue; }
      // One step, and both names are new: whatever is at the place in that moment moves, and nothing is replaced.
      await rename(f.path, to).catch(async (e) => { if (codeOf(e) !== "EXDEV") throw e; await rename(f.path, side); here = side; });
    } catch (e) { kept.push({ path: f.path, why: codeOf(e) === "ENOENT" ? "It is already gone." : ["EACCES", "EPERM", "EROFS"].includes(codeOf(e)) ? "Hwee may not delete it." : (e as Error).message }); continue; }
    // From here on the file is ours. Looked at only now, so nothing can come between.
    const same = async () => { const s = await lstat(here); if (!s.isFile() || !isSame(s, f)) throw new Error("It changed a moment ago."); };
    try {
      await same();
      if (here === side) { await copy(side, `${to}.part`); await same(); await rename(`${to}.part`, to); await sync(dirname(to)); await unlink(side); }
      done.push(f);
    } catch (e) {
      const back = await putBack(here, f.path, half(id, i, f.path)).then(() => true, () => false);
      if (back && here === side) await rm(to, { force: true });
      kept.push({ path: f.path, why: back ? (e as Error).message : `${(e as Error).message} It could not go back to its place, so it is in Recently deleted.` });
    }
  }
  await tidy(batch);
  return { batch: done.length ? id : null, done, kept };
});

async function read(id: string): Promise<Batch | null> {
  try {
    const { at, title, files } = JSON.parse(await readFile(join(DELETED_DIR, id, "about.json"), "utf8")) as About;
    return Number.isFinite(at) && Array.isArray(files) && files.every((f) => typeof f.path === "string" && isAbsolute(f.path)) ? { id, at, title: String(title ?? ""), files } : null;
  } catch { return null; } // one broken list must not hide the others
}
const batchIds = async () => (await readdir(DELETED_DIR).catch((e) => { if (codeOf(e) === "ENOENT") return []; throw e; })).filter(isId);
/** What has no list that can be read is left alone, also by Empty: the page never showed it. */
const batches = async () => (await Promise.all((await batchIds()).map(read))).filter((b) => b !== null);
/** What can come back, the newest first. */
export async function trashed(): Promise<Batch[]> {
  const all = await Promise.all((await batches()).map(async (b) => ({ ...b, files: (await Promise.all(b.files.map(async (f, i) => ((await placeOf(b, i)) ? [f] : [])))).flat() })));
  return all.filter((b) => b.files.length).sort((a, b) => b.at - a.at);
}
/** Puts files back at their place. Without `paths`: all of that batch. */
export const restore = (id: string, paths?: string[]) => alone(async (): Promise<{ done: string[]; kept: { path: string; why: string }[] }> => {
  const b = isId(id) ? await read(id) : null, done: string[] = [], kept: { path: string; why: string }[] = [];
  if (!b) throw new Error("This is no longer in Recently deleted.");
  for (const [i, f] of b.files.entries()) {
    const from = paths && !paths.includes(f.path) ? null : await placeOf(b, i), side = aside(id, i, f.path);
    if (!from) continue;
    try { await mkdir(dirname(f.path), { recursive: true }); await putBack(from, f.path, half(id, i, f.path)); done.push(f.path); await rm(side, { force: true }).catch(() => {}); }
    catch (e) { kept.push({ path: f.path, why: codeOf(e) === "EEXIST" ? "There is a new file at its place." : (e as Error).message }); }
  }
  await tidy(b);
  return { done, kept };
});
/** Takes the folder of a batch away when no file of it is left. */
async function tidy(b: Batch): Promise<void> {
  for (const i of b.files.keys()) if (await placeOf(b, i)) return;
  const names = await readdir(join(DELETED_DIR, b.id)).catch(() => null);
  if (names && !names.some((n) => /^\d+$/.test(n))) await drop(b); // asked in two ways, because this cannot be undone
}
async function drop(b: Batch): Promise<void> {
  for (const [i, f] of b.files.entries()) for (const p of [aside(b.id, i, f.path), half(b.id, i, f.path)]) await rm(p, { force: true }).catch(() => {});
  await rm(join(DELETED_DIR, b.id), { recursive: true, force: true });
}
/** For good: the space comes back now. */
export const emptyTrash = () => alone(async (): Promise<void> => { for (const b of await batches()) await drop(b); await rmdir(DELETED_DIR).catch(() => {}); });
/** What is there for more than 7 days goes for good. That counts from the day you deleted it: the file itself can be much older. */
export const sweepTrash = (now = Date.now()) => alone(async (): Promise<void> => { for (const b of await batches()) if (now - b.at > DAYS * 86_400_000) await drop(b); });
