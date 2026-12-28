import { open, readdir, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { allMoves } from "./moved.ts";
import { dirOf, type Profile } from "./profile.ts";
import { describe } from "./sessions.ts";
import { readState, writeState } from "./state.ts";

/** Tokens as the conversation files have them. `fresh` is new input: what Claude read for the first time, with what went into the cache. `cached` is input it read again from the cache. */
export type Tokens = { fresh: number; output: number; cached: number };
/** `id` is "" for the notes of the claude-mem plugin. `title` is "" when the conversation itself is deleted and only its helpers are left. */
export type Use = Tokens & { id: string; title: string; cwd: string; last: number };
export type TokenUse = { total: Tokens; /** The part of the helpers in the total. */ helpers: Tokens; sessions: Use[]; /** How many more there are. */ more: number; rest: Tokens };

type Answer = [id: string, time: number, fresh: number, output: number, cached: number];
/** `at`: read up to here. `born`: two files can hold the same answer, and the older file keeps it. */
type Known = { at: number; mtime: number; born: number; answers: Answer[] };
type Found = { path: string; size: number; mtime: number; born: number };

const DAYS = 31, SHOWN = 50, PART = 4 * 1024 * 1024, NOTES = "claude-mem-observer";
const none = (): Tokens => ({ fresh: 0, output: 0, cached: 0 });
const add = (to: Tokens, t: Tokens) => { to.fresh += t.fresh; to.output += t.output; to.cached += t.cached; };
const gone = (e: any) => { if (e.code !== "ENOENT") throw e; }; // a session can end and clean up while we read

async function filesOf(root: string, since: number): Promise<Found[]> {
  const found: Found[] = [];
  // A linked project folder belongs to another profile, so only real folders count.
  const walk = async (dir: string): Promise<void> => {
    for (const x of (await readdir(dir, { withFileTypes: true }).catch(gone)) ?? []) {
      const path = join(dir, x.name);
      if (x.isDirectory()) { await walk(path); continue; }
      if (!x.isFile() || !x.name.endsWith(".jsonl")) continue;
      const s = await stat(path).catch(gone);
      if (s && s.mtimeMs > since) found.push({ path, size: s.size, mtime: s.mtimeMs, born: s.birthtimeMs });
    }
  };
  await walk(root);
  return found;
}

const MARK = Buffer.from('"output_tokens"');
/** What the advisor used is not in the numbers of the answer that asked it. */
function answerOf(line: string): Answer | null {
  let l: any;
  try { l = JSON.parse(line); } catch { return null; }
  const u = l.message?.usage, time = Date.parse(l.timestamp);
  if (l.type !== "assistant" || !u || !l.message.id || !time) return null;
  const all = [u, ...(Array.isArray(u.iterations) ? u.iterations : []).filter((i: any) => i.type === "advisor_message")], sum = (...keys: string[]) => all.reduce((n, x) => n + keys.reduce((m, k) => m + (Number(x[k]) || 0), 0), 0);
  const answer: Answer = [l.message.id, time, sum("input_tokens", "cache_creation_input_tokens"), sum("output_tokens"), sum("cache_read_input_tokens")];
  return answer[2] + answer[3] + answer[4] ? answer : null;
}
/** Reads what was added since the last time. Only a line with token numbers is parsed: a file can have 200 MB. */
async function readOn(f: Found, was: Known | undefined): Promise<Known> {
  const go = was && f.size >= was.at ? was : { at: 0, answers: [] as Answer[] }, answers = new Map(go.answers.map((a) => [a[0], a]));
  let at = go.at, rest: Buffer = Buffer.alloc(0);
  const file = await open(f.path);
  try {
    for (;;) {
      const part = Buffer.allocUnsafe(PART), { bytesRead } = await file.read(part, 0, PART, at + rest.length);
      if (!bytesRead) break;
      const all = Buffer.concat([rest, part.subarray(0, bytesRead)]), end = all.lastIndexOf(10) + 1;
      for (let i = all.indexOf(MARK); i >= 0 && i < end;) {
        const from = all.lastIndexOf(10, i) + 1, to = all.indexOf(10, i), a = answerOf(all.toString("utf8", from, to)), old = a && answers.get(a[0]);
        if (a && (!old || a[3] > old[3])) answers.set(a[0], old ? [a[0], old[1], a[2], a[3], a[4]] : a); // one answer is on several lines, with the same numbers
        i = all.indexOf(MARK, to);
      }
      at += end; rest = all.subarray(end);
    }
  } finally { await file.close(); }
  return { at, mtime: f.mtime, born: f.born, answers: [...answers.values()] };
}

const counting = new Map<Profile, Promise<Record<string, Known>>>();
/** All answers of the last month, by file. The first time takes about 10 seconds, after that only new lines are read. */
function count(profile: Profile, root: string): Promise<Record<string, Known>> {
  const now = counting.get(profile);
  if (now) return now;
  const work = (async () => {
    const name = `tokens-${profile}.json`, since = Date.now() - DAYS * 86_400_000, was = readState<{ files: Record<string, Known> }>(name, { files: {} }).files, files: Record<string, Known> = {}, todo = await filesOf(root, since);
    let changed = Object.keys(was).length !== todo.length;
    const next = async (): Promise<void> => {
      for (let f = todo.pop(); f; f = todo.pop()) {
        const old = was[f.path], same = old && old.mtime === f.mtime && old.at <= f.size;
        const k = same ? old : await readOn(f, old).catch(gone);
        if (!k) continue;
        if (!same) { changed = true; k.answers = k.answers.filter((a) => a[1] > since); }
        files[f.path] = k;
      }
    };
    await Promise.all(Array.from({ length: 4 }, next));
    if (changed) writeState(name, { files });
    return files;
  })().finally(() => counting.delete(profile));
  counting.set(profile, work);
  return work;
}

/** `root` is another folder only in a test. */
export async function tokenUse(profile: Profile, from: number, root = join(dirOf(profile), "projects")): Promise<TokenUse> {
  const files = await count(profile, root), seen = new Set<string>(), uses = new Map<string, Use & { path: string }>(), total = none(), helpers = none();
  /** A session that came from another profile has the answers from before in its file: that account paid for them. */
  const came = new Map(allMoves().filter((m) => m.kind === "whole" && m.to.profile === profile).map((m) => [m.to.id, m.at]));
  for (const [path, k] of Object.entries(files).sort(([a, x], [b, y]) => x.born - y.born || a.length - b.length)) {
    const [dir, name] = path.slice(root.length + 1).split(sep), id = dir.includes(NOTES) ? "" : name.replace(/\.jsonl$/, ""), helper = !path.endsWith(`${sep}${dir}${sep}${name}`);
    for (const [answer, last, fresh, output, cached] of k.answers) {
      if (last <= (came.get(id) ?? 0) || seen.has(answer)) continue;
      seen.add(answer);
      if (last < from) continue;
      let u = uses.get(id);
      if (!u) uses.set(id, (u = { id, title: "", cwd: "", last: 0, path: join(root, dir, `${id}.jsonl`), ...none() }));
      const t = { fresh, output, cached };
      add(u, t); add(total, t); if (helper) add(helpers, t);
      u.last = Math.max(u.last, last);
    }
  }
  const all = [...uses.values()].sort((a, b) => b.fresh + b.output - a.fresh - a.output), rest = none();
  for (const u of all.slice(SHOWN)) add(rest, u);
  const sessions = await Promise.all(all.slice(0, SHOWN).map(async ({ path, ...u }) => { const d = u.id ? await describe(path).catch(gone) : null; return d ? { ...u, title: d.title, cwd: d.cwd } : u; }));
  return { total, helpers, sessions, more: Math.max(0, all.length - SHOWN), rest };
}
