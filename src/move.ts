import { randomUUID } from "node:crypto";
import { constants, existsSync, rmdirSync, rmSync, statSync } from "node:fs";
import { cp, copyFile, mkdir, statfs } from "node:fs/promises";
import { dirname, join, ruled } from "./path.ts";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { chosenAfter } from "./chosen.ts";
import { HttpError } from "./http.ts";
import { live, LiveSession, MAX_LIVE, type First, type Photo } from "./live.ts";
import { folderOf, locate } from "./locate.ts";
import type { Mode } from "./modes.ts";
import { allMoves, cameFrom, dropMove, heldBy, noteMove, wentTo, type Move } from "./moved.ts";
import { dirOf, maySend, nameOf, wrongFolder, type Profile } from "./profile.ts";
import { linkOf, projectOf, sameProjects } from "./project.ts";
import { listRunning } from "./sessions.ts";
import { isGood } from "./stop.ts";
import { findTranscript, readTail } from "./transcript.ts";

/*
 * A session goes on in another profile. The steps, each with a way back:
 * stop the first session, note the move, copy the conversation, start the new session and send your message. The first good
 * answer proves that the other account works: then the first session closes. Without one, all that was made goes away again,
 * and the first session is open as before. The note is on the disk, so a restart in the middle ends in one of the two as well.
 */
export type Order = { id: string; profile: Profile; to: Profile; kind: Move["kind"]; /** What Claude reads first in a new conversation without the old one. */ brief: string; text: string; photos: Photo[]; mode: Mode; model?: string; effort?: EffortLevel };

const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
/** Two presses, or two devices, get one move. */
const going = new Map<string, Promise<LiveSession>>();
/** Too large for the note. A restart loses them. */
const kept = new Map<string, Photo[]>();
let leaving = false;
/** This service stops: the next one decides about what is in the middle. */
export function leaveMoves(): void { leaving = true; }

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
/** No good answer yet. Also after a restart, so it is in the note and not in memory. */
export const isLeaving = (id: string): Move | undefined => { const m = wentTo(id); return m?.state === "starting" ? m : undefined; };
export const isArriving = (id: string): Move | undefined => { const m = cameFrom(id); return m?.state === "starting" ? m : undefined; };

export function carry(o: Order): Promise<LiveSession> {
  const was = going.get(o.id);
  if (was) return was;
  const run = start(o);
  going.set(o.id, run);
  run.catch(() => going.delete(o.id));
  return run;
}

async function check(o: Order): Promise<{ title: string; cwd: string; file: string; folder: string }> {
  if (o.to === o.profile) throw new HttpError(400, "This session is in that profile already.");
  dirOf(o.to);
  if (!maySend(o.profile, o.to)) throw new HttpError(403, `Sessions of ${nameOf(o.profile)} may not continue in ${nameOf(o.to)}: this is not turned on in Settings, Profiles.`);
  const first = heldBy(o.id, o.to);
  if (first) throw new HttpError(403, `This conversation came from ${nameOf(first)}, and sessions of ${nameOf(first)} may not continue in ${nameOf(o.to)}: this is not turned on in Settings, Profiles.`);
  if (o.text.startsWith("!")) throw new HttpError(400, "The first message goes to Claude, so it cannot be a command that starts with \"!\".");
  if (/^\/(clear|new|reset)\b/.test(o.text)) throw new HttpError(400, "The first message cannot be /clear: it would drop the conversation that you take along.");
  if (isLeaving(o.id) || isArriving(o.id)) throw new HttpError(409, "This session is on its way to another profile already.");
  const { session } = await locate(o.profile, o.id);
  if (session.control !== "full" && session.control !== "resume") throw new HttpError(409, "This session is open in another program. Take it over first, then it can continue in another profile.");
  const file = await findTranscript(o.profile, o.id);
  if (!file) throw new HttpError(409, "This session has saved nothing yet. Try again in a few seconds.");
  const cwd = folderOf(session.cwd), wrong = wrongFolder(o.to, cwd);
  if (wrong) throw new HttpError(409, wrong);
  if (!existsSync(dirOf(o.to))) throw new HttpError(409, `${nameOf(o.to)} is not logged in yet.`);
  if (sameProjects(o.profile, o.to)) throw new HttpError(409, `${nameOf(o.profile)} and ${nameOf(o.to)} share one folder of conversations, by a link. So nothing can move between them.`);
  const link = linkOf(o.to, cwd, file);
  if (link) throw new HttpError(409, `${nameOf(o.to)} saves the sessions of this project in another folder, by a link: ${link}. Separate the folders first.`);
  if (live.size >= MAX_LIVE) throw new HttpError(409, `${MAX_LIVE} sessions are already open here, in all profiles together. Close one first.`);
  if (o.kind === "whole") {
    const { size } = statSync(file), { bavail, bsize } = await statfs(dirOf(o.to)), free = bavail * bsize;
    if (free < size * 2) throw new HttpError(409, `The disk has too little free space: the conversation needs ${gb(size * 2)}, and ${gb(free)} is free.`);
  }
  return { title: session.title, cwd, file, folder: projectOf(o.to, cwd, file) };
}

