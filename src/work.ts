import { execFile } from "node:child_process";
import { createReadStream, existsSync, type Stats } from "node:fs";
import { createHash } from "node:crypto";
import { lstat, readFile, readlink, stat } from "node:fs/promises";
import { dirname, isAbsolute, isNetwork, join, realpath, slash, WINDOWS } from "./path.ts";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { IssueFact, PrFact } from "./agenda-rules.ts";
import { Keep } from "./keep.ts";
import { viewedIn } from "./marks.ts";
import { openFile } from "./open.ts";
import { codexCommand, addressOf, nameOf, prLink, type PrLink } from "./prlinks.ts";
import { gitTop, HOME } from "./profile.ts";
import { isSecret } from "./secrets.ts";

const run = promisify(execFile);

/* ---------- where a session worked ---------- */
/** One command that made a commit: when it ran, in seconds, and its text with its output. */
export type CommitCall = { from: number; to: number; said: string };
export type Trace = { edited: string[]; visited: string[]; prs: PrLink[]; commits: CommitCall[] };

/** The folders a command goes to with `cd`. Knows ~, $HOME and a name set earlier in the same command; any other name is left out. */
export function foldersIn(command: string): string[] {
  const names = new Map([["HOME", HOME]]), out: string[] = [];
  const full = (x: string) => x.replace(/^"|"$/g, "").replace(/^~(?=\/|$)/, HOME).replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => names.get(a ?? b) ?? all);
  for (const m of command.matchAll(/(?:^|[;&|({\n])\s*(?:cd\s+|(?:export\s+)?([A-Za-z_]\w*)=)("[^"\n]*"|[^\s;&|)"'`]+)/g)) {
    const value = full(m[2]), to = slash(value);
    if (m[1]) { if (/[$`]/.test(value)) names.delete(m[1]); else names.set(m[1], value); }
    else if (isAbsolute(to) && !isNetwork(to) && !/[$`]/.test(to)) out.push(to);
  }
  return out;
}
const traces = new Map<string, { size: number; mtime: number; value: Trace }>();
/**
 * The folders a conversation touched and its pull requests, latest first. A session often starts in the
 * main checkout and edits in a worktree, so its start folder alone is not enough. Reads the whole file.
 */
export async function trace(path: string): Promise<Trace> {
  const { size, mtimeMs } = await stat(path);
  const hit = traces.get(path);
  if (hit && hit.size === size && hit.mtime === mtimeMs) return hit.value;
  const edited = new Set<string>(), visited = new Set<string>(), prs = new Map<string, PrLink>(), commits: CommitCall[] = [], asked = new Map<string, CommitCall>();
  const add = <T>(set: Set<T>, x: T) => { set.delete(x); set.add(x); }; // the latest goes last
  for await (const l of createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity })) {
    const cwd = l.match(/"cwd":"((?:[^"\\]|\\.)+)"/)?.[1];
    if (cwd) try { add(visited, slash(JSON.parse(`"${cwd}"`))); } catch { /* half-written */ }
    const codex = codexCommand(l);
    if (codex) {
      const { command, output, at, from, links, cwd } = codex;
      if (cwd) add(visited, slash(cwd));
      for (const dir of foldersIn(command)) add(visited, dir);
      if (at && /\bgit\b[^\n;&|]*\bcommit\b/.test(command)) commits.push({ from, to: at, said: `${command}\n${output.slice(0, 50_000)}` });
      for (const link of links) { const key = nameOf(link); prs.delete(key); prs.set(key, link); }
      continue;
    }
    if (!/"type":"pr-link"|"name":"(?:Edit|MultiEdit|Write|NotebookEdit|Bash|PowerShell)"/.test(l) && !(asked.size && l.includes('"tool_result"'))) continue;
    let line: any;
    try { line = JSON.parse(l); } catch { continue; } // half-written last line
    const at = Date.parse(line.timestamp) / 1000; // some lines are copies of earlier ones, and those have no time
    const pr = line.type === "pr-link" && prLink(line.prUrl);
    if (pr) { const key = nameOf(pr); prs.delete(key); prs.set(key, pr); }
    for (const b of Array.isArray(line.message?.content) ? line.message.content : []) {
      const call = at && b?.type === "tool_result" && asked.get(b.tool_use_id);
      if (call) { asked.delete(b.tool_use_id); commits.push({ ...call, to: at, said: `${call.said}\n${JSON.stringify(b.content ?? "").slice(0, 50_000)}` }); }
      if (b?.type !== "tool_use") continue;
      const file = b.input?.file_path ?? b.input?.notebook_path;
      if (b.name === "Bash" || b.name === "PowerShell") {
        const command = String(b.input?.command ?? "");
        for (const dir of foldersIn(command)) add(visited, dir);
        if (at && /\bgit\b[^\n;&|]*\bcommit\b/.test(command)) asked.set(b.id, { from: at, to: 0, said: command });
      } else if (typeof file === "string" && isAbsolute(file) && !isNetwork(file)) add(edited, dirname(file));
    }
  }
  const value = { edited: [...edited].reverse(), visited: [...visited].reverse(), prs: [...prs.values()].reverse(), commits };
  traces.set(path, { size, mtime: mtimeMs, value });
  if (traces.size > 50) traces.delete(traces.keys().next().value!);
  return value;
}

