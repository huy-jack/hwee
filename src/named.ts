import { basename, hasDrive, inText, isRooted, resolve, ROOT, slash } from "./path.ts";
import { kindOf } from "./media.ts";
import { HOME } from "./paths.ts";
import { FILLER } from "./transcript.ts";

/* What a conversation says about files: which ones Claude named or wrote, and where a name can come from. Pictures, video and sound are in src/seen.ts. Only texts of Claude and calls that succeeded make a file one that you can open: never your words, a subagent or an output. */

/** `as`: letter for letter as it stands in the text, with its line. `block`: in a code block of only full paths. */
export type Spelled = { as: string; path: string; line: number; block: boolean };
/** A text of Claude that names files. `ends`: the turn ended with it. */
export type SaidFiles = { uuid: string; cwd: string; at: number; turn: number; ends: boolean; names: Spelled[] };
export type ToldFiles = {
  /** The time of each of your messages. The book copies them from what `see` of src/seen.ts counts: `tellFiles` counts none. */ turns: number[]; says: SaidFiles[]; /** Full path and time. */ wrote: Map<string, number>;
  /** Full paths from the file tools and from texts of Claude, by the name of the file. */ paths: Map<string, Set<string>>;
  /** The same from commands, only for finished files. They only say what a name means. */ made: Map<string, Set<string>>;
  /** Calls to write without an answer yet. */ waits: Map<string, string>; /** The uuid of the last text of Claude on the page. */ last: string;
};
export const emptyTold = (): ToldFiles => ({ turns: [], says: [], wrote: new Map(), paths: new Map(), made: new Map(), waits: new Map(), last: "" });

const FINISHED = "pdf|docx?|xlsx?|pptx?|odt|ods|odp|epub|csv|tsv|zip|tar|tgz|gz|7z|apk|ipa|dmg";
const IS_FINISHED = new RegExp(`\\.(?:${FINISHED})$`, "i"), HAS_FINISHED = new RegExp(`\\.(?:${FINISHED})(?!\\w)`, "i");
export const isFinished = (path: string): boolean => IS_FINISHED.test(path);

