import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, dirname, join, realpath, resolve, slash, WINDOWS } from "./path.ts";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { FILES_DIR, HOME, dirOf, type Profile } from "./profile.ts";
import { closed } from "./secrets.ts";
import { toItems, toolSummary } from "./transcript.ts";

const run = promisify(execFile);

/* ---------- files you attach ---------- */
export const MAX_UPLOAD = 30_000_000;
const KEEP_MS = 30 * 86_400_000;

/** A name that is safe in a path and inside @"...". */
export const fileName = (name: string): string => basename(name.replace(/[\p{C}"\\]/gu, "").replace(/[\u2028\u2029]/g, "")).trim().slice(-120).replace(/^\.+$/, "") || "file";

/** Each file gets its own folder, so two files with one name both stay. */
export async function saveFile(name: string, body: Readable): Promise<string> {
  const dir = join(FILES_DIR, randomBytes(4).toString("hex"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, fileName(name));
  let size = 0;
  try {
    await pipeline(body, async function* (chunks) { for await (const c of chunks) { size += c.length; if (size > MAX_UPLOAD) throw new Error("TOO_LARGE"); yield c; } }, createWriteStream(path, { mode: 0o600 }));
  } catch (e) { await rm(dir, { recursive: true, force: true }); throw e; }
  return path;
}
/** Attached files older than 30 days go, as old conversations do in Claude Code. */
export async function sweepFiles(now = Date.now()): Promise<void> {
  for (const name of await readdir(FILES_DIR).catch(() => [])) {
    if (!/^[0-9a-f]{8}$/.test(name)) continue;
    const dir = join(FILES_DIR, name);
    if (now - (await stat(dir)).mtimeMs > KEEP_MS) await rm(dir, { recursive: true, force: true });
  }
}

/* ---------- files for the @ menu ---------- */
const MAX_FILES = 50_000;
const SKIP = new Set(["node_modules", "__pycache__", "dist", "build"]);
const lists = new Map<string, { at: number; value: Promise<string[]> }>();

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  let level = [""];
  for (let depth = 0; depth < 5 && level.length && out.length < MAX_FILES; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      for (const e of await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])) {
        if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
        if (e.isDirectory()) next.push(`${dir}${e.name}/`);
        else if (e.isFile()) out.push(`${dir}${e.name}`);
      }
      if (out.length >= MAX_FILES) break;
    }
    out.push(...next);
    level = next;
  }
  return out;
}

/** Files Git knows or would add, so ignored folders stay out. Outside Git: five levels deep. */
function listFiles(cwd: string): Promise<string[]> {
  const hit = lists.get(cwd);
  if (hit && Date.now() - hit.at < 15_000) return hit.value;
  const value = run("git", ["-C", cwd, "ls-files", "-co", "--exclude-standard", "-z"], { maxBuffer: 64_000_000 }).then(({ stdout }) => {
    const files = stdout.split("\0").filter(Boolean);
    const dirs = new Set<string>();
    for (const f of files) for (let i = f.indexOf("/"); i > 0; i = f.indexOf("/", i + 1)) dirs.add(f.slice(0, i + 1));
    return [...dirs, ...files];
  }, () => walk(cwd));
  lists.set(cwd, { at: Date.now(), value });
  value.catch(() => lists.delete(cwd));
  return value;
}

export function rankFiles(files: string[], q: string, limit = 40): string[] {
  const want = q.toLowerCase();
  if (!want) return files.filter((f) => !f.slice(0, -1).includes("/")).sort().slice(0, limit);
  const rank = (f: string): number => {
    const path = f.toLowerCase(), name = basename(path);
    if (name.startsWith(want) || path.startsWith(want)) return 0;
    if (name.includes(want)) return 1;
    if (path.includes(want)) return 2;
    let at = 0;
    for (const c of path) if (c === want[at]) at++;
    return at === want.length ? 3 : 4;
  };
  return files.map((f) => [rank(f), f] as const).filter(([r]) => r < 4).sort((a, b) => a[0] - b[0] || a[1].length - b[1].length || a[1].localeCompare(b[1])).slice(0, limit).map(([, f]) => f);
}
export const findFiles = async (cwd: string, q: string) => rankFiles(await listFiles(cwd), q);

