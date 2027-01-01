import { lstat } from "node:fs/promises";
import { basename, dirname, realpath, relative, resolve } from "./path.ts";
import { infoOf, makeGallery, type Piece } from "./gallery.ts";
import { DELETED_DIR, FILES_DIR, HOME } from "./paths.ts";
import { bookOf } from "./results.ts";
import { KEYS_SAY } from "./secrets.ts";
import { isTold, type Seen } from "./seen.ts";
import { trash, type File } from "./trash.ts";
import { git } from "./work.ts";

/* Which pictures, videos and sound files may be deleted here. A file that Hwee is not sure about stays. */
export type Lock = "none" | "yours" | "before" | "git" | "unsure" | "link" | "other" | "keys";
export const WHY: Record<Lock, string> = {
  none: "It is only a copy in the conversation, so it takes no space of its own.",
  yours: "You gave or named this file.", before: "It is older than this session.", git: "It is in Git.", unsure: "Hwee could not ask Git about it.", link: "It is a link to another file.", other: "Another open session uses it.", keys: KEYS_SAY,
};
/** Files that are saved in Git, and those that Git could not be asked about. One call for each folder, and one for each project. */
export async function inGit(paths: string[]): Promise<{ saved: Set<string>; unsure: Set<string>; /** In a project of Git, saved there or not. */ inside: Set<string> }> {
  const saved = new Set<string>(), inside = new Set<string>(), unsure = new Set<string>(), tops = new Map<string, string[]>();
  await Promise.all([...Map.groupBy(paths, dirname)].map(async ([folder, all]) => {
    try { const top = (await git(folder, ["rev-parse", "--show-toplevel"])).replace(/\n$/, ""); tops.set(top, [...tops.get(top) ?? [], ...all]); all.forEach((p) => inside.add(p)); }
    // The one answer that means "there is no Git here". Each other one leaves the files alone: no program "git", a folder of another user, or a worktree whose project moved.
    catch (e) { if (!/not a git repository \(or any/.test(String((e as { stderr?: string }).stderr))) all.forEach((p) => unsure.add(p)); }
  }));
  await Promise.all([...tops].map(async ([top, all]) => {
    try {
      for (let i = 0; i < all.length; i += 500) for (const name of (await git(top, ["ls-files", "-z", "--", ...all.slice(i, i + 500).map((p) => relative(top, p))])).split("\0")) if (name) saved.add(resolve(top, name)).add(resolve(top, name).normalize("NFC")); // a Mac writes "ả" in another way than Git
    } catch { all.forEach((p) => unsure.add(p)); }
  }));
  return { saved, unsure, inside };
}
/** With the real path of each: one file can be written in more than one way, through a linked folder. */
export async function withReal(paths: Set<string>): Promise<Set<string>> { return new Set([...paths, ...(await Promise.all([...paths].map((p) => realpath(p).catch(() => p))))]); }
/** All files that a conversation says. */
export async function mentionsOf(seen: Seen): Promise<Set<string>> {
  const out = new Set([...seen.given, ...seen.near]);
  for (const all of seen.paths.values()) for (const p of all) out.add(p);
  for (const s of seen.says) for (const n of s.names) out.add(resolve(s.cwd, n.path.replace(/^~(?=\/)/, HOME)));
  return withReal(out);
}
/** Why each piece has to stay. Not in the map: it may go. `others`: what the other sessions say that are open now. */
export async function locksOf(pieces: Piece[], mine: Pick<Seen, "start" | "given" | "told">, others: Set<string>[], /** A look at everything asks Git later, once for all. */ asksGit = true): Promise<Map<Piece, Lock>> {
  const out = new Map<Piece, Lock>(), left: { p: Piece; real: string }[] = [], given = await withReal(mine.given);
  await Promise.all(pieces.map(async (p) => {
    const info = p.file && await infoOf(p.path), s = info && await lstat(p.path).catch(() => null), own = await realpath(FILES_DIR).catch(() => FILES_DIR);
    if (p.show === "keys") out.set(p, "keys");
    else if (!info || !s) out.set(p, "none");
    else if (!s.isFile()) out.set(p, "link");
    else if (p.yours || given.has(info.real) || isTold(mine, info.real) || info.real.startsWith(`${DELETED_DIR}/`) || /^[0-9a-f]{8}\//.test(info.real.startsWith(`${own}/`) ? info.real.slice(own.length + 1) : "")) out.set(p, "yours");
    // Some disks do not know when a file was made. Then its age is not known either.
    else if (!mine.start || !info.born || Math.min(info.born, info.changed) < mine.start) out.set(p, "before");
    else if (others.some((o) => o.has(p.path) || o.has(info.real))) out.set(p, "other");
    else left.push({ p, real: info.real });
  }));
  if (!asksGit) return out;
  const { saved, unsure } = await inGit([...new Set(left.map((x) => x.real))]);
  for (const { p, real } of left) if (saved.has(real) || saved.has(real.normalize("NFC"))) out.set(p, "git"); else if (unsure.has(real)) out.set(p, "unsure");
  return out;
}

export type Wanted = { id: string; size: number; changed: number };
export type Cleaned = { batch: string | null; files: number; bytes: number; kept: { name: string; why: string }[] };
/** Why each piece of this conversation has to stay, by its id. */
export async function locksIn(path: string, others: Set<string>[]): Promise<Record<string, string>> {
  const { seen } = await bookOf(path), locks = await locksOf((await makeGallery(seen)).groups.flatMap((g) => g.pieces), seen, others);
  return Object.fromEntries([...locks].map(([p, lock]) => [p.id, WHY[lock]]));
}
/** Deletes these pieces of one conversation. The page says which ones and what it saw, never a path. All rules are looked at again here. */
export async function clean(path: string, wanted: Wanted[], title: string, others: Set<string>[], /** One more rule. `shows`: what the answers of this conversation show now. */ may: (p: Piece, real: string, shows: Set<string>) => boolean = () => true): Promise<Cleaned> {
  const { seen } = await bookOf(path), all = new Map((await makeGallery(seen)).groups.flatMap((g) => g.pieces.map((p) => [p.id, p] as const))), kept: Cleaned["kept"] = [], files = new Map<string, File & { name: string }>();
  const asked = wanted.flatMap((w) => { const p = all.get(w.id); if (!p) kept.push({ name: "A file", why: "It is no longer in this list." }); return p ? [{ p, w }] : []; }), locks = await locksOf(asked.map((x) => x.p), seen, others), shows = await withReal(new Set([...all.values()].filter((p) => p.forYou).map((p) => p.path)));
  for (const { p, w } of asked) {
    const lock = locks.get(p);
    if (lock) kept.push({ name: p.name, why: WHY[lock] });
    else if (p.file!.size !== w.size || !(Math.abs(p.file!.changed - w.changed) < 2)) kept.push({ name: p.name, why: "It changed since you saw it." });
    else if (!may(p, await realpath(p.path), shows)) kept.push({ name: p.name, why: "An answer shows it now." });
    else files.set(await realpath(p.path), { path: p.path, name: p.name, ...p.file! }); // one file can be in two groups
  }
  const { batch, done, kept: stayed } = await trash([...files.values()].map(({ path, size, changed }) => ({ path, size, changed })), title);
  return { batch, files: done.length, bytes: done.reduce((n, f) => n + f.size, 0), kept: [...kept, ...stayed.map((k) => ({ name: basename(k.path), why: k.why }))] };
}
