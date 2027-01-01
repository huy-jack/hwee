import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, join, realpath, realpathSync, resolve, same, tmpdir } from "./path.ts";
import { setImmediate as pause } from "node:timers/promises";
import { clean, inGit, locksOf, mentionsOf, withReal, type Cleaned } from "./clean.ts";
import { makeGallery } from "./gallery.ts";
import { openSessions } from "./link.ts";
import { transcripts } from "./list.ts";
import { writeSecret } from "./login.ts";
import { CACHE, DIR, HOME, OS } from "./paths.ts";
import { dirOf, profileIds, type Profile } from "./profile.ts";
import { bookOf, bookOnce } from "./results.ts";
import { closed } from "./secrets.ts";
import { listRunning, saved } from "./sessions.ts";
import { findTranscript } from "./transcript.ts";

/* The pictures, videos and sound of all saved conversations together: what they take on the disk, and the clean-up of Claude's checks. */

/** What the sessions say that are open now, in Hwee or in another program. An error stops the clean-up: it must not guess. */
export async function openNow(): Promise<{ id: string; paths: Set<string> }[]> {
  const ids = new Map<string, Profile>((await openSessions()).sessions.map((s) => [s.id, s.profile]));
  for (const all of await Promise.all(profileIds().map(async (p) => (await listRunning(p)).map((r) => [r.sessionId, p] as const)))) for (const [id, p] of all) if (!ids.has(id)) ids.set(id, p);
  return (await Promise.all([...ids].map(async ([id, profile]) => { const path = await findTranscript(profile, id); return path ? [{ id, paths: await mentionsOf((await bookOf(path)).seen) }] : []; }))).flat();
}
export const othersThan = async (id: string) => (await openNow()).filter((o) => o.id !== id).map((o) => o.paths);

/** The browser tools put their screenshots there, also inside a project. */
const byBrowser = (path: string) => path.includes("/.playwright-mcp/");
/** On a Mac the folder for temporary files is behind a link. */
const TMP = (() => { try { return realpathSync(tmpdir()); } catch { return tmpdir(); } })();
/** Only what can be loaded again. The folder of Windows for that also holds the data of programs. */
const COPIES = OS === "win32" ? `${HOME}/.cache` : CACHE;
/**
 * In a place for things that nobody keeps. Only these go without a look at each picture. In a project folder a picture can be
 * proof for a ticket, or the work itself: no answer has to name it, and Git does not have to know it. A place that is not here stays.
 */