/* A text comes from a model, so it can have any shape. No pattern here may start again at each letter of a long run and read to its end. */
const LONGEST = 4096; // no path on Linux is longer
const WORD = /[^\s"'`<>|\\()[\]{},;=“”‘’«»…—]+/g;
const LINK = /\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\((<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:[ \t]+"[^"\n]*")?\)/g;
const AT_LINE = /(?::(\d{1,9})(?:[-–:]\d+)?|#L(\d{1,9})(?:[-–]L?\d+)?)$/;
const ENDING = /\.\p{L}[\p{L}\p{N}_]*$/u;
/** "and/or" has a slash and is no path. */
const PAIRS = new Set(["and", "or", "either", "yes", "no", "on", "off", "true", "false", "read", "write", "input", "output"]);
/** "backup.7z" has an ending too, though it starts with a digit. */
export const hasEnding = (path: string) => ENDING.test(path) || isFinished(path);
const isPath = (path: string) => hasEnding(path) || (path.includes("/") && /\p{L}/u.test(path) && !path.split("/").every((part) => PAIRS.has(part.toLowerCase())));

type Name = Omit<Spelled, "block">;
function nameOf(as: string, coded: boolean): Name | null {
  const at = as.match(AT_LINE), path = at ? as.slice(0, at.index) : as;
  if (as.length > LONGEST || kindOf(path) || !/\p{L}/u.test(path) || /[<>|*?"={};]/.test(path) || path.startsWith("@") || (path.includes(":") && !isRooted(path))) return null;
  return coded || isPath(path) ? { as, path, line: Number(at?.[1] ?? at?.[2] ?? 0) } : null;
}
function wordsIn(text: string, add: (name: Name | null, at: number) => void, from: number): void {
  for (const m of text.matchAll(WORD)) {
    let start = 0, end = m[0].length;
    while (m[0][start] === "*") start++;
    while (end > start && ".,:!?*".includes(m[0][end - 1])) end--; // by hand: a pattern for the end of a long run of dots is slow
    const word = m[0].slice(start, end);
    if (word.length > LONGEST || (word.includes("@") && !word.includes("/")) || /^(?:\p{L}\.)+\p{L}$/u.test(word)) continue; // a mail address, "e.g."
    add(nameOf(word, false), from + m.index + start);
  }
}
/** In code marks the whole is one name. With a space it can also be a command, and then each of its words can be one. */
function codeIn(code: string, add: (name: Name | null, at: number) => void, from: number): void {
  const whole = code.trim();
  if (!/\s/.test(whole)) return add(nameOf(whole, true), from);
  const name = /\s(?:--?\w|~?\/|\.{1,2}\/|[|&<>$])/.test(whole) ? null : nameOf(whole, false), good = name && hasEnding(name.path) ? name : null;
  add(good, from);
  if (!good || !(isRooted(whole) || /^\.{1,2}\//.test(whole))) wordsIn(code, add, from);
}
/** The address of a Markdown link, without the signs around it. */
function addressOf(address: string): Name | null {
  const as = address.replace(/^<|>$/g, "");
  if (as.length > LONGEST) return null;
  const at = as.match(AT_LINE);
  let path = at ? as.slice(0, at.index) : as;
  if (!hasDrive(path) && /^[a-z][\w+.-]*:|^\/\/|^#/i.test(path)) return null; // a web address, or a place on the same page. "a.ts:5" is neither, so its line goes first.
  const mark = path.lastIndexOf("#");
  if (mark > 0 && hasEnding(path.slice(0, mark))) path = path.slice(0, mark);
  try { path = decodeURIComponent(path); } catch { /* a real % in the name */ }
  return !kindOf(path) && isPath(path) ? { as, path, line: Number(at?.[1] ?? at?.[2] ?? 0) } : null;
}
function lineNames(line: string, add: (name: Name | null, at: number) => void): void {
  const blank = (s: string) => " ".repeat(s.length);
  const rest = line.replace(LINK, (all: string, address: string, at: number) => { add(addressOf(address), at); return blank(all); }).replace(/https?:\/\/[^\s`]*/g, blank); // not the code mark that closes behind it
  // Code marks close with as many as they opened with.
  const marks = [...rest.matchAll(/`+/g)], next = new Map<number, number>(), closes: (number | undefined)[] = [];
  for (let i = marks.length - 1; i >= 0; i--) { closes[i] = next.get(marks[i][0].length); next.set(marks[i][0].length, i); }
  let plain = 0;
  for (let i = 0; i < marks.length; i++) {
    const end = closes[i];
    if (end === undefined) continue;
    const from = marks[i].index + marks[i][0].length;
    wordsIn(rest.slice(plain, marks[i].index), add, plain);
    codeIn(rest.slice(from, marks[end].index), add, from);
    plain = marks[end].index + marks[end][0].length; i = end;
  }
  wordsIn(rest.slice(plain), add, plain);
}
/** The quotes before it, the mark of a code block, and what follows. That is any sign: with ".", a U+2028 behind a long mark makes the search start again at each of its signs. */
const FENCE = /^((?:\s*>)*)\s*(`{3,}|~{3,})([\s\S]*)$/;
const CONTROL = /\p{Cc}/u;
/** The files that a text names, in its order, each spelling once. A code block is part of a command or of a program, unless it has nothing but full paths. */
export function namesIn(text: string): Spelled[] {
  const out = new Map<string, Spelled>(), add = (name: Name, block: boolean) => { if (CONTROL.test(name.as) || CONTROL.test(name.path)) return; const was = out.get(name.as); if (!was) out.set(name.as, { ...name, block }); else if (!block) was.block = false; };
  let fence = "", quoted = 0, body: string[] = []; // `quoted`: in how many quotes the block is
  const close = () => { const lines = body.map((l) => l.trim()).filter(Boolean); if (lines.every((l) => isRooted(l) && !/\s/.test(l))) for (const l of lines) { const name = nameOf(l, true); if (name) add(name, true); } fence = ""; body = []; };
  for (const line of inText(text).split(/\r?\n/)) {
    if (fence) {
      let from = 0, depth = 0;
      for (; depth < quoted; depth++) { const sign = line.indexOf(">", from); if (sign < 0 || line.slice(from, sign).trim()) break; from = sign + 1; }
      if (depth === quoted) {
        const inside = line.slice(from), end = inside.match(FENCE);
        if (end && !end[1] && end[2].startsWith(fence) && !end[3].trim()) close(); else body.push(inside);
        continue;
      }
      close(); // the quote ended, and its block with it
    }
    const mark = line.match(FENCE);
    if (mark && !(mark[2][0] === "`" && mark[3].includes("`"))) { fence = mark[2]; quoted = mark[1].split(">").length - 1; continue; }
    const found: (Name & { from: number })[] = [];
    lineNames(line, (name, from) => { if (name) found.push({ ...name, from }); });
    for (const { from: _, ...name } of found.sort((a, b) => a.from - b.from)) add(name, false);
  }
  if (fence) close();
  return [...out.values()];
}

const needle = (words: string) => Buffer.from(words);
const CLAUDE = needle('"type":"assistant"'), TEXT = ['"type":"text"', '"name":"Read"', '"name":"Write"', '"name":"Edit"', '"name":"NotebookEdit"'].map(needle), COMMAND = needle('"command":'), RESULT = needle('"tool_result"');
/** A quick look at the bytes, before a line is parsed. `tellFiles` decides what the line really is. */
export function namesFiles(line: Buffer, told: ToldFiles): boolean {
  if (line.includes(CLAUDE) && TEXT.some((t) => line.includes(t))) return true;
  if (line.includes(COMMAND) && HAS_FINISHED.test(line.toString("latin1"))) return true;
  return told.waits.size > 0 && line.includes(RESULT) && [...told.waits.keys()].some((id) => line.includes(id));
}

/** "~/a.ts" as a full path. */
export const home = (path: string) => slash(path).replace(/^~(?=\/)/, HOME);
function keep(map: Map<string, Set<string>>, full: string): void {
  const name = basename(full);
  map.set(name, (map.get(name) ?? new Set()).add(full));
}
const QUOTED = new RegExp(`(["'])(${ROOT}/[^"'\\n]*)\\1`, "g");
/** Finished files with a full path in a command, also in quotes or with "\ " for a space. */
function madeBy(made: ToldFiles["made"], command: string): void {
  const plain = inText(command.replaceAll("\\ ", "\0")), quoted = [...plain.matchAll(QUOTED)].map((m) => m[2]);
  for (const word of [...quoted, ...plain.split(/[\s"'`<>|;&()=,]+/)]) if (isRooted(word) && isFinished(word)) keep(made, home(word.replaceAll("\0", " ")));
}
export function tellFiles(told: ToldFiles, line: any): void {
  if (!line || line.isSidechain || line.parent_tool_use_id) return;
  // A line can have any shape, and one that throws here would make the whole conversation unreadable.
  const at = typeof line.timestamp === "string" ? Date.parse(line.timestamp) || 0 : 0, content = line.message?.content, cwd = typeof line.cwd === "string" ? slash(line.cwd) : HOME, uuid = typeof line.uuid === "string" ? line.uuid : "";
  if (line.type === "assistant") {
    if (!Array.isArray(content) || line.isMeta) return;
    // The page compares `last` with its own newest text, so it counts what the page shows, also words of the program. Those name no file.
    if (content.some((b) => b?.type === "text" && typeof b.text === "string" && b.text.trim() && b.text !== FILLER)) told.last = uuid;
    if (line.isApiErrorMessage || line.message.model === "<synthetic>") return;
    const names: Spelled[] = [];
    for (const b of content) {
      if (b?.type === "text" && typeof b.text === "string") {
        for (const n of namesIn(b.text)) { names.push(n); if (isRooted(n.path)) keep(told.paths, home(n.path)); }
      }
      if (b?.type !== "tool_use") continue;
      if (typeof b.input?.command === "string") madeBy(told.made, b.input.command);
      if (!["Read", "Write", "Edit", "NotebookEdit"].includes(b.name)) continue;
      const given: unknown = b.input?.file_path ?? b.input?.notebook_path;
      if (typeof given !== "string" || !given || CONTROL.test(given)) continue;
      const path = resolve(cwd, home(given));
      keep(told.paths, path);
      if (b.name !== "Read" && typeof b.id === "string" && b.id) told.waits.set(b.id, path);
    }
    if (names.length) told.says.push({ uuid, cwd, at, turn: Math.max(0, told.turns.length - 1), ends: line.message.stop_reason !== "tool_use", names });
    return;
  }
  if (line.type !== "user" || !Array.isArray(content)) return;
  for (const b of content) {
    const path = b?.type === "tool_result" ? told.waits.get(b.tool_use_id) : undefined;
    if (path === undefined) continue;
    told.waits.delete(b.tool_use_id);
    if (b.is_error !== true) told.wrote.set(path, at);
  }
}