async function start(o: Order): Promise<LiveSession> {
  const { title, cwd, file, folder } = await check(o), owned = live.get(o.id), before = dirname(file), beside = join(before, o.id), was = cameFrom(o.id);
  const whole = o.kind === "whole", id = randomUUID();
  // It was refused before, and you did not take back what you wrote then: this note takes the place of that one, so the text goes along.
  const failed = wentTo(o.id), old = failed?.state === "failed" ? wrote(failed) : { text: "", photos: [] }, same = old.text === o.text || old.text.endsWith(`\n\n${o.text}`);
  const all = (unread: { text: string; photos: Photo[] }[]) => ({ text: [old.text, ...unread.map((u) => u.text), same && !unread.length ? "" : o.text].filter(Boolean).join("\n\n"), photos: [...old.photos, ...unread.flatMap((u) => u.photos), ...o.photos] });
  let { text, photos } = all([]);
  const note: Move = {
    from: { profile: o.profile, id: o.id }, to: { profile: o.to, id }, kind: o.kind, state: "starting", at: Date.now(), text, photos: photos.length, why: "",
    folder, made: !existsSync(folder), temp: whole ? randomUUID() : "", reads: whole ? [...(existsSync(beside) ? [beside] : []), ...(was?.reads ?? [])] : [], file: whole ? (was?.file ?? "") : file, told: false,
  };
  // Before anything stops: without a note on the disk, a restart in the middle could not go back.
  try { noteMove(note, true); } catch (e) { throw new HttpError(507, `Hwee could not save its note about this, so nothing changed: ${(e as Error).message}`); }
  if (failed) kept.delete(failed.to.id);
  kept.set(id, photos);
  let next: LiveSession | undefined;
  try {
    const unread = owned ? await owned.handOver() : [];
    if (unread.length) {
      ({ text, photos } = all(unread));
      note.text = text; note.photos = photos.length;
      kept.set(id, photos); noteMove(note);
    }
    await owned?.quiet();
    note.at = Date.now();
    noteMove(note);
    const { items, lines } = await readTail(file);
    if (whole) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await copyFile(file, join(folder, `${note.temp}.jsonl`), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      // Claude Code does not take these along.
      for (const [from, to] of [[join(beside, "subagents"), join(folder, id, "subagents")], [join(dirOf(o.profile), "tasks", o.id), join(dirOf(o.to), "tasks", id)]]) if (existsSync(from)) await cp(from, to, { recursive: true });
    }
    const chosen = chosenAfter(o.id, lines), last = lines.findLast((l) => l?.type === "assistant" && !l.isSidechain && /^claude-/.test(l.message?.model ?? ""))?.message.model;
    const model = o.model ?? (owned && owned.model !== "default" ? owned.model : undefined) ?? chosen.model ?? last;
    next = new LiveSession({
      profile: o.to, cwd, title, mode: o.mode, id, first: true, model, effort: o.effort ?? chosen.effort, ...rights(note), ...(whole ? { copy: { of: note.temp } } : { named: true }),
      history: [...(whole ? items : []), { kind: "note", text: whole ? `From here on this session runs in ${nameOf(o.to)}. The first one stays as it is in ${nameOf(o.profile)}.` : `A new conversation about the work of a session in ${nameOf(o.profile)}. The first one stays as it is there.` }],
      ...(whole && owned ? { answeredAt: owned.answeredAt } : {}),
    });
    next.say(whole ? text : [o.brief, text].filter(Boolean).join("\n\n"), photos);
  } catch (e) {
    await undo(note, next, { ok: false, why: (e as Error).message, stop: null });
    throw e instanceof HttpError ? e : new HttpError(502, `The session did not start in ${nameOf(o.to)}: ${(e as Error).message}`);
  }
  const came = next;
  void came.first!.then((r) => (leaving ? undefined : r.ok ? finish(note) : undo(note, came, r))).catch((e) => console.error(`The move of session ${o.id.slice(0, 8)} did not end well: ${(e as Error).message}`));
  return came;
}

