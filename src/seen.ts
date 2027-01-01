import { createHash } from "node:crypto";
import { basename, inText, isRooted, resolve, ROOT, slash } from "./path.ts";
import type { Ref } from "./lines.ts";
import { NAMES_MEDIA, spokenIn, type Spoken } from "./media.ts";
import { HOME } from "./paths.ts";
import { HEAD, sizeOf } from "./pixels.ts";
import { pictureOf, toItems, type Picture } from "./transcript.ts";

/* What a conversation says about pictures, video and sound: which ones Claude looked at, which ones it named, and where a name can come from. src/gallery.ts makes groups of it. */

/** One request of you, and what came out of it. */
export type Turn = { text: string; at: number };
/** A text of Claude that names files. */
export type Say = { uuid: string; cwd: string; at: number; turn: number; /** The turn ended with this text, so it is an answer. Else Claude worked on. */ ends: boolean; names: Spoken[] };
/** A picture that Claude got. `key` is its place in the file. */
export type Look = { key: string; ref: Ref; n: number; hash: string; at: number; turn: number; /** The tool that gave it. */ tool: string; /** The file that Claude read. Empty: it was never a file here. */ path: string; width: number; height: number };
export type Seen = {
  turns: Turn[]; says: Say[]; looks: Look[]; /** When the conversation began. */ start: number;
  /** Full paths in calls, in outputs and in texts, by the name of the file. */ paths: Map<string, Set<string>>;
  /** Files that you named or attached: they are yours. */ given: Set<string>; /** Your own words that name such files. A path can be written in many ways, and the name of the file is in all of them. */ told: string[];
  /** Paths in calls and outputs that start from the folder of that moment. Only a guess, so they say what is used, never what a name means. */ near: Set<string>;
  calls: Map<string, { tool: string; path: string }>;
};
export const emptySeen = (): Seen => ({ turns: [], says: [], looks: [], start: 0, paths: new Map(), given: new Set(), told: [], near: new Set(), calls: new Map() });

const IMAGE = Buffer.from('"type":"image"'), PROMPT = Buffer.from('"type":"user"'), RESULT = Buffer.from('"tool_result"'), TOOL = Buffer.from('"name":"mcp__');
/** Most lines say nothing about pictures, and parsing all of them would take seconds. A picture makes a line of 1 MB, so that is asked first. */
export const matters = (line: Buffer): boolean => line.includes(IMAGE) || (line.includes(PROMPT) && !line.includes(RESULT)) || line.includes(TOOL) || NAMES_MEDIA.test(line.toString("latin1"));

