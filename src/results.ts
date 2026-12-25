import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";

/* What a conversation made: work that ended, screenshots, links and Markdown files. All of it is in the saved file, so it is also there for a session that is closed or runs in another program. */
export type DoneKind = "command" | "agent" | "workflow" | "monitor";
export type Done = { id: string; kind: DoneKind; title: string; /** "end": it was stopped, or nobody knows how it ended. */ state: "good" | "bad" | "end"; /** More about how it ended, for example "exit code 1". */ note: string; at: number };
export type Shot = { key: string; at: number };
export type Link = { url: string; text: string; at: number };
export type Results = { done: Done[]; shots: Shot[]; links: Link[]; files: { path: string; at: number }[] };
export type Output = { title: string; kind: DoneKind; text: string; /** The start is left out. */ cut: boolean; /** The report of a subagent is Markdown. */ markdown: boolean };

/** The place of one line in the file, in bytes: big parts are read again only when you open them. */
type Ref = { at: number; size: number };
type Picture = { type: string; data: string };
type Book = {
  next: number;
  done: Map<string, Done & { ref: Ref; file: string }>;
  /** What runs, or ran, in the background: its name, and the file with its output. */ begun: Map<string, { title: string; file: string }>;
  /** Calls that start background work, until their first answer. */ calls: Map<string, string>;
  /** The last report of each subagent. */ reports: Map<string, Ref>;
  /** By their content: Claude often makes a screenshot and then reads the same file. */ shots: Map<string, Shot & { ref: Ref; n: number }>;
  links: Map<string, Link>; files: Map<string, number>;
};
const STEP = 4_000_000, NEWLINE = 10, MAX_LIST = 200, MAX_BOOKS = 30;
export const MAX_OUTPUT = 200_000;
/** No SVG: it can hold a script. */
const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
/** Only lines with one of these are parsed. A screenshot makes a line of 1 MB, so most of the file is only looked through. */
const WORDS = ['"origin":{"kind":"task-notification"', '"origin":{"kind":"peer"', '"commandMode":"task-notification"', '"backgroundTaskId"', '"run_in_background":true', '"type":"image"', '"name":"Write"', "http://", "https://"].map((w) => Buffer.from(w));
const TYPE = /^(user|assistant|attachment)$/;

/** The latest goes last. */
const put = <T>(map: Map<string, T>, key: string, value: T) => { map.delete(key); map.set(key, value); };
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => (b?.type === "text" ? String(b.text) : "")).filter(Boolean).join("\n") : "");
const tag = (text: string, name: string) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim() ?? "";
/** The words between the first and the last quote. */
const quoted = (text: string) => text.match(/"([\s\S]*)"/)?.[1] ?? "";
/** Only a file that Claude Code itself keeps for this piece of work. */
const isOutput = (path: string, id: string) => /^[\w-]+$/.test(id) && !path.includes("/../") && new RegExp(`^/.*/[0-9a-f-]{36}/tasks/${id}\\.output$`).test(path);

function pictures(line: any): Picture[] {
  const content = line.message?.content;
  return (Array.isArray(content) ? content : []).flatMap((b: any) => (b?.type === "tool_result" && Array.isArray(b.content) ? b.content : [])).flatMap((b: any): Picture[] => (b?.type === "image" && b.source?.type === "base64" && PICTURE.test(b.source.media_type) && typeof b.source.data === "string" ? [{ type: b.source.media_type, data: b.source.data }] : []));
}

