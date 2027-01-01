import { open, type FileHandle } from "node:fs/promises";
import { parseLines, pictureOf, toItems, type Item, type Picture } from "./transcript.ts";

const STEP = 4_000_000, NEWLINE = 10;
async function readAt(file: FileHandle, from: number, to: number): Promise<Buffer> {
  const buffer = Buffer.alloc(to - from);
  let got = 0;
  while (got < buffer.length) {
    const { bytesRead } = await file.read(buffer, got, buffer.length - got, from + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return buffer.subarray(0, got);
}
/** The lines before `end`, the last one first. A conversation can be 200 MB, so it never holds more than one part and one line. */
async function* linesBack(file: FileHandle, end: number): AsyncGenerator<{ at: number; line: Buffer }> {
  let rest: Buffer[] = []; // the end of a line that starts in an earlier part
  for (let to = end; to > 0; to = Math.max(0, to - STEP)) {
    const from = Math.max(0, to - STEP), part = await readAt(file, from, to);
    let stop = part.length;
    for (let i = part.lastIndexOf(NEWLINE); i >= 0; i = i ? part.lastIndexOf(NEWLINE, i - 1) : -1) {
      const line = Buffer.concat([part.subarray(i + 1, stop), ...rest]);
      rest = []; stop = i;
      if (line.length) yield { at: from + i + 1, line };
    }
    rest.unshift(part.subarray(0, stop));
  }
  const line = Buffer.concat(rest);
  if (line.length) yield { at: 0, line };
}
const itemsOf = (line: Buffer): Item[] => parseLines(line.toString("utf8")).flatMap(toItems);
const isAnchor = (i: Item, id: string) => (i.kind === "tool" && i.id === id) || (i.kind === "text" && i.uuid === id);

export type Earlier = { items: Item[]; /** For the next call. Null: this is the start of the conversation. */ before: string | null };
/**
 * The items before `before`: the id of an item on the page, or the `before` of the last answer.
 * It gives `wanted` items and goes on to the message of yours that they belong to, so a page starts with a question.
 * Null: that place is not in the file.
 */
export async function earlier(path: string, before: string, wanted = 100): Promise<Earlier | null> {
  const file = await open(path);
  try {
    const { size } = await file.stat(), place = before.match(/^at:(\d+)$/)?.[1], end = place === undefined ? size : Number(place);
    if (end > size || (place !== undefined && end > 0 && (await readAt(file, end - 1, end))[0] !== NEWLINE)) return null;
    const pages: Item[][] = [];
    let found = place !== undefined, from = end, start = 0, count = 0, full = false, more = false;
    for await (const { at, line } of linesBack(file, end)) {
      let items: Item[];
      if (!found) {
        if (!line.includes(before)) continue;
        items = itemsOf(line);
        const i = items.findIndex((x) => isAnchor(x, before));
        if (i < 0) continue; // the result of that tool call, or a line that only names it
        found = true; from = at; items = items.slice(0, i);
      } else items = itemsOf(line);
      if (!items.length) continue;
      if (full) { more = true; break; }
      pages.push(items); count += items.length;
      full = (count >= wanted && items[0].kind === "user") || count >= wanted * 3;
      if (full) start = at;
    }
    if (!found) return null;
    const items = pages.reverse().flat();
    return { items: [...items, ...(await resultsAfter(file, from, size, items))], before: more ? `at:${start}` : null };
  } finally { await file.close(); }
}
/** The page above starts between a tool call and its result, so that result goes with the call. */
async function resultsAfter(file: FileHandle, from: number, size: number, items: Item[]): Promise<Item[]> {
  const waits = new Set(items.flatMap((i) => (i.kind === "tool" ? [i.id] : [])));
  for (const i of items) if (i.kind === "result") waits.delete(i.id);
  if (!waits.size || from >= size) return [];
  const text = (await readAt(file, from, Math.min(size, from + STEP))).toString("utf8");
  return parseLines(text).flatMap(toItems).filter((i) => i.kind === "result" && waits.has(i.id));
}

export type Prompt = {
  /** Claude read it while it worked, so it is a part of the turn before it. */ mid: boolean;
  /** The entry that it follows. Null: the conversation starts with it. */ parent: string | null;
  beforeTurn?: string;
  photos: Picture[]; /** What the page shows before it: at most `wanted` items. */ before: Item[];
};
/** One message of yours in the saved conversation. Null: it is not there. */
export async function promptAt(path: string, uuid: string, wanted = 0): Promise<Prompt | null> {
  const file = await open(path);
  try {
    let found: Prompt | null = null, talk = false, count = 0, checkTurn = false;
    const pages: Item[][] = [];
    for await (const { line } of linesBack(file, (await file.stat()).size)) {
      if (!found) {
        if (!line.includes(uuid)) continue;
        const [l] = parseLines(line.toString("utf8")), mid = l?.type === "attachment";
        if (!(mid ? l.attachment?.source_uuid === uuid : l?.type === "user" && l.uuid === uuid) || !toItems(l).some((i) => i.kind === "user")) continue;
        const content = mid ? l.attachment.prompt : l.message.content;
        found = { mid, parent: typeof l.parentUuid === "string" ? l.parentUuid : null, photos: (Array.isArray(content) ? content : []).flatMap(pictureOf), before: [] };
        if (typeof l.codexTurn === "string" && l.codexTurn) { found.beforeTurn = l.codexTurn; checkTurn = true; }
        if (!wanted || (!found.parent && !found.beforeTurn)) return found;
        continue;
      }
      const lines = parseLines(line.toString("utf8")), l = lines[0], items = lines.flatMap(toItems);
      if (checkTurn && l?.codexTurn && l.codexTurn !== found.beforeTurn) checkTurn = false;
      if (checkTurn && l?.codexTurn === found.beforeTurn && items.some((i) => i.kind === "user")) return { ...found, mid: true };
      if (count >= wanted) { if (checkTurn) continue; break; }
      if (found.beforeTurn) for (const i of items) if (i.kind === "text" || i.kind === "user") delete i.uuid;
      talk ||= l?.type === "user" || l?.type === "assistant";
      if (items.length) pages.push(items);
      if ((count += items.length) >= wanted && !checkTurn) break;
    }
    if (!found) return null;
    return { ...found, parent: talk ? found.parent : null, before: pages.reverse().flat().slice(-wanted) }; // before the first message there are only notes of Claude Code itself, which a new conversation gets too
  } finally { await file.close(); }
}