/* ---------- Markdown files ---------- */
const DOC = /\.(md|markdown)$/i;
export const MAX_DOC = 1_000_000;
export const findDocs = async (cwd: string, q: string) => rankFiles((await listFiles(cwd)).filter((f) => DOC.test(f)), q);
export type Doc = { path: string; text: string; changed: number };
/** Only Markdown, also behind a link: a file named "notes.md" can point to a file with keys. */
export async function readDoc(cwd: string, path: string): Promise<Doc | "keys" | "missing" | "not-markdown" | "too-large"> {
  const full = resolve(HOME, cwd, slash(path).replace(/^~(?=\/)/, HOME));
  const real = await realpath(full).catch(() => null);
  if (closed(full, real)) return "keys";
  const info = real && (await stat(real));
  if (!real || !info || !info.isFile()) return "missing";
  if (!DOC.test(full) || !DOC.test(real)) return "not-markdown";
  return info.size > MAX_DOC ? "too-large" : { path: full, text: await readFile(real, "utf8"), changed: info.mtimeMs };
}

/* ---------- images ---------- */
/** No SVG: it can hold a script. */
const IMAGE_TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const imageType = (path: string) => IMAGE_TYPE[path.match(/\.(\w+)$/)?.[1].toLowerCase() ?? ""];
export const MAX_IMAGE = 30_000_000;
export type Image = { path: string; real: string; type: string; size: number; changed: number };
/** Like readDoc: the real file must be an image too, not only the link to it. */
export async function findImage(cwd: string, path: string): Promise<Image | "keys" | "missing" | "not-image" | "too-large"> {
  const full = resolve(HOME, cwd, slash(path).replace(/^~(?=\/)/, HOME));
  const real = await realpath(full).catch(() => null);
  if (closed(full, real)) return "keys";
  const info = real && (await stat(real));
  if (!real || !info || !info.isFile()) return "missing";
  const type = imageType(real);
  if (!type || !imageType(full)) return "not-image";
  return info.size > MAX_IMAGE ? "too-large" : { path: full, real, type, size: info.size, changed: info.mtimeMs };
}
/** The images next to this one, so you can go through a folder of screenshots. */
export const imagesBeside = async (path: string) => (await readdir(dirname(path))).filter(imageType).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

/* ---------- search and earlier prompts ---------- */
export type Match = { who: "you" | "claude" | "tool"; text: string; at: string };

function searchable(line: any): Match[] {
  const at = String(line.timestamp ?? "");
  if (line.isSidechain) return [];
  if (line.type === "assistant" && Array.isArray(line.message?.content)) {
    return line.message.content.flatMap((b: any): Match[] =>
      b.type === "text" && b.text?.trim() ? [{ who: "claude", text: b.text, at }] : b.type === "tool_use" ? [{ who: "tool", text: `${b.name} ${toolSummary(b.input ?? {})}`, at }] : []);
  }
  return toItems(line).flatMap((i): Match[] => (i.kind === "user" ? [{ who: "you", text: i.text, at }] : i.kind === "shell" ? [{ who: "you", text: `${i.command && `! ${i.command}\n`}${i.output}`, at }] : []));
}

/** Newest first, over the whole saved conversation. Line by line, because one file can be 80 MB. */
export async function searchConversation(path: string, q: string, limit = 50, input: Readable = createReadStream(path, "utf8")): Promise<Match[]> {
  const want = q.toLowerCase();
  const inJson = JSON.stringify(want).slice(1, -1);
  const found: Match[] = [];
  for await (const l of createInterface({ input, crlfDelay: Infinity })) {
    if (!l.toLowerCase().includes(inJson)) continue;
    let line: any;
    try { line = JSON.parse(l); } catch { continue; }
    for (const m of searchable(line)) if (m.text.toLowerCase().includes(want)) found.push({ ...m, text: m.text.slice(0, 20_000) });
    if (found.length > limit) found.splice(0, found.length - limit);
  }
  return found.reverse();
}

