import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, resolve } from "node:path";
import { kindOf, sendParts } from "./media.ts";
import { hasEnding, home, isFinished, type ToldFiles } from "./named.ts";
import { bookOf } from "./results.ts";
import { closed, isNote } from "./secrets.ts";

/* The files of a session, and the one way to open one of them. The page sends an ID, never a path. An ID counts only when it is in the list of that session, and the list is made again at each request. What Claude read, or what is only in a command or an output, can say what a name means. It never opens a file. */

export type SessionFile = { id: string; name: string; /** Full. */ path: string; size: number; changed: number; /** When Claude last named or wrote it. */ at: number; group: "finished" | "document" | "other"; view: "pdf" | "table" | "markdown" | "text" | "none" };
/** `path`: full, and empty when you have to choose. `state`: "keys" and "gone" have no file behind them. `card`: it shows as a card below this text. `later`: it changed after the next message of the user. */
export type NamedFile = { as: string; path: string; line: number; block: boolean; state: "file" | "choose" | "gone" | "keys"; ids: string[]; card: boolean; later: boolean };
export type SessionFiles = { /** Only what is there and may open. The newest first. */ files: SessionFile[]; /** By the uuid of the text. */ named: Record<string, NamedFile[]>; last: string; /** False: the disk did not answer for each name, so a file can be missing here. */ whole: boolean; /** False at the public address. */ open: boolean };

/** Why a file does not open. "type": the name is a link to a file of another type. */
type Shut = "keys" | "type";
type There = { id: string; path: string; real: string; size: number; changed: number; shut: Shut | null };
/** "other": a folder, a pipe or a device. "refused": Hwee may not look there, or there can be no such path. "unsure": the disk did not say. Only a clear "no such file" means that it is gone. */
type Look = There | "gone" | "other" | "refused" | "unsure";
const GONE = ["ENOENT", "ENOTDIR"], REFUSED = ["EACCES", "EPERM", "ELOOP", "ENAMETOOLONG", "EINVAL", "EILSEQ", "ERR_INVALID_ARG_VALUE"];
/** These errors say something about the one path. Each other one only says that there is no answer now, also when Hwee has too many files open. */
const meaning = (e: unknown): "gone" | "refused" | "unsure" => { const code = (e as NodeJS.ErrnoException).code ?? ""; return GONE.includes(code) ? "gone" : REFUSED.includes(code) ? "refused" : "unsure"; };
/** It opens nothing: to open a pipe waits for its other end. */
async function lookAt(path: string): Promise<Look> {
  try {
    const real = await realpath(path), s = await stat(real);
    if (!s.isFile()) return "other";
    const shut = closed(path, real) ? "keys" : extname(path).toLowerCase() !== extname(real).toLowerCase() ? "type" : null;
    return { id: createHash("sha1").update(real).digest("hex").slice(0, 16), path, real, size: s.size, changed: s.mtimeMs, shut };
  } catch (e) { return meaning(e); }
}

/** A network disk that is away can hold a thread of Node for minutes, and Node has four for all files. So these looks never take more than three, and no request waits longer than this for them. */
const AT_ONCE = 3, PATIENCE = 5_000;
/** The looks that run or wait, of all requests, the oldest first. Who asks for the same path meanwhile gets the same answer, so a dead path holds one of the three places and not one for each request. Nothing is kept: the next request looks again. */
const looks = new Map<string, { runs: boolean; /** Who waits for it. */ tell: Set<(l: Look) => void> }>();
let running = 0;
function goOn(): void {
  for (const [path, one] of looks) {
    if (running >= AT_ONCE) return;
    if (one.runs) continue;
    one.runs = true; running++;
    void lookAt(path).then((l) => { running--; looks.delete(path); for (const tell of one.tell) tell(l); goOn(); });
  }
}
/** The looks of one request. Each path is asked for only once. */
function looker() {
  const known = new Map<string, Promise<Look>>(), leave: (() => void)[] = []; let late = false;
  const look = (path: string): Promise<Look> => {
    const was = known.get(path);
    if (was) return was;
    const now = late ? Promise.resolve<Look>("unsure") : new Promise<Look>((tell) => {
      const one = looks.get(path) ?? { runs: false, tell: new Set() };
      one.tell.add(tell); looks.set(path, one);
      // One that nobody waits for any more does not start, else the queue of a dead disk only grows.
      leave.push(() => { tell("unsure"); one.tell.delete(tell); if (!one.runs && !one.tell.size && looks.get(path) === one) looks.delete(path); });
      goOn();
    });
    known.set(path, now); return now;
  };
  const done = () => { clearTimeout(timer); late = true; for (const l of leave.splice(0)) l(); }, timer = setTimeout(done, PATIENCE);
  return { look, all: () => Promise.all(known.values()), done };
}

