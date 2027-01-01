import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, hasDrive, inText, realpath, resolve, ROOT, slash } from "./path.ts";
import { pipeline, type Readable } from "node:stream";
import { HOME } from "./paths.ts";
import { closed } from "./secrets.ts";

/* Sound and video files: to play on the page, and to save on the device that you look from. */
const TYPES: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", ogv: "video/ogg",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
};
const typeOf = (path: string): string | undefined => TYPES[path.match(/\.(\w+)$/)?.[1].toLowerCase() ?? ""];
const PICTURES = ["png", "jpg", "jpeg", "gif", "webp"];
/** What the page can show in an answer. By the end of the name. */
export const kindOf = (path: string): "image" | "video" | "sound" | null => { const end = path.match(/\.(\w+)$/)?.[1].toLowerCase() ?? ""; return PICTURES.includes(end) ? "image" : Object.hasOwn(TYPES, end) ? (TYPES[end].startsWith("audio/") ? "sound" : "video") : null; };
/** Where such a file is named: an image or a link in Markdown, or its path in the text. The same rule as for the links in a message (web/src/markdown.tsx). */
const ENDS = [...PICTURES, ...Object.keys(TYPES)].join("|"), LINKED = new RegExp(`(!?)\\[([^\\]\\n]*)\\]\\(<?([^)>\\n]+\\.(?:${ENDS}))>?\\)`, "gi"), WRITTEN = new RegExp(`(?<![\\p{L}\\p{N}_/:.~@-])(?:${ROOT}\\/|(?:\\.{1,2}\\/)+)?(?:[\\p{L}\\p{N}_@.+-]+\\/)*[\\p{L}\\p{N}_@.+-]+\\.(?:${ENDS})(?![\\p{L}\\p{N}_/-])`, "giu");
/** A quick look, before a line of a conversation is parsed. */
export const NAMES_MEDIA = new RegExp(`\\.(?:${ENDS})(?!\\w)`, "i");
/** `shown`: written as an image in Markdown, which says "show this". */
export type Spoken = { path: string; caption: string; shown: boolean };
const outside = (path: string) => !hasDrive(path) && /^[a-z][\w+.-]*:|^\/\//i.test(path);
/** The files that a text names, in its order, each once. Not those in a code block: they are part of a command or of a program. */
export function spokenIn(text: string): Spoken[] {
  const out = new Map<string, Spoken & { at: number }>(), clean = inText(text).replace(/^( *)(```|~~~)[\s\S]*?(^ *\2|$(?![\s\S]))/gm, (block) => " ".repeat(block.length));
  const add = (path: string, caption: string, shown: boolean, at: number) => { const was = out.get(path); if (!was) out.set(path, { path, caption, shown, at }); else if (shown && !was.shown) out.set(path, { path, caption, shown, at: was.at }); };
  const rest = clean.replace(LINKED, (all: string, mark: string, caption: string, path: string, at: number) => {
    let plain = path; try { plain = decodeURIComponent(path); } catch { /* a real % in the name */ }
    if (!outside(path)) add(plain, mark ? caption.trim() : "", mark === "!", at);
    return " ".repeat(all.length);
  }).replace(/https?:\/\/\S+/g, (url) => " ".repeat(url.length));
  for (const m of rest.matchAll(WRITTEN)) add(m[0], "", false, m.index);
  return [...out.values()].sort((a, b) => a.at - b.at).map(({ at: _, ...s }) => s);
}
export type Media = { path: string; real: string; type: string; size: number; changed: number };
/** Like findImage: the real file must be sound or video too, not only the link to it. There is no largest size, because the file is never read as a whole. */
export async function findMedia(cwd: string, path: string): Promise<Media | "keys" | "missing" | "not-media"> {
  const full = resolve(HOME, cwd, slash(path).replace(/^~(?=\/)/, HOME));
  const real = await realpath(full).catch(() => null);
  if (closed(full, real)) return "keys";
  const info = real && (await stat(real));
  if (!real || !info || !info.isFile()) return "missing";
  const type = typeOf(real);
  return type && typeOf(full) ? { path: full, real, type, size: info.size, changed: info.mtimeMs } : "not-media";
}

/** The part of the file that the browser asks for, both ends included. Null: all of it, also for what we do not know, as HTTP allows. "none": there is no such part. */
export function rangeOf(header: string | undefined, size: number): { from: number; to: number } | "none" | null {
  const [, a, b] = header?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!a && !b) return null;
  if (a && b && Number(b) < Number(a)) return null;
  const from = a ? Number(a) : Math.max(0, size - Number(b)), to = a && b ? Math.min(Number(b), size - 1) : size - 1;
  return from > to ? "none" : { from, to };
}
/** In parts: Safari plays nothing without them, and no browser can jump to another moment. `from` gives the bytes, all of them without a part. `save`: the browser keeps it as a file. */
export function sendParts(req: IncomingMessage, res: ServerResponse, { type, size, changed, name }: { type: string; size: number; changed: number; name: string }, from: (part?: { start: number; end: number }) => Readable, save: boolean): void {
  const tag = `"${size}-${Math.round(changed)}"`, since = req.headers["if-range"];
  const part = since && since !== tag ? null : rangeOf(req.headers.range, size); // the file changed since the first part: all of it again
  res.setHeader("accept-ranges", "bytes"); res.setHeader("etag", tag);
  if (part === "none") return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
  if (save) res.setHeader("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
  if (part) res.setHeader("content-range", `bytes ${part.from}-${part.to}/${size}`);
  if (!res.hasHeader("cache-control")) res.setHeader("cache-control", "private, max-age=600");
  res.writeHead(part ? 206 : 200, { "content-type": type, "content-length": part ? part.to - part.from + 1 : size });
  if (!size) return void res.end();
  // A browser often breaks off, for example at a jump. Then the file is closed too.
  pipeline(from(part ? { start: part.from, end: part.to } : undefined), res, () => {});
}
export function sendMedia(req: IncomingMessage, res: ServerResponse, { path, real, type, size, changed }: Media, save = false): void {
  sendParts(req, res, { type, size, changed, name: basename(path) }, (part) => createReadStream(real, part ?? { end: size - 1 }), save);
}
