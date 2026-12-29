import { createHash } from "node:crypto";
import { constants, open, realpath } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { readAt } from "./lines.ts";
import { kindOf } from "./media.ts";
import { FILES_DIR, HOME } from "./paths.ts";
import { HEAD, sizeOf, type Pixels } from "./pixels.ts";
import { bookOf } from "./results.ts";
import { closed } from "./secrets.ts";
import { isTold, type Look, type Seen } from "./seen.ts";
import { DAYS, trashed } from "./trash.ts";

/* The pictures, videos and sound of a conversation, in groups: one for each request of you. The answer, the sidebar and the clean-up all show this one list, so a name means the same file everywhere. */
export type Piece = {
  /** The same in each look, as long as the group and the file are the same. */ id: string; kind: "image" | "video" | "sound"; /** The caption, the name of the file, or where it came from. */ name: string;
  /** The full path. Empty: it was never a file on this computer. */ path: string;
  /** The file as it is now. Null: there is none. */ file: { size: number; changed: number } | null;
  /** The key of the copy in the conversation. Empty: there is none. */ copy: string;
  /** What the page shows. "none": nothing is left of it. "keys": it can hold keys, so only its name shows. */ show: "file" | "copy" | "none" | "keys";
  width: number; height: number; at: number;
  /** An answer names it. Else Claude looked at it for its own work. */ forYou: boolean;
  /** The file changed after your next message. */ later: boolean;
  /** Another version of the same file in this group. */ older: boolean;
  /** You named or attached it. */ yours: boolean;
  /** More than one file has this name: you choose. */ choices: string[];
  /** You deleted it here. It can come back until that time. */ deleted: { batch: string; until: number } | null;
};
export type Group = { id: number; /** The first line of your message. */ text: string; at: number; pieces: Piece[] };
/** A name in a text of Claude. `as` is how it is written there. `set`: it shows below the text. */
export type Named = { as: string; group: number; id: string; set: boolean };
export type Gallery = { /** The newest first. */ groups: Group[]; /** By the uuid of the text. */ named: Record<string, Named[]> };

type Info = { path: string; real: string; size: number; changed: number; born: number } & Pixels;
const sizes = new Map<string, Pixels>();
/** Null: there is no such file, or behind its name is one of another kind. "keys": it can hold keys. It is not opened then, for also a size or a time says something about it: the first bytes of a picture are its width and height. */
async function lookAt(path: string): Promise<Info | "keys" | null> {
  const kind = kindOf(path), real = kind && await realpath(path).catch(() => null);
  if (real && closed(path, real)) return "keys";
  if (!real || !kindOf(real)) return null;
  const file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!file) return null;
  try {
    const s = await file.stat(), key = `${real} ${s.size} ${s.mtimeMs}`;
    if (!s.isFile() || await realpath(path).catch(() => null) !== real) return null; // since the question above the name can lead to another file
    let size = sizes.get(key);
    if (!size) {
      size = (kind === "image" && sizeOf(await readAt(file, 0, Math.min(HEAD, s.size)))) || { width: 0, height: 0 };
      if (sizes.size > 20_000) sizes.clear();
      sizes.set(key, size);
    }
    return { path, real, size: s.size, changed: s.mtimeMs, born: s.birthtimeMs, ...size };
  } finally { await file.close(); }
}
/** Null also for a file that can hold keys. */
export async function infoOf(path: string): Promise<Info | null> { const l = await lookAt(path); return l === "keys" ? null : l; }

/** Of the files with one name only the last ones are looked at. */
const MOST = 50;
/** The files behind the names of one look at the list. Each is asked for only once. */
function finder(seen: Seen, isDeleted: (path: string) => boolean) {
  const known = new Map<string, ReturnType<typeof lookAt>>(), look = (path: string) => { const was = known.get(path) ?? lookAt(path); known.set(path, was); return was; };
  /** As it is written, else a full path from this conversation that ends with it. */
  const find = async (cwd: string, name: string): Promise<{ full: string; found: Info | "keys" | null; choices: string[] }> => {
    const full = resolve(cwd, name.replace(/^~(?=\/)/, HOME)), here = await look(full);
    // The same words for a file with keys that is not there: Hwee does not say if it is.
    if (here || /^[~/]/.test(name) || isDeleted(full)) return { full, found: here ?? (/^[~/]/.test(name) && kindOf(full) && closed(full, null) ? "keys" : null), choices: [] };
    const end = `/${name.replace(/^(?:\.{1,2}\/)+/, "")}`, paths = [...seen.paths.get(basename(name)) ?? []].filter((p) => p !== full && p.endsWith(end)).slice(-MOST), all = await Promise.all(paths.map(look));
    const real = [...new Map(all.flatMap((i) => (i && i !== "keys" ? [[i.real, i] as const] : []))).values()], shut = real.length ? -1 : all.indexOf("keys");
    if (shut >= 0) return { full: paths[shut], found: "keys", choices: [] };
    const gone = real.length ? undefined : paths.find(isDeleted);
    if (gone) return { full: gone, found: null, choices: [] };
    return { full, found: real.length === 1 ? real[0] : null, choices: real.length > 1 ? real.map((i) => i.path).sort() : [] };
  };
  return { look, find };
}
const ATTACHED = /^[0-9a-f]{8}\//;
const isYours = (seen: Seen, path: string) => seen.given.has(path) || isTold(seen, path) || (path.startsWith(`${FILES_DIR}/`) && ATTACHED.test(path.slice(FILES_DIR.length + 1)));
/** "mcp__plugin_playwright_playwright__browser_take_screenshot" is "Browser". */
function sourceOf(tool: string): string {
  if (/playwright|browser|chrome/i.test(tool)) return "Browser";
  const name = tool.match(/^mcp__(?:plugin_)?(?:claude_ai_)?([a-z0-9]+)/i)?.[1];
  return name ? `${name[0].toUpperCase()}${name.slice(1)}` : "Picture";
}

