import { HttpError } from "./http.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HOME, gitTop, wrongFolder, type Profile } from "./profile.ts";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, join, slash } from "./path.ts";
import { createInterface } from "node:readline";

/** Codex saves each conversation as sessions/2026/12/31/rollout-<time>-<id>.jsonl in its folder. */
const NAME = /^rollout-[\dT-]+-([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/;
export const codexId = (path: string): string | null => basename(path).match(NAME)?.[1] ?? null;

const known = new Map<string, Map<string, string>>();
async function files(dir: string): Promise<Map<string, string>> {
  const root = join(dir, "sessions"), names = await readdir(root, { recursive: true }).catch((e) => { if (e.code === "ENOENT") return []; throw e; });
  const all = new Map(names.flatMap((n): [string, string][] => { const id = codexId(n); return id ? [[id, join(root, n)]] : []; }));
  known.set(dir, all);
  return all;
}
export async function codexPath(dir: string, id: string): Promise<string | null> {
  const was = known.get(dir)?.get(id);
  if (!was && id[14] !== "7" && known.has(dir)) return null; // most of these are Claude ids; old Codex ids are in the list too
  if (was && await stat(was).then((s) => s.isFile(), () => false)) return was;
  return (await files(dir)).get(id) ?? null;
}

/** The first line for which `pick` finds something. The start of a file never changes, but it can be 1 MB long. */
async function first<T>(path: string, pick: (line: string) => T | undefined): Promise<T | undefined> {
  const input = createReadStream(path, "utf8");
  try { for await (const l of createInterface({ input, crlfDelay: Infinity })) { const found = pick(l); if (found !== undefined) return found; } } finally { input.destroy(); }
}
const headers = new Map<string, { yours: boolean; cwd: string }>(), prompts = new Map<string, string>();
/** Read the whole first line. An unfinished line may be complete the next time we look. */
export async function codexHeader(path: string) {
  if (!codexId(path)) return;
  const known = headers.get(path);
  if (known) return known;
  const header = await first(path, (l) => {
    try {
      const { source, cwd } = JSON.parse(l).payload;
      return { yours: typeof source === "string" && source !== "exec", cwd: typeof cwd === "string" ? slash(cwd) : "" };
    } catch { return null; }
  });
  if (header) headers.set(path, header);
  return header;
}
export async function codexTranscripts(dir: string, since: number): Promise<{ id: string; path: string; mtime: number; size: number }[]> {
  const all = await Promise.all([...(await files(dir))].map(async ([id, path]) => ({ id, path, ...await stat(path).then((s) => ({ mtime: s.mtimeMs, size: s.size }), () => ({ mtime: 0, size: 0 })) })));
  const out: typeof all = [];
  for (const f of all) if (f.mtime > since && (await codexHeader(f.path))?.yours) out.push(f);
  return out.sort((a, b) => b.mtime - a.mtime);
}

const indexes = new Map<string, { at: string; names: Map<string, string> }>();
/** The name that you gave it. Codex keeps all names in one file, the latest last. Empty: it has none, or this is not from Codex. */
export async function codexName(path: string): Promise<string> {
  const id = codexId(path);
  if (!id) return "";
  const file = join(path.slice(0, path.lastIndexOf("/sessions/")), "session_index.jsonl"), is = await stat(file).catch(() => null), at = is ? `${is.mtimeMs} ${is.size}` : "";
  let hit = indexes.get(file);
  if (hit?.at !== at) {
    const names = new Map<string, string>();
    for (const l of (at ? await readFile(file, "utf8") : "").split("\n")) try { const { id, thread_name } = JSON.parse(l); if (typeof thread_name === "string") names.set(id, thread_name); } catch { /* empty, or half written */ }
    indexes.set(file, (hit = { at, names }));
  }
  return hit.names.get(id) ?? "";
}
/** What you wrote first: the title of a conversation without a name. */
export async function codexPrompt(path: string): Promise<string> {
  if (!codexId(path)) return "";
  const text = prompts.get(path) ?? await first<string>(path, (l) => {
    if (!l.includes('"UserMessage"') && !l.includes('"user_message"')) return undefined;
    try {
      const { type, payload } = JSON.parse(l);
      if (type !== "event_msg") return undefined;
      if (payload.type === "user_message") return payload.message?.trim() || undefined;
      if (payload.item?.type === "UserMessage") return payload.item.content.find((c: any) => c.text)?.text.trim() as string | undefined;
    } catch { return undefined; }
  });
  if (text) prompts.set(path, text);
  return text ?? "";
}

/** Start from HEAD. The branch and checkout survive the conversation, including any unsaved edits. */
export async function codexWorktree<T>(profile: Profile, cwd: string, branch: string, start: (path: string) => Promise<T>): Promise<T> {
  if (gitTop(cwd) !== cwd || !/^[a-z0-9-]+$/.test(branch)) throw new HttpError(400, "Choose a Git project for the worktree.");
  const parts = [".local", "share", "hwee", "worktrees"], path = join(HOME, ...parts, branch);
  const wrong = wrongFolder(profile, path);
  if (wrong) throw new HttpError(400, wrong);
  let root = HOME;
  for (const part of parts) {
    root = join(root, part);
    await mkdir(root, { mode: 0o700 }).catch((e) => { if (e.code !== "EEXIST") throw e; });
    if (!(await lstat(root)).isDirectory()) throw new HttpError(400, "The worktree folder must be inside your home folder, without symbolic links.");
  }
  const git = async (dir: string, ...args: string[]) => (await promisify(execFile)("git", args, { cwd: dir, timeout: 60_000 })).stdout.trim();
  const name = `hwee/${branch}`, head = await git(cwd, "rev-parse", "--verify", "HEAD");
  await git(cwd, "worktree", "add", "-b", name, path, head);
  try { return await start(path); }
  catch (e) {
    // A hook or the user may already have put files here. Never force the cleanup.
    try {
      if (await git(path, "branch", "--show-current") !== name || await git(path, "rev-parse", "HEAD") !== head ||
          await git(path, "status", "--porcelain", "--ignored", "--untracked-files=all")) throw new Error("Changed checkout");
      await git(cwd, "worktree", "remove", path);
      await git(cwd, "branch", "-d", name);
    } catch {
      throw new HttpError(e instanceof HttpError ? e.status : 502, `${(e as Error).message} Check Git branch ${name} and worktree ${path}. Hwee could not clean them up safely.`);
    }
    throw e;
  }
}
