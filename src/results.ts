import { inText, slash, WINDOWS } from "./path.ts";
import { open, stat } from "node:fs/promises";
import { readAt, reader, type Ref } from "./lines.ts";
import { emptyTold, namesFiles, tellFiles, type ToldFiles } from "./named.ts";
import { openFile } from "./open.ts";
import { isNote } from "./secrets.ts";
import { emptySeen, matters, pictures, see, type Seen } from "./seen.ts";
import { parseLines } from "./transcript.ts";

/* What a conversation made: work that ended, links and Markdown files. Its pictures, video and sound are in src/gallery.ts. All of it is in the saved file, so it is also there for a session that is closed or runs in another program. */
export type DoneKind = "command" | "agent" | "workflow" | "monitor";
export type Done = { id: string; kind: DoneKind; title: string; /** "end": it was stopped, or nobody knows how it ended. */ state: "good" | "bad" | "end"; /** More about how it ended, for example "exit code 1". */ note: string; at: number };
export type Link = { url: string; text: string; at: number };
export type Results = { done: Done[]; links: Link[]; /** Markdown files that Claude wrote. Only a page from before the panel "Files" reads them, while it is still open: the page takes its files from `/files`. */ files: { path: string; at: number }[]; /** Always empty: a page from before 1.30 that is still open reads them. */ shots: []; media: [] };
export type Output = { title: string; kind: DoneKind; text: string; /** The start is left out. */ cut: boolean; /** The report of a subagent is Markdown. */ markdown: boolean };

type Book = {
  next: number;
  done: Map<string, Done & { ref: Ref; file: string }>;
  /** What runs, or ran, in the background: its name, and the file with its output. */ begun: Map<string, { title: string; file: string }>;
  /** Calls that start background work, until their first answer. */ calls: Map<string, string>;
  /** The last report of each subagent. */ reports: Map<string, Ref>;
  links: Map<string, Link>; files: Map<string, number>;
  seen: Seen; told: ToldFiles;
  /** The folder of a session of Codex. Its lines do not say it, only their start and each turn. */ cwd?: string;
};
const MAX_LIST = 200;
export const MAX_OUTPUT = 200_000;
/** Only lines with one of these, or with something about pictures or files, are parsed. Most of the file is only looked through. */
const WORDS = ['"origin":{"kind":"task-notification"', '"origin":{"kind":"peer"', '"commandMode":"task-notification"', '"backgroundTaskId"', '"run_in_background":true', '"name":"Write"', "http://", "https://"].map((w) => Buffer.from(w));
const TYPE = /^(user|assistant|attachment)$/;
/** The lines of Codex that become one of Claude Code, or that name the folder. */
const CODEX = ['"type":"item_completed"', '"type":"session_meta"', '"type":"turn_context"'].map((w) => Buffer.from(w));

/** The latest goes last. */
const put = <T>(map: Map<string, T>, key: string, value: T) => { map.delete(key); map.set(key, value); };
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n") : "");
const tag = (text: string, name: string) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim() ?? "";
/** The words between the first and the last quote. */
const quoted = (text: string) => text.match(/"([\s\S]*)"/)?.[1] ?? "";
/** Only a file that Claude Code itself keeps for this piece of work. */
const DRIVE = WINDOWS ? "[A-Za-z]:" : "";
const isOutput = (path: string, id: string) => /^[\w-]+$/.test(id) && !path.includes("/../") && new RegExp(`^${DRIVE}/.*/[0-9a-f-]{36}/tasks/${id}\\.output$`).test(path);