const GREP = "/usr/bin/grep";
const words = (q: string) => { const inJson = JSON.stringify(q).slice(1, -1); return ["-e", inJson, "-e", inJson.toLowerCase()]; };
/** Only the lines with these words, so one file of 80 MB does not have to be read here. */
function linesWith(path: string, q: string, signal: AbortSignal): Readable {
  if (WINDOWS) { const all = createReadStream(path, { encoding: "utf8", signal }); all.on("error", () => {}); return all; }
  const child = spawn(GREP, ["-aiF", ...words(q), "--", path], { signal, env: { LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"] });
  child.on("error", () => {}); // stopped, because you typed on
  return child.stdout.setEncoding("utf8");
}
/** Windows has no grep. This can also say yes for a file without the words, because `searchConversation` reads each one again. */
async function hasWords(path: string, q: string, signal: AbortSignal): Promise<boolean> {
  const low = (b: Buffer) => b.toString("latin1").toLowerCase(), wants = words(q).filter((w) => w !== "-e").map((w) => low(Buffer.from(w))), most = Math.max(...wants.map((w) => w.length));
  let end = "";
  for await (const part of createReadStream(path, { highWaterMark: 1_000_000, signal })) { const text = end + low(part as Buffer); if (wants.some((w) => text.includes(w))) return true; end = text.slice(-most); }
  return false;
}
/** The files that hold these words, found by grep: reading gigabytes line by line here would take minutes. */
async function filesWith(paths: string[], q: string, signal: AbortSignal): Promise<string[]> {
  const parts: string[][] = [], out: string[] = [];
  if (WINDOWS) {
    const all = [...paths];
    await Promise.all(Array.from({ length: 4 }, async () => { for (let path = all.shift(); path; path = all.shift()) if (await hasWords(path, q, signal).catch((e) => { if (signal.aborted) throw e; return false; })) out.push(path); }));
    return out;
  }
  for (let i = 0; i < paths.length; i += 80) parts.push(paths.slice(i, i + 80));
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let part = parts.shift(); part; part = parts.shift()) {
      const found = await run(GREP, ["-liF", ...words(q), "--", ...part], { signal, timeout: 30_000, maxBuffer: 8_000_000, env: { LC_ALL: "C" } }).catch((e) => { if (e.code === 1 || e.code === 2) return { stdout: String(e.stdout) }; throw e; }); // 1: nothing found, 2: a file went away
      out.push(...found.stdout.split("\n").filter(Boolean));
    }
  }));
  return out;
}
export type Hit = { path: string; changed: number; matches: Match[] };
/** The newest conversations with these words. `more` means that older ones were not looked at. */
export async function searchAll(files: { path: string; mtime: number }[], q: string, signal: AbortSignal, limit = 20): Promise<{ hits: Hit[]; more: boolean }> {
  const with_ = new Set(await filesWith(files.map((f) => f.path), q, signal));
  const todo = files.filter((f) => with_.has(f.path)).sort((a, b) => b.mtime - a.mtime), hits: Hit[] = [], until = Date.now() + 10_000;
  while (todo.length && hits.length < limit && Date.now() < until && !signal.aborted) { // the words can also be in a part that is not shown, so not each file counts
    const found = await Promise.all(todo.splice(0, 4).map(async (f) => ({ path: f.path, changed: f.mtime, matches: await searchConversation(f.path, q, 3, linesWith(f.path, q, signal)) })));
    hits.push(...found.filter((h) => h.matches.length));
  }
  return { hits: hits.slice(0, limit), more: todo.length > 0 || hits.length > limit };
}

/** The history file keeps long pasted text apart from the prompt. Photos are not in it. */
export const pasted = (display: string, contents: Record<string, { content?: string }> = {}) =>
  display.replace(/\[Pasted text #(\d+)[^\]]*\]/g, (all, n) => contents[n]?.content ?? all).replace(/\[Image #\d+\]/g, "");

/** Your prompts in this folder: from this conversation, then the terminal's own history. Newest first. */
export async function earlierPrompts(profile: Profile, cwd: string, path: string | null, limit = 100): Promise<string[]> {
  const here: string[] = [];
  if (path) {
    for await (const l of createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity })) {
      if (!/"type":"(user|queued_command)"/.test(l) || l.includes('"tool_result"')) continue;
      try { for (const i of toItems(JSON.parse(l))) if (i.kind === "user") here.push(i.text.replace(/^\[image\]$/gm, "").trim()); } catch { /* half-written last line */ }
    }
  }
  const terminal: string[] = [];
  for (const l of (await readFile(join(dirOf(profile), "history.jsonl"), "utf8").catch(() => "")).split("\n")) {
    try { const h = JSON.parse(l); if (h.project === cwd && typeof h.display === "string") terminal.push(pasted(h.display, h.pastedContents).trim()); } catch { /* empty line */ }
  }
  return [...new Set([...here.reverse(), ...terminal.reverse()])].filter(Boolean).slice(0, limit);
}