export function isTemporary(path: string, claude = profileIds().map(dirOf)): boolean {
  const p = resolve(path), under = (root: string) => same(p).startsWith(same(`${resolve(root)}/`));
  return ["/tmp", "/private/tmp", tmpdir(), TMP, COPIES].some(under) || byBrowser(p) || claude.some((root) => under(root) && /^\/jobs\/[^/]+\/tmp\//.test(p.slice(resolve(root).length)));
}

/** One file of a conversation. `stays`: a rule that never changes keeps it. */
type Kept = { id: string; path: string; image: boolean; forYou: boolean; stays: boolean; at: number };
/** `shows`: what its answers name, also a file that is not there now, for it can come back. */
type Known = { size: number; mtime: number; files: Kept[]; shows: string[] };
/** 3: files that can hold keys are not in it any more. */
const VERSION = 3, FILE = join(DIR, "media.json");
let known: Map<string, Known> | null = null;
function remembered(): Map<string, Known> {
  if (!known) try { const r = JSON.parse(readFileSync(FILE, "utf8")); known = new Map(r.version === VERSION ? Object.entries(r.talks as Record<string, Known>) : []); } catch { known = new Map(); }
  return known;
}
async function lookInto(path: string): Promise<Pick<Known, "files" | "shows">> {
  const { seen } = await bookOnce(path), pieces = (await makeGallery(seen)).groups.flatMap((g) => g.pieces).filter((p) => p.path), locks = await locksOf(pieces, seen, [], false);
  return {
    files: pieces.filter((p) => p.show !== "keys" && locks.get(p) !== "none").map((p) => ({ id: p.id, path: p.path, image: p.kind === "image", forYou: p.forYou, stays: locks.has(p), at: p.at })),
    // Without the file nobody can say which one a short name means. Then it is each one with that name.
    shows: [...new Set(pieces.filter((p) => p.forYou).flatMap((p) => [p.path, ...(p.file ? [] : seen.paths.get(basename(p.path)) ?? [])]))],
  };
}

export const AGES = [0, 7, 30] as const;
type Sum = { files: number; bytes: number };
export type Talk = { profile: Profile; id: string; title: string; at: number; /** Claude's checks in temporary folders, which may go: all, older than 7 days, older than 30 days. */ checks: Sum[]; /** Files that an answer shows. They stay. */ forYou: Sum };
export type AllMedia = { /** While it looks: how far it is. */ looks: { done: number; of: number } | null; problem: string; /** Changes with each look: what you press must be about what you see. */ stamp: string; at: number; talks: Talk[]; /** All together, each file once. */ total: Sum; checks: Sum[] };
type Check = { id: string; size: number; changed: number; age: number };
let now: AllMedia = { looks: null, problem: "", stamp: "", at: 0, talks: [], total: { files: 0, bytes: 0 }, checks: AGES.map(() => ({ files: 0, bytes: 0 })) }, chosen = new Map<string, { path: string; checks: Check[] }>(), shown = new Set<string>();
const DAY = 86_400_000, add = (s: Sum, bytes: number) => { s.files++; s.bytes += bytes; }, none = (): Sum => ({ files: 0, bytes: 0 });

/** Reads each conversation that changed since the last time. */
async function readAll(begins: (of: number) => void, step: () => void) {
  const memory = remembered(), talks = (await Promise.all(profileIds().map(async (profile) => (await transcripts(profile)).map((t) => ({ ...t, profile }))))).flat(), next = new Map<string, Known>();
  begins(talks.length);
  for (const t of talks) {
    const s = await stat(t.path).catch(() => null), was = memory.get(t.path);
    if (s) next.set(t.path, was?.size === s.size && was.mtime === s.mtimeMs ? was : { size: s.size, mtime: s.mtimeMs, ...await lookInto(t.path) });
    step(); await pause(); // the other pages get their turn
  }
  known = next; writeSecret(FILE, JSON.stringify({ version: VERSION, talks: Object.fromEntries(next) }));
  // What an answer shows in one session is no check in another one.
  shown = await withReal(new Set([...next.values()].flatMap((k) => k.shows)));
  return { talks, next };
}
async function look(): Promise<void> {
  const { talks, next } = await readAll((of) => { now = { ...now, looks: { done: 0, of }, problem: "" }; }, () => { now.looks!.done++; });
  const sizes = new Map((await Promise.all([...new Set([...next.values()].flatMap((k) => k.files.map((f) => f.path)))].map(async (p) => [p, await stat(p).catch(() => null)] as const))).flatMap(([p, s]) => (s?.isFile() ? [[p, s] as const] : [])));
  const reals = new Map(await Promise.all([...sizes.keys()].map(async (p) => { const real = await realpath(p).catch(() => p); if (closed(p, real)) sizes.delete(p); /* it became a link to a file with keys since its conversation was read */ return [p, real] as const; })));
  const { saved: inRepo, unsure, inside } = await inGit([...new Set(reals.values())]), open = await openNow(), at = Date.now(), total = none(), sums = AGES.map(none), counted = new Set<string>(), checked = new Set<string>(), out: Talk[] = [];
  chosen = new Map();
  for (const t of talks) {
    const forYou = none(), checks = AGES.map(none), list = new Map<string, Check>(), mine = new Set<string>();
    for (const f of next.get(t.path)?.files ?? []) {
      const s = sizes.get(f.path), real = reals.get(f.path) ?? f.path;
      if (!s) continue;
      if (!counted.has(f.path)) { counted.add(f.path); add(total, s.size); }
      if (f.forYou) { if (!mine.has(f.path)) add(forYou, s.size); mine.add(f.path); continue; }
      if (!f.image || f.stays || !isTemporary(real) || (inside.has(real) && !byBrowser(real)) || shown.has(f.path) || shown.has(real) || inRepo.has(real) || unsure.has(real) || list.has(real) || open.some((o) => o.id !== t.id && (o.paths.has(f.path) || o.paths.has(real)))) continue;
      const age = (at - Math.max(f.at, s.mtimeMs)) / DAY; list.set(real, { id: f.id, size: s.size, changed: s.mtimeMs, age });
      AGES.forEach((days, i) => { if (age >= days) { add(checks[i], s.size); if (!checked.has(`${days} ${real}`)) { checked.add(`${days} ${real}`); add(sums[i], s.size); } } });
    }
    if (!list.size && !forYou.files) continue;
    chosen.set(`${t.profile} ${t.id}`, { path: t.path, checks: [...list.values()] });
    out.push({ profile: t.profile, id: t.id, title: (await saved(t.path, t.mtime, t.size)).title || t.id.slice(0, 8), at: t.mtime, checks, forYou });
  }
  now = { looks: null, problem: "", stamp: randomUUID(), at, talks: out.sort((a, b) => b.checks[0].bytes - a.checks[0].bytes || b.forYou.bytes - a.forYou.bytes), total, checks: sums };
}
/** Starts a look when there is none yet, or when you ask for a new one. It goes on when you leave the page. */
export function allMedia(fresh = false): AllMedia {
  if (!now.looks && (fresh || !now.stamp)) { now = { ...now, looks: { done: 0, of: 0 } }; void look().catch((e: Error) => { console.error(`Pictures of all sessions: ${e.message}`); now = { ...now, looks: null, problem: e.message.split("\n")[0], stamp: now.stamp || "none" }; }); }
  return now;
}
/** Deletes Claude's checks of these sessions: only pictures in temporary folders, never what an answer shows. */
export async function cleanAll(stamp: string, talks: { profile: string; id: string }[], days: number): Promise<Omit<Cleaned, "batch"> & { batches: string[] }> {
  if (now.looks || stamp !== now.stamp) throw new Error("The list is old. Look again first.");
  // The list can be hours old. What the answers show is read again, and who has a session open is asked before each conversation.
  await readAll(() => {}, () => {});
  const out = { batches: [] as string[], files: 0, bytes: 0, kept: [] as Cleaned["kept"] };
  for (const { profile, id } of talks) {
    const c = chosen.get(`${profile} ${id}`), wanted = c?.checks.filter((x) => x.age >= days) ?? [];
    if (!c || !wanted.length) continue;
    const open = await openNow(), { batch, files, bytes, kept } = await clean(c.path, wanted, now.talks.find((t) => t.id === id && t.profile === profile)?.title ?? "", open.filter((o) => o.id !== id).map((o) => o.paths), (p, real, shows) => p.kind === "image" && !p.forYou && !shows.has(real) && isTemporary(real) && !shown.has(p.path) && !shown.has(real));
    if (batch) out.batches.push(batch);
    out.files += files; out.bytes += bytes; out.kept.push(...kept);
  }
  return out;
}
