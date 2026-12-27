import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, sep } from "node:path";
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
  if (id[14] !== "7") return null; // an id of Claude Code, and many ask with one: that needs no look at the disk
  const was = known.get(dir)?.get(id);
  if (was && await stat(was).then((s) => s.isFile(), () => false)) return was;
  return (await files(dir)).get(id) ?? null;
}

/** The first line for which `pick` finds something. The start of a file never changes, but it can be 1 MB long. */
async function first<T>(path: string, pick: (line: string) => T | undefined): Promise<T | undefined> {
  const input = createReadStream(path, "utf8");
  try { for await (const l of createInterface({ input, crlfDelay: Infinity })) { const found = pick(l); if (found !== undefined) return found; } } finally { input.destroy(); }
}
const sources = new Map<string, boolean>(), prompts = new Map<string, string>();
/** One that you started. `codex exec` is a program that asks Codex, and a helper of Codex has an object here. */
async function isYours(path: string): Promise<boolean> {
  let yours = sources.get(path);
  if (yours === undefined) {
    const source = await first(path, (l) => { try { return JSON.parse(l).payload?.source ?? null; } catch { return null; } });
    if (source === undefined) return false; // still empty
    sources.set(path, (yours = typeof source === "string" && source !== "exec"));
  }
  return yours;
}
export async function codexTranscripts(dir: string, since: number): Promise<{ id: string; path: string; mtime: number; size: number }[]> {
  const all = await Promise.all([...(await files(dir))].map(async ([id, path]) => ({ id, path, ...await stat(path).then((s) => ({ mtime: s.mtimeMs, size: s.size }), () => ({ mtime: 0, size: 0 })) })));
  const out: typeof all = [];
  for (const f of all) if (f.mtime > since && await isYours(f.path)) out.push(f);
  return out.sort((a, b) => b.mtime - a.mtime);
}

const indexes = new Map<string, { at: string; names: Map<string, string> }>();
/** The name that you gave it. Codex keeps all names in one file, the latest last. Empty: it has none, or this is not from Codex. */
export async function codexName(path: string): Promise<string> {
  const id = codexId(path);
  if (!id) return "";
  const file = join(path.slice(0, path.lastIndexOf(`${sep}sessions${sep}`)), "session_index.jsonl"), is = await stat(file).catch(() => null), at = is ? `${is.mtimeMs} ${is.size}` : "";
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
  const text = prompts.get(path) ?? await first(path, (l) => { if (!l.includes('"UserMessage"')) return undefined; try { return (JSON.parse(l).payload.item.content as any[]).find((c) => c.text)?.text.trim() as string | undefined; } catch { return undefined; } });
  if (text) prompts.set(path, text);
  return text ?? "";
}
/** The turn that an answer belongs to. A copy of a conversation of Codex ends with a whole turn. */
export const codexTurn = (path: string, item: string): Promise<string | undefined> => first(path, (l) => { if (!l.includes(item)) return undefined; try { const { payload: p } = JSON.parse(l); return p.item?.id === item ? p.turn_id as string : undefined; } catch { return undefined; } });