/** On Windows a full path can also start with a drive. */
const withRoot = (re: RegExp) => new RegExp(re.source.replaceAll("(?:~|)", ROOT), re.flags);
/** A full path in the middle of an output or of a command. */
const FULL = withRoot(/(?<![\w.~:/-])(?:~|)\/(?:[^\s"'`<>|\\:*?()[\]{},;=]+\/)*[^\s"'`<>|\\:*?()[\]{},;=/]+\.(?:png|jpe?g|gif|webp|mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac)(?![\w/])/gi);
/** A full path with a space: in quotes, or with "\\ " as a shell writes it. */
const SPACED = withRoot(/(["'`])((?:~|)\/[^"'`\n]*? [^"'`\n]*\.(?:png|jpe?g|gif|webp|mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac))\1|(?<![\w.~:/-])((?:~|)\/(?:[^\s"'`<>|\\]|\\ )*\\ (?:[^\s"'`<>|\\]|\\ )*\.(?:png|jpe?g|gif|webp|mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac))(?![\w/])/gi);
const RELATIVE = /(?<![^\s"'`=(:,])(?![~/])[^\s"'`<>|\\:*?()[\]{},;=]+\.(?:png|jpe?g|gif|webp|mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac)(?![\w/])/gi;
function nearOf(seen: Seen, value: unknown, cwd: string): void {
  if (typeof value === "string") { if (NAMES_MEDIA.test(value)) for (const [path] of inText(value).matchAll(RELATIVE)) seen.near.add(resolve(cwd, path)); }
  else if (value && typeof value === "object") for (const v of Object.values(value)) nearOf(seen, v, cwd);
}
/** If you named a file with this name. "data.png" does not name "a.png". */
export function isTold(seen: Pick<Seen, "told">, path: string): boolean {
  const name = basename(path);
  return seen.told.some((text) => { for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) if (!/[\p{L}\p{N}_-]/u.test(text[at - 1] ?? "")) return true; return false; });
}
function tell(seen: Seen, text: string): void { if (NAMES_MEDIA.test(text)) seen.told.push(text.split("\n").filter((l) => NAMES_MEDIA.test(l)).join("\n").replaceAll("\\ ", " ")); }
const home = (path: string) => slash(path).replace(/^~(?=\/)/, HOME);
function keep(seen: Seen, path: string): void {
  const full = home(path), name = basename(full), all = seen.paths.get(name) ?? new Set();
  seen.paths.set(name, all.add(full));
}
function pathsOf(seen: Seen, from: unknown): void {
  if (typeof from === "string") {
    if (!NAMES_MEDIA.test(from)) return;
    const value = inText(from);
    if ((/^[~/]/.test(value) || isRooted(value)) && !value.includes("\n") && !/\s[~/]/.test(value) && NAMES_MEDIA.test(value.slice(-6))) return keep(seen, value); // the whole of it, also with a space in a name
    for (const [path] of value.matchAll(FULL)) keep(seen, path);
    if (value.includes(" ")) for (const m of value.matchAll(SPACED)) keep(seen, m[2] ?? m[3].replaceAll("\\ ", " "));
  } else if (Array.isArray(from)) for (const v of from) pathsOf(seen, v);
  else if (from && typeof from === "object") for (const v of Object.values(from)) pathsOf(seen, v);
}
const wordsOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => (b?.type === "text" ? String(b.text) : "")).join("\n") : "");
/** The first line of your message that says something. */
const titleOf = (text: string) => text.replace(/@"[^"]*"/g, "").replace(/^\[image\]$/gm, "").split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 200) ?? "";

export function see(seen: Seen, line: any, ref: Ref): void {
  if (!line || line.isSidechain) return;
  if (typeof line.timestamp !== "string") line = { ...line, timestamp: "" }; // `toItems` reads it too
  const at = Date.parse(line.timestamp) || 0, content = line.message?.content, cwd = typeof line.cwd === "string" ? slash(line.cwd) : HOME;
  seen.start ||= at;
  if (line.type === "assistant" && Array.isArray(content)) {
    const names: Spoken[] = [];
    for (const b of content) {
      if (b?.type === "text") { names.push(...spokenIn(String(b.text))); pathsOf(seen, String(b.text)); }
      if (b?.type !== "tool_use") continue;
      pathsOf(seen, b.input); nearOf(seen, b.input, cwd);
      const path = b.name === "Read" ? String(b.input?.file_path ?? "") : "";
      if (path || String(b.name).startsWith("mcp__")) seen.calls.set(b.id, { tool: String(b.name), path: path && resolve(cwd, home(path)) });
    }
    if (names.length) seen.says.push({ uuid: String(line.uuid ?? ""), cwd, at, turn: Math.max(0, seen.turns.length - 1), ends: line.message.stop_reason !== "tool_use", names });
    return;
  }
  for (const i of toItems(line)) {
    if (i.kind !== "user" || !["human", undefined].includes(line.origin?.kind)) continue;
    if (!i.mid) seen.turns.push({ text: titleOf(i.text), at });
    for (const { path } of spokenIn(i.text)) seen.given.add(resolve(cwd, home(path)));
    for (const [, path] of i.text.matchAll(/@"([^"\n]+)"/g)) seen.given.add(resolve(cwd, home(path)));
    pathsOf(seen, i.text); tell(seen, i.text);
  }
  if (line.type !== "user" || !Array.isArray(content)) return;
  if (line.toolUseResult?.answers) tell(seen, JSON.stringify(line.toolUseResult.answers)); // your answer to a question of Claude
  let n = 0;
  for (const b of content) {
    if (b?.type !== "tool_result") continue;
    const from = seen.calls.get(b.tool_use_id) ?? { tool: "", path: "" };
    seen.calls.delete(b.tool_use_id);
    pathsOf(seen, wordsOf(b.content)); nearOf(seen, wordsOf(b.content), cwd);
    for (const p of picturesIn(b)) {
      const size = sizeOf(Buffer.from(p.data.slice(0, 4_000), "base64")) ?? sizeOf(Buffer.from(p.data.slice(0, (HEAD / 3) * 4), "base64"));
      seen.looks.push({ key: `${ref.at}-${n}`, ref, n: n++, hash: createHash("sha1").update(p.data).digest("hex"), at, turn: Math.max(0, seen.turns.length - 1), ...from, width: size?.width ?? 0, height: size?.height ?? 0 });
    }
  }
}
const picturesIn = (b: any): Picture[] => (b?.type === "tool_result" && Array.isArray(b.content) ? b.content.flatMap(pictureOf) : []);
/** All pictures of a line, in the order of `Look.n`. */
export const pictures = (line: any): Picture[] => (Array.isArray(line?.message?.content) ? line.message.content.flatMap(picturesIn) : []);