/** Web pages that Claude names in its answer. Not those in a code block: they are part of a command or of a file. */
export function linksIn(text: string): { url: string; text: string }[] {
  const out = new Map<string, string>(), clean = text.replace(/^( *)(```|~~~)[\s\S]*?(^ *\2|$(?![\s\S]))/gm, "");
  const add = (url: string, name: string) => { if (URL.canParse(url) && new URL(url).hostname.length > 1 && (!out.get(url) || name)) out.set(url, name); };
  const rest = clean.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, name: string, url: string) => { add(url, /^https?:/.test(name) ? "" : name.replace(/[*`]/g, "").trim()); return " "; });
  for (const [url] of rest.matchAll(/https?:\/\/[^\s<>"'`|\\\]*)…]+/g)) add(url.replace(/[.,;:!?]+$/, ""), "");
  return [...out].map(([url, text]) => ({ url, text }));
}

function notice(book: Book, text: string, at: number, ref: Ref): void {
  const head = text.split("<result>")[0], status = tag(head, "status"), says = tag(head, "summary"), file = tag(head, "output-file");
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
  const at = Date.parse(line.timestamp) || 0, content = line.message?.content, more = line.attachment;
  // Who wrote it is decided by the mark of Claude Code, never by the text: you can paste such a text into a message.
  const from = more?.origin?.kind ?? (more?.commandMode === "task-notification" ? "task-notification" : line.origin?.kind), said = textOf(more ? more.prompt : content);
  if (from === "task-notification") return notice(book, said, at, ref);
  if (from === "peer") { const id = said.match(/<agent-message from="([\w-]+)">\s*\[Subagent hand-back\]/)?.[1]; if (id) put(book.reports, id, ref); return; }
  if (!Array.isArray(content)) return;
  if (line.type === "assistant") {
    for (const b of content) {
      if (b?.type === "text") for (const l of linksIn(String(b.text))) put(book.links, l.url, { url: l.url, text: l.text || book.links.get(l.url)?.text || "", at });
      if (b?.type !== "tool_use") continue;
      const input = b.input ?? {}, path = b.name === "Write" && String(input.file_path ?? "");
      if (path && /\.(md|markdown)$/i.test(path) && !/\/projects\/[^/]+\/memory\//.test(path)) put(book.files, path, at); // not the notes that Claude keeps for itself
      if (input.run_in_background === true) book.calls.set(b.id, String(input.description || input.command || "").split("\n")[0].slice(0, 200));
    }
    return;
  }
  const id = String(line.toolUseResult?.backgroundTaskId ?? "");
  for (const b of content) {
    if (b?.type !== "tool_result") continue;
    if (id) { const file = textOf(b.content).match(new RegExp(`(/[^\\n"\\]]*/tasks/${id.replace(/[^\w-]/g, "")}\\.output)`))?.[1] ?? ""; put(book.begun, id, { title: book.calls.get(b.tool_use_id) ?? "", file: isOutput(file, id) ? file : "" }); }
    book.calls.delete(b.tool_use_id);
  }
  pictures(line).forEach((p, n) => { const same = createHash("sha1").update(p.data).digest("hex"); put(book.shots, same, { key: `${ref.at}-${n}`, at, ref, n }); });
}

async function readAt(file: FileHandle, from: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  let got = 0;
  while (got < size) { const { bytesRead } = await file.read(buffer, got, size - got, from + got); if (!bytesRead) break; got += bytesRead; }
  return buffer.subarray(0, got);
}
/** Only the part that is new since the last time. A conversation can be 200 MB, so it never holds more than one part and one line. */
async function goOn(book: Book, file: FileHandle, size: number): Promise<void> {
  let rest: Buffer[] = [], held = 0; // the start of a line that ends in a later part
  while (book.next + held < size) {
    const part = await readAt(file, book.next + held, Math.min(STEP, size - book.next - held));
    if (!part.length) return;
    let from = 0;
    for (let end = part.indexOf(NEWLINE); end >= 0; end = part.indexOf(NEWLINE, from)) {
      const line = rest.length ? Buffer.concat([...rest, part.subarray(from, end)]) : part.subarray(from, end), ref = { at: book.next, size: line.length };
      rest = []; held = 0; from = end + 1;
      book.next = ref.at + ref.size + 1;
      if (!WORDS.some((w) => line.includes(w))) continue;
      let parsed: any;
      try { parsed = JSON.parse(line.toString("utf8")); } catch { continue; }
      readLine(book, parsed, ref);
    }
    if (from < part.length) { rest.push(part.subarray(from)); held += part.length - from; }
  }
}

const empty = (): Book => ({ next: 0, done: new Map(), begun: new Map(), calls: new Map(), reports: new Map(), shots: new Map(), links: new Map(), files: new Map() });
const books = new Map<string, Promise<Book>>();
/** One read at a time for each file: the page can ask again before the first answer is there. */
function bookOf(path: string): Promise<Book> {
  const was = books.get(path), now = (async () => {
    let book = (await was?.catch(() => null)) ?? empty();
    const file = await open(path);
    try {
      const { size } = await file.stat();
      if (size < book.next) book = empty(); // another file with the same name
      await goOn(book, file, size);
      return book;
    } finally { await file.close(); }
  })();
  put(books, path, now);
  now.catch(() => { if (books.get(path) === now) books.delete(path); });
  if (books.size > MAX_BOOKS) books.delete(books.keys().next().value!);
  return now;
}

/** The newest first. */
const newest = <T>(map: Map<string, T>): T[] => [...map.values()].slice(-MAX_LIST).reverse();
export async function readResults(path: string): Promise<Results> {
  const book = await bookOf(path);
  const files = await Promise.all([...book.files].slice(-MAX_LIST).reverse().map(async ([path, at]) => ((await stat(path).then((s) => s.isFile(), () => false)) ? [{ path, at }] : []))); // a file that is gone has nothing to show
  return { done: newest(book.done).map(({ ref: _, file: __, ...d }) => d), shots: newest(book.shots).map(({ key, at }) => ({ key, at })), links: newest(book.links), files: files.flat() };
}

async function lineAt(path: string, ref: Ref): Promise<any> {
  const file = await open(path);
  try { return JSON.parse((await readAt(file, ref.at, ref.size)).toString("utf8")); } catch { return null; } finally { await file.close(); }
}
/** One screenshot. `key` is only looked up, so the page cannot ask for another part of the file. */
export async function readShot(path: string, key: string): Promise<{ type: string; data: Buffer } | null> {
  const shot = [...(await bookOf(path)).shots.values()].find((s) => s.key === key), found = shot && pictures(await lineAt(path, shot.ref))[shot.n];
  return found ? { type: found.type, data: Buffer.from(found.data, "base64") } : null;
}

/** As a terminal shows it: without colours, and of a line that was written over only the last text. */
export const plainText = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g, "").replace(/\r+\n/g, "\n").replace(/[^\n]*\r(?=[^\n])/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
/** The end of a file with output. Never behind a link: the link of a subagent goes to its whole conversation. */
async function readEnd(path: string): Promise<{ text: string; cut: boolean } | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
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
