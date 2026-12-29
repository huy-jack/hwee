import type { FileHandle } from "node:fs/promises";
import type { Opened } from "./files.ts";
import { readAt } from "./lines.ts";

/* The text of a file for the view: a small one whole, of a long one its start and its end, because the end of a log is what you look for. A long file is never whole in memory. */

/** `text` null: this is no text. `first`: the number of the line that `text` begins in. `end`: the last part of a long file, without line numbers. Null when `text` goes to the end of the file, so between `text` and `end` there is always a gap. `before`: the bytes that are left out before `text`. `left`: the bytes that are left out between `text` and `end`, 0 when `end` is null. `line`: the line that you asked for, which is then in `text`, or the last line when the file is shorter. A line end at the end of a file starts no line. 0: you asked for none, or there is no text, or the file is empty, or what is around your line is no text and the file shows as without a line. "far" means it was not found in the first 100 MB. */
export type FileText = { path: string; size: number; changed: number; text: string | null; first: number; end: string | null; before: number; left: number; line: number | "far" };

const WHOLE = 1_000_000, PART = 500_000, FAR = 100_000_000, STEP = 4_000_000, NEWLINE = 10;

const codeOf = (b: Buffer) => (b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : "utf-8");
/** Null: this is no text. */
function decode(bytes: Buffer, code = "utf-8"): string | null {
  try { const text = new TextDecoder(code, { fatal: true }).decode(bytes); return text.includes("\0") ? null : text; } catch { return null; }
}
/** A letter of UTF-8 has up to three bytes after its first one, and they all look like 10xxxxxx. So a cut never goes into a letter. */
const letterStart = (b: Buffer, at: number) => { let i = at; while (i > at - 3 && (b[i] & 0xc0) === 0x80) i--; return i; };
const nextLetter = (b: Buffer, at: number) => { let i = at; while (i < at + 3 && (b[i] & 0xc0) === 0x80) i++; return i; };
/** Without a letter that is only half there at the very end of a file: who writes in blocks leaves one for a moment. Wrong bytes stay, and then the file is no text. */
function complete(b: Buffer, code = "utf-8"): Buffer {
  if (code !== "utf-8") { // units of two bytes, and some letters take two units, of which the first one is D800 to DBFF
    const even = b.length - (b.length % 2), high = b[code === "utf-16le" ? even - 1 : even - 2];
    return b.subarray(0, (high & 0xfc) === 0xd8 ? even - 2 : even);
  }
  let i = b.length - 1;
  while (i > b.length - 3 && (b[i] & 0xc0) === 0x80) i--;
  const need = b[i] >= 0xf0 ? 4 : b[i] >= 0xe0 ? 3 : b[i] >= 0xc0 ? 2 : 1;
  // It is the start of a letter when some next bytes make a whole one of it.
  return b.length - i < need && [0x80, 0x90, 0xa0].some((next) => decode(Buffer.concat([b.subarray(i), Buffer.from([next, 0x80, 0x80])]).subarray(0, need)) !== null) ? b.subarray(0, i) : b;
}
function lineEnds(b: Buffer): number {
  let n = 0;
  for (let i = b.indexOf(NEWLINE); i >= 0; i = b.indexOf(NEWLINE, i + 1)) n++;
  return n;
}
/* A part is cut at a line end only when half of it stays. Else one long line, as in a packed file, would leave almost nothing. */
/** `b`: the first PART + 1 bytes. */
const startPart = (b: Buffer) => { const end = b.lastIndexOf(NEWLINE, PART - 1); return b.subarray(0, end >= PART / 2 ? end + 1 : letterStart(b, PART)); };
/** `b`: the last PART + 1 bytes. */
const endPart = (b: Buffer) => { const end = b.indexOf(NEWLINE); return b.subarray(end >= 0 && end <= PART / 2 ? end + 1 : nextLetter(b, 1)); };