/** Of the files with one name only the last ones are looked at. */
const MOST = 50;
type Found = { state: NamedFile["state"]; path: string; files: There[] };
/** As it is written, else a full path from this conversation that ends with it. Null: the name stays plain text. */
async function find(told: ToldFiles, look: (path: string) => Promise<Look>, cwd: string, name: string): Promise<Found | null> {
  const full = resolve(cwd, home(name)), here = await look(full), keys = (path: string): Found => ({ state: "keys", path, files: [] });
  if (typeof here === "object") return here.shut === "keys" ? keys(full) : here.shut ? null : { state: "file", path: full, files: [here] };
  // "/clear" and "/api/sessions" look like a full path too. Without an ending, only what Claude wrote was surely a file.
  if (/^~?\//.test(name)) return here === "other" ? null : closed(full, null) ? keys(full) : here === "gone" && (hasEnding(full) || told.wrote.has(full)) ? { state: "gone", path: full, files: [] } : null;
  if (here === "unsure" || here === "refused") return null;
  const file = basename(name), end = `/${name.replace(/^(?:\.{1,2}\/)+/, "")}`, paths = new Set([...told.paths.get(file) ?? [], ...(isFinished(file) ? told.made.get(file) ?? [] : [])].filter((p) => p.endsWith(end)).map((p) => resolve(p)));
  const all = (await Promise.all([...paths].slice(-MOST).map(look))).filter((l) => typeof l === "object"), files = [...new Map(all.filter((f) => !f.shut).map((f) => [f.id, f])).values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  if (!files.length) { const shut = all.find((f) => f.shut === "keys"); return shut ? keys(shut.path) : null; }
  return files.length === 1 ? { state: "file", path: files[0].path, files } : { state: "choose", path: "", files };
}

const isDocument = (path: string) => /\.(md|markdown|txt|html?)$/i.test(path);
/** By the name. A name that says nothing is "text", and then the content decides. */
const viewOf = (path: string): SessionFile["view"] => (/\.pdf$/i.test(path) ? "pdf" : /\.[ct]sv$/i.test(path) ? "table" : /\.(md|markdown)$/i.test(path) ? "markdown" : isFinished(path) ? "none" : "text");
/** `shut`: the files that a name leads to and that do not open. The page never gets them, but a request for one gets the reason. `id`: only this file is wanted, so the looks end as soon as one that opens is found. `gone`: they end too when nobody waits for the answer any more. */
async function listOf(told: ToldFiles, id?: string, gone?: AbortSignal): Promise<{ files: Map<string, There & { at: number }>; shut: Map<string, Shut>; named: Map<string, NamedFile[]>; last: string; whole: boolean }> {
  const { look, all, done } = looker(), files = new Map<string, There & { at: number }>(), shut = new Map<string, Shut>(), named = new Map<string, NamedFile[]>(), { last } = told; let whole = true;
  const until = async (path: string) => { const l = await look(path); if (typeof l === "object" && l.id === id && !l.shut) done(); return l; };
  if (gone?.aborted) done(); else gone?.addEventListener("abort", done, { once: true });
  const add = (f: There, at: number) => { const was = files.get(f.id); if (!was || at > was.at) files.set(f.id, { ...f, at }); };
  try {
    const [said, wrote] = await Promise.all([
      Promise.all((id ? told.says.toReversed() : told.says).map(async (s) => ({ s, names: await Promise.all(s.names.map(async (n) => ({ n, found: await find(told, until, s.cwd, n.path) }))) }))),
      Promise.all([...told.wrote].filter(([path]) => !kindOf(path)).map(async ([path, at]) => ({ at, f: await (isNote(path) ? look : until)(path) }))),
    ]);
    for (const { s, names } of said) {
      const next = told.turns[s.turn + 1] ?? Infinity, cards = new Set<string>();
      named.set(s.uuid, names.flatMap(({ n: { as, line, block }, found }) => {
        if (!found) return [];
        const { state, path } = found, ids = found.files.map((f) => f.id), card = state === "file" && s.ends && isFinished(path) && !cards.has(ids[0]);
        if (card) cards.add(ids[0]);
        for (const f of found.files) add(f, s.at);
        return [{ as, path, line, block, state, ids, card, later: state === "file" && found.files[0].changed > next }];
      }));
    }
    for (const { at, f } of wrote) if (typeof f === "object" && !f.shut && (files.has(f.id) || !isNote(f.path))) add(f, at);
    for (const f of await all()) if (f === "unsure") whole = false; else if (typeof f === "object" && f.shut && shut.get(f.id) !== "keys") shut.set(f.id, f.shut);
  } finally { done(); gone?.removeEventListener("abort", done); }
  return { files, shut, named, last, whole };
}
export async function filesOf(transcript: string): Promise<Omit<SessionFiles, "open">> {
  const { files, named, last, whole } = await listOf((await bookOf(transcript)).told);
  return {
    files: [...files.values()].sort((a, b) => b.at - a.at).map(({ id, path, size, changed, at }) => ({ id, name: basename(path), path, size, changed, at, group: isFinished(path) ? "finished" : isDocument(path) ? "document" : "other", view: viewOf(path) })),
    named: Object.fromEntries([...named].filter(([, names]) => names.length)), last, whole,
  };
}

export type Opened = { handle: FileHandle; path: string; size: number; changed: number };
/** The only way to the content of a file of a session. "busy": the disk did not answer, so nobody knows if it is there. Who gets the handle closes it, and reads only from it: behind the path can be another file by then. `gone`: who asked is not there any more. `between`: for the test that swaps the file after the check. */
export async function openFileOf(transcript: string, id: string, gone?: AbortSignal, between?: () => Promise<void> | void): Promise<Opened | "missing" | "keys" | "type" | "busy"> {
  const word = (e: unknown) => (meaning(e) === "unsure" ? "busy" : "missing");
  if (!/^[0-9a-f]{16}$/.test(id)) return "missing";
  const { files, shut, whole } = await listOf((await bookOf(transcript)).told, id, gone), path = files.get(id)?.path;
  if (path === undefined) return shut.get(id) ?? (whole ? "missing" : "busy");
  if (gone?.aborted) return "busy";
  const now = await lookAt(path);
  if (now === "unsure") return "busy";
  if (typeof now !== "object" || now.id !== id) return "missing"; // the name leads somewhere else since the list was made
  if (now.shut) return now.shut;
  await between?.();
  let handle: FileHandle, good = false;
  try { handle = await open(now.real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) { return word(e); }
  try {
    // The same number on the disk is not enough: when a folder above it became a link, the name and the handle both lead to the new file. BigInt, because Windows has numbers that are too long for a normal one.
    const s = await handle.stat(), mine = await handle.stat({ bigint: true });
    if (!s.isFile() || (await realpath(path)) !== now.real) return "missing";
    const there = await stat(now.real, { bigint: true });
    if (there.dev !== mine.dev || there.ino !== mine.ino) return "missing";
    good = true;
    return { handle, path, size: s.size, changed: s.mtimeMs };
  } catch (e) { return word(e); } finally { if (!good) await handle.close().catch(() => {}); }
}

/** Always as a file to keep, never as a page: a script in it must not run with your login. */
export function sendDownload(req: IncomingMessage, res: ServerResponse, { handle, path, size, changed }: Opened): void {
  const close = () => void handle.close().catch(() => {});
  if (res.destroyed) return close(); // you left before the file was open
  res.on("close", close); // also when nothing was read: an empty file, or a part that is not there
  res.setHeader("x-content-type-options", "nosniff"); res.setHeader("content-security-policy", "sandbox; default-src 'none'"); res.setHeader("cache-control", "private, no-cache");
  sendParts(req, res, { type: /\.pdf$/i.test(path) ? "application/pdf" : "application/octet-stream", size, changed, name: basename(path).toWellFormed() }, (part) => handle.createReadStream(part ?? { start: 0, end: size - 1 }), true);
}