export async function galleryOf(path: string): Promise<Gallery> { return makeGallery((await bookOf(path)).seen); }
export async function makeGallery(seen: Seen): Promise<Gallery> {
  const deleted = new Map((await trashed()).toReversed().flatMap((b) => b.files.map((f) => [f.path, { batch: b.id, until: b.at + DAYS * 86_400_000 }] as const)));
  const { look, find } = finder(seen, (path) => deleted.has(path)), groups = new Map<number, Map<string, Piece>>(), named: Gallery["named"] = {};
  const endOf = (turn: number) => seen.turns[turn + 1]?.at ?? Infinity;
  const looksAt = new Map<string, Look[]>(), looksIn = new Map<number, Look[]>();
  for (const l of seen.looks) { if (l.path) looksAt.set(l.path, [...looksAt.get(l.path) ?? [], l]); const all = looksIn.get(l.turn); if (all) all.push(l); else looksIn.set(l.turn, [l]); }
  const pieceOf = (turn: number, key: string, make: () => Omit<Piece, "id" | "yours">): Piece => {
    const group = groups.get(turn) ?? new Map<string, Piece>(); groups.set(turn, group);
    let piece = group.get(key);
    if (!piece) { const made = make(); group.set(key, piece = { ...made, id: createHash("sha1").update(`${turn} ${key}`).digest("hex").slice(0, 12), yours: made.path !== "" && isYours(seen, made.path) }); }
    return piece;
  };
  /** One file in one group. The version of that time is shown, when the conversation has a copy from the same request: an older copy can show something else. */
  const ofFile = (turn: number, full: string, seenAs: Info | "keys" | null, at: number, choices: string[] = [], name = basename(full)) => { const keys = seenAs === "keys", found = keys ? null : seenAs; return pieceOf(turn, found?.real ?? full, () => {
    const looks = [found?.path, full].flatMap((p) => looksAt.get(p ?? "") ?? []), later = found !== null && found.changed > endOf(turn), mine = looks.findLast((l) => l.turn === turn);
    const copy = found ? mine : mine ?? looks.findLast((l) => l.at <= endOf(turn)) ?? looks[0] ?? (choices.length || keys ? undefined : seen.looks.findLast((l) => l.path.endsWith(`/${name.replace(/^(?:\.{1,2}\/)+/, "")}`)));
    const show = found && !(later && copy) ? "file" : copy ? "copy" : keys ? "keys" : "none", size = show === "copy" ? copy! : found;
    return { kind: kindOf(full)!, name: basename(full), path: found?.path ?? (copy?.path || full), file: found && { size: found.size, changed: found.changed }, copy: copy?.key ?? "", show, width: size?.width ?? 0, height: size?.height ?? 0, at, forYou: false, later, older: false, choices, deleted: found || keys ? null : deleted.get(full) ?? null };
  }); };

  const said = await Promise.all(seen.says.map(async (s) => ({ s, all: await Promise.all(s.names.map(async (n) => ({ n, ...await find(s.cwd, n.path) }))) })));
  for (const { s, all } of said) for (const { n, full, found, choices } of all) {
    const piece = ofFile(s.turn, full, found, s.at, choices, n.path), set = s.ends || n.shown;
    if (set && !piece.forYou) { piece.forYou = true; piece.at = s.at; }
    if (n.caption && (set || piece.name === basename(piece.path))) piece.name = n.caption;
    (named[s.uuid] ??= []).push({ as: n.path, group: s.turn, id: piece.id, set });
  }
  for (const [turn, looks] of looksIn) {
    const shown = new Set<string>(), last = new Map(looks.map((l) => [l.path || l.hash, l]));
    for (const l of looks.toReversed()) { // the newest version of a file stands for the file
      if (shown.has(l.hash)) continue;
      if (l.path && last.get(l.path) === l) { shown.add(l.hash); ofFile(turn, l.path, await look(l.path), l.at); continue; }
      if (!l.path && looks.some((x) => x.path && x.hash === l.hash)) continue; // Claude made a screenshot and then read its file
      shown.add(l.hash);
      pieceOf(turn, `look ${l.key}`, () => ({ kind: "image", name: l.path ? basename(l.path) : sourceOf(l.tool), path: l.path, file: null, copy: l.key, show: "copy", width: l.width, height: l.height, at: l.at, forYou: false, later: false, older: l.path !== "", choices: [], deleted: null }));
    }
  }
  // An answer named one of these files, and only you know which.
  const maybe = new Set([...groups.values()].flatMap((g) => [...g.values()].flatMap((p) => (p.forYou ? p.choices : []))));
  for (const g of groups.values()) for (const p of g.values()) if (maybe.has(p.path)) p.forYou = true;
  return { named, groups: [...groups].sort(([a], [b]) => b - a).map(([id, pieces]) => {
    const all = [...pieces.values()];
    return { id, text: seen.turns[id]?.text ?? "", at: Math.max(...all.map((p) => p.at)), pieces: [...all.filter((p) => p.forYou), ...all.filter((p) => !p.forYou).sort((a, b) => b.at - a.at)] };
  }) };
}