/** Where line `want` starts, or the last line of a shorter file. */
async function findLine(handle: FileHandle, size: number, want: number): Promise<{ line: number; at: number } | "far"> {
  let line = 1, at = 0;
  for (let from = 0; line < want && from < Math.min(size, FAR); from += STEP) {
    const asked = Math.min(STEP, size - from, FAR - from), step = await readAt(handle, from, asked), stop = step.length < asked ? from + step.length : size; // shorter: the file got shorter
    if (!step.length) break;
    for (let end = step.indexOf(NEWLINE); end >= 0 && line < want && from + end + 1 < stop; end = step.indexOf(NEWLINE, end + 1)) { line++; at = from + end + 1; }
  }
  return size > FAR && (line < want || at >= FAR) ? "far" : { line, at };
}
/** About PART bytes around the line that starts at `at`. `end`: where the file ends. `newlines`: how many are between the start of the part and `at`. */
async function around(handle: FileHandle, end: number, at: number): Promise<{ from: number; bytes: Buffer; newlines: number }> {
  const near = Math.max(0, Math.min(at - PART / 2, end - PART));
  let from = 0;
  if (near) { // at the next line end when half of the part stays, else at a letter
    const a = await readAt(handle, near - 1, at - near + 1), lineEnd = a.indexOf(NEWLINE);
    from = near - 1 + (lineEnd >= 0 && lineEnd <= PART / 2 ? lineEnd + 1 : nextLetter(a, 1));
  }
  const b = await readAt(handle, from, Math.min(PART + 1, end - from)), last = b.lastIndexOf(NEWLINE, PART - 1);
  const bytes = b.length <= PART ? b : b.subarray(0, last >= Math.max(at - from, PART / 2) ? last + 1 : letterStart(b, PART)); // the line can be longer than the part
  return { from, bytes, newlines: lineEnds(b.subarray(0, at - from)) };
}

/** `line`: 0 for none. It reads only from the handle, and does not close it. */
export async function textOf({ handle, path, size, changed }: Opened, line: number): Promise<FileText> {
  const none: FileText = { path, size, changed, text: null, first: 1, end: null, before: 0, left: 0, line: 0 };
  if (size <= WHOLE) {
    const all = await readAt(handle, 0, size), code = codeOf(all), text = decode(complete(all, code), code);
    if (text === null) return none;
    return { ...none, text, line: line && text ? Math.min(line, text.split("\n").length - (text.endsWith("\n") ? 1 : 0)) : 0 };
  }
  const start = await readAt(handle, 0, PART + 1);
  if (codeOf(start) !== "utf-8") return none; // a long UTF-16 file: its lines cannot be found in bytes
  const head = startPart(start), lastAt = size - PART - 1, read = await readAt(handle, lastAt, PART + 1), whole = complete(read), fileEnd = size - (read.length - whole.length);
  const tail = endPart(whole), tailAt = lastAt + whole.length - tail.length; // by what came, for the file can be shorter by now
  // Before the search: a large file that is no text is not read through.
  if (decode(head) === null || decode(tail) === null) return none;
  const found = line ? await findLine(handle, fileEnd, line) : null;
  let shown = head, before = 0, first = 1, answer: FileText["line"] = found === "far" ? "far" : found?.line ?? 0;
  if (found && found !== "far" && head.indexOf(NEWLINE, found.at) < 0) { // the start does not have the whole line
    const part = await around(handle, fileEnd, found.at);
    if (decode(part.bytes) === null) answer = 0;
    else { shown = part.bytes; before = part.from; first = found.line - part.newlines; }
  }
  // A text that reaches the end part takes the rest of it, so `end` always comes after a gap.
  const stop = before + shown.length, joined = !tail.length || stop >= tailAt;
  if (joined) shown = Buffer.concat([shown, tail.subarray(Math.max(0, stop - tailAt))]);
  const text = decode(shown);
  if (text === null) return none;
  return { ...none, text, first, end: joined ? null : decode(tail), before, left: joined ? 0 : tailAt - stop, line: answer };
}