/** Web pages that Claude names in its answer. Not those in a code block: they are part of a command or of a file. */
export function linksIn(text: string): { url: string; text: string }[] {
  const out = new Map<string, string>(), clean = text.replace(/^( *)(```|~~~)[\s\S]*?(^ *\2|$(?![\s\S]))/gm, "");
  const add = (url: string, name: string) => { if (URL.canParse(url) && new URL(url).hostname.length > 1 && (!out.get(url) || name)) out.set(url, name); };
  const rest = clean.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, name: string, url: string) => { add(url, /^https?:/.test(name) ? "" : name.replace(/[*`]/g, "").trim()); return " "; });
  for (const [url] of rest.matchAll(/https?:\/\/[^\s<>"'`|\\\]*)…]+/g)) add(url.replace(/[.,;:!?]+$/, ""), "");
  return [...out].map(([url, text]) => ({ url, text }));
}

function notice(book: Book, text: string, at: number, ref: Ref): void {
  const head = text.split("<result>")[0], status = tag(head, "status"), says = tag(head, "summary"), file = slash(tag(head, "output-file"));
  if (!status || /is waiting on its own background work/.test(says)) return; // an event of a monitor, or an agent that goes on later
  const kind: DoneKind = /^Agent /.test(says) ? "agent" : /workflow/i.test(says) ? "workflow" : /^Monitor/.test(says) ? "monitor" : "command", code = says.match(/exit code (-?\d+)/)?.[1];
  const state = status === "failed" ? "bad" : status === "completed" && (!code || code === "0") ? "good" : "end";
  for (const [, id] of head.matchAll(/<task-id>([^<]+)<\/task-id>/g)) {
    const begun = book.begun.get(id), title = quoted(says) || begun?.title;
    if (!title) continue; // a mark of Claude Code itself, or work without a name
    put(book.done, id, { id, kind, title, state, note: code && code !== "0" ? `exit code ${code}` : status === "stopped" || status === "killed" ? "stopped" : "", at, ref, file: isOutput(file, id) ? file : begun?.file ?? "" });
  }
}

function readLine(book: Book, line: any, ref: Ref): void {
  if (!line || line.isSidechain || !TYPE.test(line.type)) return;
  const at = typeof line.timestamp === "string" ? Date.parse(line.timestamp) || 0 : 0, content = line.message?.content, more = line.attachment;
  // Who wrote it is decided by the mark of Claude Code, never by the text: you can paste such a text into a message.
  const from = more?.origin?.kind ?? (more?.commandMode === "task-notification" ? "task-notification" : line.origin?.kind), said = textOf(more ? more.prompt : content);
  if (from === "task-notification") return notice(book, said, at, ref);
  if (from === "peer") { const id = said.match(/<agent-message from="([\w-]+)">\s*\[Subagent hand-back\]/)?.[1]; if (id) put(book.reports, id, ref); return; }
  if (!Array.isArray(content)) return;
  if (line.type === "assistant") {
    for (const b of content) {
      if (b?.type === "text" && typeof b.text === "string") {
        for (const l of linksIn(b.text)) put(book.links, l.url, { url: l.url, text: l.text || book.links.get(l.url)?.text || "", at });
      }
      if (b?.type !== "tool_use") continue;
      const input = b.input ?? {}, path = b.name === "Write" && String(input.file_path ?? "");
      if (path && /\.(md|markdown)$/i.test(path) && !isNote(path)) put(book.files, path, at);
      if (input.run_in_background === true) book.calls.set(b.id, String(input.description || input.command || "").split("\n")[0].slice(0, 200));
    }
    return;
  }
  const id = String(line.toolUseResult?.backgroundTaskId ?? "");
  for (const b of content) {
    if (b?.type !== "tool_result") continue;
    if (id) { const file = inText(textOf(b.content)).match(new RegExp(`(${DRIVE}/[^\\n"\\]]*/tasks/${id.replace(/[^\w-]/g, "")}\\.output)`))?.[1] ?? ""; put(book.begun, id, { title: book.calls.get(b.tool_use_id) ?? "", file: isOutput(file, id) ? file : "" }); }
    book.calls.delete(b.tool_use_id);
  }
}

const empty = (): Book => ({ next: 0, done: new Map(), begun: new Map(), calls: new Map(), reports: new Map(), links: new Map(), files: new Map(), seen: emptySeen(), told: emptyTold() });
const take = (book: Book, line: Buffer, ref: Ref) => {
  const codex = CODEX.some((w) => line.includes(w)), seen = codex || matters(line);
  if (!seen && !WORDS.some((w) => line.includes(w)) && !namesFiles(line, book.told)) return;
  for (const parsed of parseLines(line.toString("utf8"))) {
    if (parsed?.type === "codex") { if (typeof parsed.cwd === "string") book.cwd = parsed.cwd; continue; }
    if (book.cwd && parsed) parsed.cwd ??= book.cwd;
    readLine(book, parsed, ref);
    const turns = book.seen.turns.length;
    if (seen) see(book.seen, parsed, ref);
    for (const turn of book.seen.turns.slice(turns)) book.told.turns.push(turn.at); // only `see` counts your messages
    tellFiles(book.told, parsed);
  }
};
export const bookOf = reader(empty, take);
/** For a look at all conversations: it keeps none, so those of the open pages stay in memory. */
export const bookOnce = reader(empty, take, 0);

/** The newest first. */
const newest = <T>(map: Map<string, T>): T[] => [...map.values()].slice(-MAX_LIST).reverse();
export async function readResults(path: string): Promise<Results> {
  const book = await bookOf(path);
  const files = await Promise.all([...book.files].slice(-MAX_LIST).reverse().map(async ([path, at]) => ((await stat(path).then((s) => s.isFile(), () => false)) ? [{ path, at }] : []))); // a file that is gone has nothing to show
  return { done: newest(book.done).map(({ ref: _, file: __, ...d }) => d), links: newest(book.links), files: files.flat(), shots: [], media: [] };
}

async function lineAt(path: string, ref: Ref): Promise<any> {
  const file = await open(path);
  try { return JSON.parse((await readAt(file, ref.at, ref.size)).toString("utf8")); } catch { return null; } finally { await file.close(); }
}
/** One picture. `key` is only looked up, so the page cannot ask for another part of the file. */
export async function readShot(path: string, key: string): Promise<{ type: string; data: Buffer } | null> {
  const shot = (await bookOf(path)).seen.looks.find((s) => s.key === key), found = shot && pictures(await lineAt(path, shot.ref))[shot.n];
  return found ? { type: found.type, data: Buffer.from(found.data, "base64") } : null;
}

/** As a terminal shows it: without colours, and of a line that was written over only the last text. */
export const plainText = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g, "").replace(/\r+\n/g, "\n").replace(/[^\n]*\r(?=[^\n])/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
/** The end of a file with output. Never behind a link: the link of a subagent goes to its whole conversation. */
async function readEnd(path: string): Promise<{ text: string; cut: boolean } | null> {
  const file = await openFile(path).catch(() => null);
  if (!file) return null;
  try {
    const info = await file.stat(), from = Math.max(0, info.size - MAX_OUTPUT);
    if (!info.isFile()) return null;
    const text = (await readAt(file, from, info.size - from)).toString("utf8");
    return { text: plainText(from ? text.slice(text.indexOf("\n") + 1) : text), cut: from > 0 };
  } finally { await file.close(); }
}
/** The result of a workflow is often JSON on one line. */
const inLines = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };
/** What a piece of background work wrote, also while it still runs. Null: it is not known here. "gone": the computer deleted the file, as it does with all temporary files. */
export async function readOutput(path: string, id: string): Promise<Output | "gone" | null> {
  const book = await bookOf(path), done = book.done.get(id), begun = book.begun.get(id), report = book.reports.get(id), kind = done?.kind ?? "command", title = done?.title || begun?.title || "Command";
  if (kind === "agent" || kind === "workflow") {
    const own = report && (await lineAt(path, report)), said = own && textOf(own.attachment ? own.attachment.prompt : own.message?.content).match(/The report follows:\n([\s\S]*?)\n?<\/agent-message>/)?.[1].replace(/^ {2}/gm, "");
    const line = said ? null : await lineAt(path, done!.ref), result = said || (line && textOf(line.attachment ? line.attachment.prompt : line.message?.content).match(/<result>([\s\S]*)<\/result>/)?.[1].trim());
    if (!result) return "gone";
    const shown = kind === "workflow" ? inLines(result) : result;
    return { title, kind, text: shown.slice(0, MAX_OUTPUT), cut: false, markdown: kind === "agent" };
  }
  const file = done?.file || begun?.file;
  if (!done && !begun) return null;
  const end = file ? await readEnd(file) : null;
  return end ? { title, kind, ...end, markdown: false } : "gone";
}
