import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, resolve } from "node:path";
import { pipeline } from "node:stream";
import { HOME } from "./paths.ts";

/* Sound and video files: to play on the page, and to save on the device that you look from. */
const TYPES: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", ogv: "video/ogg",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
};
const typeOf = (path: string): string | undefined => TYPES[path.match(/\.(\w+)$/)?.[1].toLowerCase() ?? ""];
/** Where a file with sound or video is named: a link in Markdown, or its path in the text. The same rule as for the links in a message (web/src/markdown.tsx). */
const ENDS = Object.keys(TYPES).join("|"), LINKED = new RegExp(`\\]\\(<?([^)>\\n]+\\.(?:${ENDS}))>?\\)`, "gi"), WRITTEN = new RegExp(`(?<![\\p{L}\\p{N}_/:.~@-])(?:~\\/|\\/|(?:\\.{1,2}\\/)+)?(?:[\\p{L}\\p{N}_@.+-]+\\/)*[\\p{L}\\p{N}_@.+-]+\\.(?:${ENDS})(?![\\p{L}\\p{N}_/-])`, "giu");
/** A quick look, before a line of a conversation is parsed. */
export const NAMES_MEDIA = new RegExp(`\\.(?:${ENDS})(?!\\w)`, "i");
/** The files that a text names. Not those in a code block: they are part of a command or of a program. */
export function mediaIn(text: string): string[] {
  const out: string[] = [], clean = text.replace(/^( *)(```|~~~)[\s\S]*?(^ *\2|$(?![\s\S]))/gm, "");
  const rest = clean.replace(LINKED, (_, path: string) => { if (!/^[a-z][\w+.-]*:|^\/\//i.test(path)) { try { out.push(decodeURIComponent(path)); } catch { out.push(path); } } return " "; }).replace(/https?:\/\/\S+/g, " ");
  for (const [path] of rest.matchAll(WRITTEN)) out.push(path);
  return [...new Set(out)];
}
export type Media = { path: string; real: string; type: string; size: number; changed: number };
/** Like findImage: the real file must be sound or video too, not only the link to it. There is no largest size, because the file is never read as a whole. */
export async function findMedia(cwd: string, path: string): Promise<Media | "missing" | "not-media"> {
  const full = resolve(HOME, cwd, path.replace(/^~(?=\/)/, HOME));
  const real = await realpath(full).catch(() => null);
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
/** In parts: Safari plays nothing without them, and no browser can jump to another moment. `save`: the browser keeps it as a file. */
export function sendMedia(req: IncomingMessage, res: ServerResponse, { path, real, type, size, changed }: Media, save = false): void {
  const tag = `"${size}-${Math.round(changed)}"`, since = req.headers["if-range"];
  const part = since && since !== tag ? null : rangeOf(req.headers.range, size); // the file changed since the first part: all of it again
  res.setHeader("accept-ranges", "bytes"); res.setHeader("etag", tag);
  if (part === "none") return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
  if (save) res.setHeader("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(basename(path)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
  if (part) res.setHeader("content-range", `bytes ${part.from}-${part.to}/${size}`);
  res.writeHead(part ? 206 : 200, { "content-type": type, "content-length": part ? part.to - part.from + 1 : size, "cache-control": "private, max-age=600" });
  if (!size) return void res.end();
  // A browser often breaks off, for example at a jump. Then the file is closed too.
  pipeline(createReadStream(real, part ? { start: part.from, end: part.to } : { end: size - 1 }), res, () => {});
}