/* ---------- changes ---------- */
export type Change = { path: string; old?: string; kind: "added" | "changed" | "deleted" | "renamed" | "untracked"; plus: number; minus: number; binary: boolean; hidden: boolean;
  /** How the file looks now, and if you ticked it as viewed. "again" means it changed after that. */ stamp?: string; viewed?: "yes" | "again" };
export type Folder = { path: string; branch: string; base: string; commits: number; branchFiles: Change[]; openFiles: Change[]; more: number;
  /** What this session committed itself, also when it is in the main branch already. */ mine: Change[]; mineCommits: number; mineMore: number };
export type Scope = "branch" | "open" | "session";
export const MAX_FILES = 300;
const MAX_DIFF = 400_000;
/** Reading must never hold a lock that a session needs for its commit, and never start a program from the repo's settings. */
export const git = async (cwd: string, args: string[], ok: number[] = []): Promise<string> => {
  try {
    const { stdout } = await run("git", ["--no-optional-locks", "--literal-pathspecs", "-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "-C", cwd, ...args], { timeout: 20_000, maxBuffer: 64_000_000, env: { ...process.env, LC_ALL: "C.UTF-8", LANGUAGE: "" } }); // in English: src/clean.ts reads why it fails
    return stdout;
  } catch (e: any) { if (ok.includes(e.code)) return e.stdout; throw e; }
};
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "-M"];

export function parseChanges(numstat: string, names: string): Change[] {
  const counts = new Map<string, [string, string]>(), n = numstat.split("\0");
  for (let i = 0; i < n.length && n[i]; i++) {
    const [plus, minus, path] = n[i].split("\t");
    if (path) counts.set(path, [plus, minus]); else { counts.set(n[i + 2], [plus, minus]); i += 2; } // renamed: old and new name follow
  }
  const out: Change[] = [], s = names.split("\0");
  for (let i = 0; i < s.length && s[i]; i += 2) {
    const letter = s[i][0], moved = letter === "R" || letter === "C";
    const old = moved ? s[i + 1] : undefined, path = moved ? s[++i + 1] : s[i + 1];
    const [plus, minus] = counts.get(path) ?? ["0", "0"];
    out.push({ path, ...(old ? { old } : {}), kind: moved ? "renamed" : letter === "A" ? "added" : letter === "D" ? "deleted" : "changed", plus: Number(plus) || 0, minus: Number(minus) || 0, binary: plus === "-", hidden: isSecret(path) || isSecret(old ?? "") });
  }
  return out;
}
/** The branch that work goes back to, as this computer last fetched it. */
async function mainRef(cwd: string): Promise<string | null> {
  const set = (await git(cwd, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).catch(() => "")).trim();
  for (const ref of [set, "origin/main", "origin/master", "main", "master"]) if (ref && await git(cwd, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]).then(() => true, () => false)) return ref;
  return null;
}
async function baseOf(cwd: string): Promise<{ ref: string; sha: string }> {
  const ref = await mainRef(cwd);
  const sha = ref ? (await git(cwd, ["merge-base", ref, "HEAD"]).catch(() => "")).trim() : "";
  return sha ? { ref: ref!, sha } : { ref: "", sha: "HEAD" };
}
/** For Git a file behind a linked folder is gone, and only the link itself is there. */
async function noLinkAbove(cwd: string, path: string): Promise<boolean> {
  for (let at = dirname(path); at !== "."; at = dirname(at)) if (!(await lstat(join(cwd, at)).catch(() => null))?.isDirectory()) return false;
  return true;
}
/** A file or a link of the repo, as it is on the disk. Never what a link leads to: that can be a file with keys. */
async function lookAt(cwd: string, path: string): Promise<Stats | null> {
  const info = await lstat(join(cwd, path)).catch(() => null);
  return info && (info.isFile() || info.isSymbolicLink()) && await noLinkAbove(cwd, path) ? info : null;
}
/** The content as Git keeps it: of a link its address. Null when it cannot be read, or is not what `lookAt` saw any more. */
async function contentOf(cwd: string, path: string, info: Stats): Promise<Buffer | null> {
  const full = join(cwd, path);
  if (info.isSymbolicLink()) return WINDOWS ? readlink(full).then((to) => Buffer.from(to.replaceAll("\\", "/")), () => null) : readlink(full, { encoding: "buffer" }).catch(() => null);
  const handle = await openFile(full).catch(() => null);
  try {
    // A folder above it can be a link since the look, also only for the moment of the opening. Then the name leads to another file than the handle.
    const mine = await handle?.stat({ bigint: true });
    if (!mine?.isFile() || !await noLinkAbove(cwd, path)) return null;
    const there = await lstat(full, { bigint: true });
    return there.dev === mine.dev && there.ino === mine.ino ? await handle!.readFile() : null;
  } catch { return null; } finally { await handle?.close().catch(() => {}); }
}
async function untracked(cwd: string): Promise<Change[]> {
  const names = (await git(cwd, ["ls-files", "-o", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  return Promise.all(names.map(async (path, i): Promise<Change> => {
    const info = i < MAX_FILES ? await lookAt(cwd, path) : null, hidden = isSecret(path);
    const data = info && !hidden && info.size < 1_000_000 ? await contentOf(cwd, path, info) : null;
    const binary = Boolean(data?.subarray(0, 8000).includes(0));
    return { path, kind: "untracked", plus: data && !binary && data.length ? data.toString("latin1").split("\n").length - (data.at(-1) === 10 ? 1 : 0) : 0, minus: 0, binary, hidden };
  }));
}
const stamps = new Map<string, { at: string; stamp: string }>();
/** Another text gives another stamp. A file that was only saved again keeps it. */
async function stampOf(folder: string, c: Change): Promise<string> {
  const path = join(folder, c.path), info = await lookAt(folder, c.path);
  if (!info) return "gone";
  const at = `${info.size}-${Math.round(info.mtimeMs)}`;
  if (c.hidden || info.size > 5_000_000) return at; // nothing about the text of a file with keys leaves this computer
  let hit = stamps.get(path);
  if (hit?.at !== at) {
    const data = await contentOf(folder, c.path, info);
    if (!data) return "gone";
    stamps.set(path, (hit = { at, stamp: createHash("sha1").update(data).digest("hex") }));
    if (stamps.size > 5_000) stamps.delete(stamps.keys().next().value!);
  }
  return hit.stamp;
}
async function withViewed(folder: string, files: Change[]): Promise<Change[]> {
  const seen = viewedIn(folder);
  return Promise.all(files.map(async (c) => {
    const stamp = await stampOf(folder, c), was = seen.get(c.path);
    return { ...c, stamp, ...(was ? { viewed: was === stamp ? "yes" as const : "again" as const } : {}) };
  }));
}
const compare = async (path: string, ...from: string[]) => parseChanges(...(await Promise.all([git(path, [...DIFF, "--numstat", "-z", ...from, "--"]), git(path, [...DIFF, "--name-status", "-z", ...from, "--"])])));

type Run = { from: string; to: string; count: number };
const EMPTY = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"; // the tree without files, for the first commit of a repo
/**
 * The commits this session made. Every session commits with the same name, so Git alone cannot tell. A commit counts when it was made
 * while a commit command of the session ran, and that command or its output has its id or its title. Commits that follow
 * each other are one run. A commit of someone else between two of them starts a new run, so its lines never show here.
 */
async function ownRuns(cwd: string, calls: CommitCall[]): Promise<Run[]> {
  if (!calls.length) return [];
  const since = Math.floor(Math.min(...calls.map((c) => c.from))) - 1, runs: Run[] = [];
  const log = await git(cwd, ["log", "--topo-order", "--reverse", "--no-merges", `--since=${since}`, "--format=%H%x09%P%x09%ct%x09%s", "--branches", "--remotes", "--tags", "HEAD"]);
  for (const l of log.split("\n")) {
    const [sha, parent, at, ...rest] = l.split("\t"), title = rest.join("\t"), time = Number(at);
    if (!sha || !calls.some((c) => time >= Math.floor(c.from) && time <= Math.ceil(c.to) && (c.said.includes(sha.slice(0, 7)) || (title && c.said.includes(title))))) continue;
    const run = runs.find((r) => r.to === parent);
    if (run) { run.to = sha; run.count++; } else runs.push({ from: parent || EMPTY, to: sha, count: 1 });
  }
  return runs;
}
/** The files of all runs. A file in more than one run is there once, with its lines counted together. */
async function ownFiles(cwd: string, runs: Run[]): Promise<Change[]> {
  const files = new Map<string, Change>();
  for (const r of runs) for (const c of await compare(cwd, r.from, r.to)) {
    const was = files.get(c.path);
    files.set(c.path, was ? { ...was, kind: c.kind === "deleted" ? "deleted" : was.kind === "deleted" ? "changed" : was.kind, plus: was.plus + c.plus, minus: was.minus + c.minus, binary: was.binary || c.binary, hidden: was.hidden || c.hidden } : c);
  }
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}
async function readFolder(path: string): Promise<Folder> {
  const { ref, sha } = await baseOf(path), between = (from: string) => compare(path, from);
  const [branch, commits, all, open, fresh] = await Promise.all([
    git(path, ["rev-parse", "--abbrev-ref", "HEAD"]), git(path, ["rev-list", "--count", `${sha}..HEAD`]), between(sha), between("HEAD"), untracked(path),
  ]);
  const branchFiles = [...all, ...fresh], openFiles = [...open, ...fresh];
  const [some, unsaved] = await Promise.all([branchFiles, openFiles].map((files) => withViewed(path, files.slice(0, MAX_FILES))));
  return { path, branch: branch.trim(), base: ref, commits: Number(commits), branchFiles: some, openFiles: unsaved, more: Math.max(0, branchFiles.length - MAX_FILES), mine: [], mineCommits: 0, mineMore: 0 };
}
/** The Git folder around a folder that is gone. */
function holderOf(dir: string): string | null {
  if (existsSync(dir)) return null;
  let at = dir;
  while (at !== dirname(at) && !existsSync(at)) at = dirname(at);
  return gitTop(at);
}
/** Every checkout this session worked in, and what it committed in each repo. The one it edited last comes first, a clean one goes last. */
export async function readChanges(dirs: string[], calls: CommitCall[] = []): Promise<Folder[]> {
  const tops = [...new Set(dirs.slice(0, 300).map(gitTop))].filter((t) => t !== null).slice(0, 8);
  const found = await Promise.all(tops.map((t) => readFolder(t).catch(() => null))); // a repo without a commit has nothing to compare
  const rank = (f: Folder) => (f.branchFiles.length ? 2 : f.mine.length ? 1 : 0), order = (list: Folder[]) => list.sort((a, b) => rank(b) - rank(a));
  const folders = order(found.filter((f) => f !== null)), repos = new Set<string>(), held = new Set<Folder>();
  // A worktree that is gone lay in a repo that still has its commits. What else is changed in that repo is not from this session.
  if (calls.length) for (const top of [...new Set(dirs.slice(0, 300).map(holderOf))].filter((t) => t !== null && !tops.includes(t)).slice(0, 8)) {
    const f = await readFolder(top!).catch(() => null);
    if (f) { const only = { ...f, branch: "", commits: 0, branchFiles: [], openFiles: [], more: 0 }; held.add(only); folders.push(only); }
  }
  if (calls.length) for (const f of folders) {
    const repo = await git(f.path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (repos.has(repo)) continue; // two checkouts of one repo have the same commits
    repos.add(repo);
    const runs = await ownRuns(f.path, calls), files = await ownFiles(f.path, runs);
    Object.assign(f, { mine: await withViewed(f.path, files.slice(0, MAX_FILES)), mineCommits: runs.reduce((n, r) => n + r.count, 0), mineMore: Math.max(0, files.length - MAX_FILES) });
  }
  return order(folders.filter((f) => !held.has(f) || f.mine.length));
}
/** `files`: the new file of each part of the change, for the colours of its lines. `lines` is how many lines of `text` that part has. */
export type FileDiff = { text: string; cut: boolean; files: { lines: number; file: string | null }[] };
export async function readDiff(cwd: string, scope: Scope, path: string, old?: string, calls: CommitCall[] = []): Promise<FileDiff | "missing" | "hidden"> {
  if (isSecret(path) || isSecret(old ?? "")) return "hidden";
  // Exactly this one file: the name of a folder would give the text of every file in it, also the hidden ones.
  const read = async (between: string[], names: string[]) => { const from = [...between, "--", ...names]; return path && (await git(cwd, [...DIFF, "--name-only", "-z", ...from])) === `${path}\0` ? git(cwd, [...DIFF, ...from]) : ""; };
  if (scope === "session") {
    const parts: Part[] = [];
    for (const r of await ownRuns(cwd, calls)) {
      const text = linesOf((old && (await read([r.from, r.to], [old, path]))) || (await read([r.from, r.to], [path])));
      if (text !== null) parts.push({ text, file: text ? await fileIn(cwd, r.to, path) : null });
    }
    return parts.length ? joinParts(parts) : "missing";
  }
  let text = await read([scope === "open" ? "HEAD" : (await baseOf(cwd)).sha], [...(old ? [old] : []), path]);
  // Not in Git yet. Git itself must name the file, so a path outside this folder cannot be read.
  if (!text && path && (await git(cwd, ["ls-files", "-o", "--exclude-standard", "-z", "--", path])) === `${path}\0`) text = await git(cwd, [...DIFF, "--no-index", "--", "/dev/null", path], [1]);
  const lines = linesOf(text);
  return lines === null ? "missing" : joinParts([{ text: lines, file: lines ? await fileNow(cwd, path) : null }]);
}
/** The changed parts, without the lines about the file itself. Null when nothing changed. */
export const linesOf = (text: string) => { if (!text) return null; const at = text.search(/^@@/m); return at < 0 ? "" : text.slice(at).replace(/\n$/, ""); };
export const shorten = (text: string) => (text.length > MAX_DIFF ? text.slice(0, text.lastIndexOf("\n", MAX_DIFF)) : text);
type Part = { text: string; file: string | null };
/** One text of all parts. The files together stay below five times its limit. */
function joinParts(parts: Part[]): FileDiff {
  const some = parts.filter((p) => p.text), text = some.map((p) => p.text).join("\n");
  let room = 5 * MAX_DIFF;
  const files = some.map(({ text, file }) => ({ lines: text.split("\n").length, file: file !== null && (room -= file.length) >= 0 ? file : null }));
  return { text: shorten(text), cut: text.length > MAX_DIFF, files };
}
const notLong = (text: string) => (text.length > MAX_DIFF ? null : text);
/** The file as it is in a commit. Null when it is not there, or too long for colours. */
const fileIn = (cwd: string, commit: string, path: string) => git(cwd, ["cat-file", "blob", `${commit}:${path}`]).then(notLong, () => null);
/** The file as it is now. Never through a link: a link in the repo can lead to a file with keys, and Git shows only its address. */
async function fileNow(cwd: string, path: string): Promise<string | null> {
  try {
    const at = join(await realpath(cwd), path);
    if ((await realpath(at)) !== at || (await stat(at)).size > 4 * MAX_DIFF) return null; // a letter has up to 4 bytes
    return notLong(await readFile(at, "utf8"));
  } catch { return null; } // deleted
}

/* ---------- pull requests ---------- */
export type Check = { name: string; url: string; state: "good" | "bad" | "wait" | "skip"; seconds: number };
export type Talk = { who: string; at: number; kind: "comment" | "approved" | "changes" | "reviewed"; text: string };
/** One shape for both platforms: only the file that reads a platform knows where an answer came from. */
export type Pr = PrLink & {
  url: string; title: string; state: "open" | "draft" | "merged" | "closed"; author: string; base: string; head: string; text: string; made: number; ended: number; endedBy: string;
  review: "approved" | "changes" | "none"; reviewers: { who: string; kind: Talk["kind"] }[]; conflict: "yes" | "no" | "unknown";
  checks: Check[]; commits: { id: string; url: string; title: string; who: string; at: number }[]; talk: Talk[]; /** Null: not known. */ files: number | null; plus: number; minus: number; /** Tasks that are still open. Only Bitbucket has them. */ tasks?: number; /** This login may not read what ran for it, so no checks does not mean that nothing ran. */ unread?: true;
  /** Its labels. Only GitHub has them. */ labels?: string[];
  error?: string; /** Claude has to be connected first: the page shows the way to it. */ connect?: true; /** The platform failed now, so this is its answer from before. */ old?: { at: number; why: string };
};
const FIELDS = "title,url,state,isDraft,author,baseRefName,headRefName,body,createdAt,mergedAt,mergedBy,closedAt,reviewDecision,latestReviews,reviews,comments,commits,mergeable,statusCheckRollup,changedFiles,additions,deletions,labels";
const time = (t: unknown) => Date.parse(String(t)) || 0;
const who = (x: any) => String(x?.login || x?.name || "someone");
const REVIEW: Record<string, Talk["kind"]> = { APPROVED: "approved", CHANGES_REQUESTED: "changes" };
const reviewKind = (r: any) => REVIEW[r.state] ?? "reviewed";

function toChecks(raw: any[]): Check[] {
  const latest = new Map<string, any>(); // a check that ran twice counts once, with its last result
  for (const c of raw) {
    const key = c.context ?? `${c.workflowName}/${c.name}`, was = latest.get(key);
    if (!was || String(c.startedAt ?? "") >= String(was.startedAt ?? "")) latest.set(key, c);
  }
  return [...latest.values()].map((c) => {
    const result = c.context ? c.state : c.status === "COMPLETED" ? c.conclusion : "PENDING", url = String(c.detailsUrl ?? c.targetUrl ?? "");
    const state = result === "SUCCESS" ? "good" : ["PENDING", "EXPECTED"].includes(result) ? "wait" : ["SKIPPED", "NEUTRAL"].includes(result) ? "skip" : "bad";
    return { name: String(c.context ?? (c.workflowName ? `${c.workflowName} / ${c.name}` : c.name)), url: url.startsWith("https://") ? url : "", state, seconds: Math.max(0, Math.round((time(c.completedAt) - time(c.startedAt)) / 1000)) || 0 };
  });
}
/** `gh pr view` gives a list, the GraphQL search gives `nodes`. */
const labelsOf = (raw: any): { labels?: string[] } => { const all: any[] = Array.isArray(raw) ? raw : raw?.nodes ?? []; const names = all.map((l) => String(l?.name ?? "")).filter(Boolean).slice(0, 20); return names.length ? { labels: names } : {}; };
export function toPr(link: PrLink, raw: any): Pr {
  const last: any[] = raw.latestReviews ?? [], said = (state: string) => raw.reviewDecision === state || (!raw.reviewDecision && last.some((r) => r.state === state));
  const talk: Talk[] = [
    ...(raw.comments ?? []).filter((c: any) => !c.isMinimized).map((c: any) => ({ who: who(c.author), at: time(c.createdAt), kind: "comment", text: String(c.body) })),
    ...(raw.reviews ?? []).filter((r: any) => r.state !== "PENDING").map((r: any) => ({ who: who(r.author), at: time(r.submittedAt), kind: reviewKind(r), text: String(r.body ?? "") })),
  ];
  return {
    ...link, url: String(raw.url), title: String(raw.title), state: raw.state === "MERGED" ? "merged" : raw.state === "CLOSED" ? "closed" : raw.isDraft ? "draft" : "open",
    author: who(raw.author), base: String(raw.baseRefName), head: String(raw.headRefName), text: String(raw.body ?? ""), made: time(raw.createdAt), ended: time(raw.mergedAt) || time(raw.closedAt), endedBy: raw.mergedBy ? who(raw.mergedBy) : "",
    review: said("CHANGES_REQUESTED") ? "changes" : said("APPROVED") ? "approved" : "none", reviewers: last.map((r) => ({ who: who(r.author), kind: reviewKind(r) })),
    conflict: raw.mergeable === "CONFLICTING" ? "yes" : raw.mergeable === "MERGEABLE" ? "no" : "unknown", checks: toChecks(raw.statusCheckRollup ?? []),
    commits: (raw.commits ?? []).map((c: any) => ({ id: String(c.oid).slice(0, 7), url: `${raw.url}/commits/${String(c.oid).slice(0, 7)}`, title: String(c.messageHeadline), who: who(c.authors?.[0]), at: time(c.committedDate) })),
    talk: talk.sort((a, b) => a.at - b.at), files: raw.changedFiles ?? 0, plus: raw.additions ?? 0, minus: raw.deletions ?? 0, ...labelsOf(raw.labels),
  };
}
const gh = async (args: string[]) => JSON.parse((await run("gh", args, { cwd: HOME, timeout: 20_000, maxBuffer: 64_000_000 })).stdout);
export const ghError = (e: any) => (e.code === "ENOENT" ? "The GitHub program is not installed." : e.killed ? "GitHub did not answer in 20 seconds." : String(e.stderr ?? "").trim().split("\n")[0].slice(0, 200) || "GitHub did not answer.");
/** Nothing is known but its address. */
export const without = (link: PrLink, error: string): Pr => ({ ...toPr(link, { url: addressOf(link), title: `Pull request #${link.number}` }), error });
const prs = new Keep<Pr>();
/** GitHub is asked when a session opens, when Claude finishes and when you open the panel. */
export async function readPr(link: PrLink, fresh = false): Promise<Pr> {
  const { value, at, error } = await prs.get(nameOf(link), async () => toPr(link, await gh(["pr", "view", String(link.number), "--repo", link.repo, "--json", FIELDS])), fresh);
  if (value) return error ? { ...value, old: { at, why: ghError(error) } } : value;
  return without(link, ghError(error));
}
/** What is kept of it, without a question to GitHub. */
export const peekPr = (link: PrLink): Pr | undefined => prs.peek(nameOf(link)).value;

/* ---------- what is yours on GitHub ---------- */
/** For the to-do list: what you opened, what waits for your review, and the issues that are yours. Not more than 30 of each. */
export type Yours = { login: string; prs: PrFact[]; issues: IssueFact[] };
const YOURS = `fragment P on PullRequest { number title url isDraft updatedAt reviewDecision mergeable author { login } repository { nameWithOwner } latestReviews(first: 20) { nodes { state } } labels(first: 20) { nodes { name } } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
query { viewer { login }
  mine: search(query: "is:open is:pr author:@me archived:false", type: ISSUE, first: 30) { nodes { ...P } }
  asked: search(query: "is:open is:pr review-requested:@me archived:false", type: ISSUE, first: 30) { nodes { ...P } }
  issues: search(query: "is:open is:issue assignee:@me archived:false", type: ISSUE, first: 30) { nodes { ... on Issue { number title url updatedAt repository { nameWithOwner } labels(first: 20) { nodes { name } } } } } }`;
const ROLLUP: Record<string, PrFact["checks"]> = { SUCCESS: "good", FAILURE: "bad", ERROR: "bad", PENDING: "wait", EXPECTED: "wait" };
export function toYours(data: any): Yours {
  const login = String(data.viewer?.login ?? "");
  const fact = (asked: boolean) => (raw: any): PrFact[] => {
    const link = prLink(raw?.url), last: any[] = raw?.latestReviews?.nodes ?? [], said = (state: string) => raw.reviewDecision === state || (!raw.reviewDecision && last.some((r) => r.state === state));
    return link ? [{ link, title: String(raw.title), url: String(raw.url), author: who(raw.author), mine: who(raw.author) === login, asked, state: raw.isDraft ? "draft" : "open", review: said("CHANGES_REQUESTED") ? "changes" : said("APPROVED") ? "approved" : "none",
      conflict: raw.mergeable === "CONFLICTING", checks: ROLLUP[raw.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state] ?? "none", at: time(raw.updatedAt), ...labelsOf(raw.labels) }] : [];
  };
  const issues = (data.issues?.nodes ?? []).flatMap((raw: any): IssueFact[] => (raw?.url && raw.repository ? [{ repo: String(raw.repository.nameWithOwner), number: Number(raw.number), title: String(raw.title), url: String(raw.url), at: time(raw.updatedAt), ...labelsOf(raw.labels) }] : []));
  return { login, prs: [...(data.mine?.nodes ?? []).flatMap(fact(false)), ...(data.asked?.nodes ?? []).flatMap(fact(true))], issues };
}
/** One request for all three lists. It throws what `ghError` can read. */
export const readYours = async (): Promise<Yours> => toYours((await gh(["api", "graphql", "-f", `query=${YOURS}`])).data ?? {});

/** `text` is null when there are no lines to show: an image, or a very large change. `blob` is the name of the file with this content, only from GitHub. */
export type PrFile = Change & { text: string | null; blob?: string };
export const toPrFile = (f: any): PrFile => {
  const hidden = isSecret(f.filename) || isSecret(f.previous_filename ?? "");
  return { path: f.filename, ...(f.previous_filename ? { old: f.previous_filename } : {}), kind: f.status === "added" ? "added" : f.status === "removed" ? "deleted" : f.status === "renamed" ? "renamed" : "changed", plus: f.additions, minus: f.deletions, binary: !f.patch && !f.changes && f.status !== "renamed", hidden, text: hidden ? null : f.patch ?? null, ...(!hidden && f.patch && f.status !== "removed" && f.sha ? { blob: String(f.sha) } : {}) };
};
export async function readPrFiles(link: PrLink): Promise<PrFile[] | { error: string }> {
  const page = (n: number) => gh(["api", `repos/${link.repo}/pulls/${link.number}/files?per_page=100&page=${n}`]);
  try {
    const files: any[] = [];
    for (let n = 1; n <= MAX_FILES / 100; n++) { const some = await page(n); files.push(...some); if (some.length < 100) break; }
    const list = files.map(toPrFile);
    for (const f of list) if (f.blob) { shown.delete(`${link.repo} ${f.blob}`); shown.add(`${link.repo} ${f.blob}`); }
    while (shown.size > 5_000) shown.delete(shown.values().next().value!);
    return list;
  } catch (e) { return { error: ghError(e) }; }
}
/** The files whose lines went to the page. Only these can be asked for as a whole: so never a file that can hold keys. */
const shown = new Set<string>(), blobs = new Map<string, Promise<string | null>>();
/** The whole new file of a pull request, for the colours. What has this name never changes, so GitHub is asked once. */
export function readPrFile(link: Pick<PrLink, "repo">, blob: string): Promise<string | null> {
  const key = `${link.repo} ${blob}`, had = blobs.get(key);
  if (had) return had;
  if (!shown.has(key)) return Promise.resolve(null);
  const job = gh(["api", `repos/${link.repo}/git/blobs/${blob}`]).then((b) => (b.encoding === "base64" ? notLong(Buffer.from(b.content, "base64").toString("utf8")) : null));
  blobs.set(key, job); job.catch(() => blobs.delete(key));
  if (blobs.size > 30) blobs.delete(blobs.keys().next().value!);
  return job;
}