/** The other account answered. */
function finish(note: Move): void {
  try { live.get(note.from.id)?.close(); rmSync(join(note.folder, `${note.temp || "-"}.jsonl`), { force: true }); } catch (e) { console.error(`Something of a move is still in ${note.folder}: ${(e as Error).message}`); }
  kept.delete(note.to.id); going.delete(note.from.id);
  noteMove({ ...note, state: "done", text: "", photos: 0 });
}
async function undo(note: Move, next: LiveSession | undefined, r: Exclude<First, { ok: true }>): Promise<void> {
  try { await next?.end(); } catch (e) { console.error(`The new session of a move did not close well: ${(e as Error).message}`); }
  try { await clean(note); } catch (e) { console.error(`Something of a move is still in ${note.folder}: ${(e as Error).message}`); }
  going.delete(note.from.id);
  noteMove({ ...note, state: "failed", why: r.why, ...(r.stop && { stop: r.stop }), ...(r.cancelled && { cancelled: true }) });
}
/** Takes away what the new session has made. Only files with its own new ids. */
async function clean({ to, temp, folder, made }: Move): Promise<void> {
  if (!ID.test(to.id) || (temp && !ID.test(temp))) return;
  const dir = dirOf(to.profile), saved = await findTranscript(to.profile, to.id);
  for (const path of [temp && join(folder, `${temp}.jsonl`), saved, join(folder, `${to.id}.jsonl`), join(folder, to.id), ...["tasks", "file-history", "session-env"].map((d) => join(dir, d, to.id))]) if (path) rmSync(path, { recursive: true, force: true });
  // Only when they are empty.
  if (made) for (const path of [join(folder, "memory"), folder]) try { rmdirSync(path); } catch { /* it has something, or is not there */ }
}

/** What a session from another profile may read there. The right to one file or one folder, never to the whole project. */
export function rights(m: Pick<Move, "reads" | "file"> | undefined): { allow: string[] } {
  // Only a rule for reading: a folder that is added to the session can also be written to when edits need no question.
  const at = (path: string) => `/${ruled(path)}`;
  return { allow: [...(m?.reads ?? []).map((p) => `Read(${at(p)}/**)`), ...(m?.file ? [`Read(${at(m.file)})`] : [])] };
}

export function cancelMove(id: string): void {
  const m = isLeaving(id) ?? isArriving(id);
  if (!m || !live.get(m.to.id)?.cancelFirst()) throw new HttpError(409, m ? "This is starting or ending just now. Look again in a few seconds." : "Too late: this move has ended already.");
}
/** What you wrote for a move that did not work. */
function wrote(m: Move): { text: string; photos: Photo[] } {
  const photos = kept.get(m.to.id) ?? [];
  return { text: m.photos > photos.length ? `${m.text}\n(${m.photos} photos were not kept)`.trim() : m.text, photos };
}
/** You have seen that it did not work. Gives back what you wrote, and forgets it only when the page says that it has it: `got` is the id from the first answer. */
export function dropFailed(id: string, got?: unknown): { id?: string; text?: string; photos?: Photo[] } {
  const m = wentTo(id);
  if (got !== undefined) {
    if (m?.state === "failed" && m.to.id === got) { kept.delete(m.to.id); dropMove(m); }
    return {};
  }
  if (m?.state !== "failed") throw new HttpError(409, "There is nothing to put back.");
  return { id: m.to.id, ...wrote(m) };
}
export function carried(id: string): void {
  const m = cameFrom(id);
  if (m?.state === "done" && !m.told) noteMove({ ...m, told: true });
}

/** After a restart in the middle. `skip` hears at once which session must not open again: this service can stop before all are looked at. */
export async function settleMoves(skip: (id: string) => void): Promise<void> {
  for (const m of allMoves().filter((o) => o.state === "starting")) {
    try {
      // The process of the new session can still write for a moment.
      for (let i = 0; i < 10 && (await listRunning(m.to.profile, 0).catch(() => [])).some((s) => s.sessionId === m.to.id); i++) await new Promise((r) => setTimeout(r, 1_000));
      const path = await findTranscript(m.to.profile, m.to.id), { lines } = path ? await readTail(path) : { lines: [] };
      if (lines.some((l) => isGood(l) && Date.parse(l.timestamp) > m.at)) { skip(m.from.id); finish(m); continue; }
    } catch (e) { console.error(`The move of session ${m.from.id.slice(0, 8)} was not checked: ${(e as Error).message}`); }
    skip(m.to.id);
    await undo(m, undefined, { ok: false, why: "Hwee restarted before Claude had answered.", stop: null }).catch((e) => console.error((e as Error).message));
  }
}
