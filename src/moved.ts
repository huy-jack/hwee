import { statSync } from "node:fs";
import { join } from "./path.ts";
import { maySend, type Profile } from "./profile.ts";
import { DIR, readState, writeState } from "./state.ts";
import type { Stop } from "./stop.ts";

/*
 * The notes of the sessions that went on in another profile. The session service writes them (src/move.ts), and both
 * services read them again when the file changed. A move that is "starting" locks both of its sessions, also after a restart.
 * When the disk takes no note, the session service goes on with the one in its memory and tries again: else both sessions would stay locked.
 */
export type Place = { profile: Profile; id: string };
export type Move = {
  from: Place; to: Place;
  /** The whole conversation, or a new one that starts with a short text about the work. */ kind: "whole" | "brief";
  state: "starting" | "done" | "failed";
  /** What the new conversation has from before this time is a copy. */ at: number;
  /** What you wrote, until Claude has answered it. */ text: string;
  /** How many photos went with it. They are only in memory. */ photos: number;
  /** Why it did not work. */ why: string; stop?: Stop; cancelled?: true;
  /** The project folder in the new profile. */ folder: string; /** It was not there before. */ made: boolean;
  /** The id of the copy that the new session starts from. It goes away at the end. */ temp: string;
  /** Folders of the first profile that the new session may read: large results of tools are there. */ reads: string[];
  /** The one conversation that it may read, after a short text. */ file: string;
  /** The page service has taken your marks along. */ told: boolean;
  /** This is not a move: `to` is a copy or an edit of a session that came from there. So it keeps the same rights and limits. */ copy?: true;
};
const FILE = `moves-${process.env.DASHBOARD_PORT ?? 5197}.json`, MAX = 200;
let read: { at: string; list: Move[] } = { at: "", list: [] }, unsaved: Move[] | null = null;
/** One broken note must not stop the others. */
const isWhole = (m: Move | null): m is Move => typeof m?.from?.id === "string" && typeof m.to?.id === "string";
export function allMoves(): Move[] {
  if (unsaved) return unsaved;
  const is = statSync(join(DIR, FILE), { throwIfNoEntry: false }), at = is ? `${is.ino} ${is.mtimeMs} ${is.size}` : "";
  if (at !== read.at) { const { list } = readState<{ list: Move[] }>(FILE, { list: [] }); read = { at, list: Array.isArray(list) ? list.filter(isWhole) : [] }; }
  return read.list;
}
const watching = new Set<(m: Move) => void>();
export function onMove(fn: (m: Move) => void): () => void { watching.add(fn); return () => { watching.delete(fn); }; }
/** Only the session service writes. A new note takes the place of the one before it for the same new session, and of a failed one of the same first session. */
export function noteMove(m: Move, /** Fails when the disk takes no note. */ must = false): void {
  save([...allMoves().filter((o) => o.to.id !== m.to.id && !(o.state === "failed" && o.from.id === m.from.id && !m.copy)), { ...m }].slice(-MAX), must);
  for (const fn of watching) fn(m);
}
export function dropMove(m: Move): void {
  save(allMoves().filter((o) => o.to.id !== m.to.id));
  for (const fn of watching) fn(m);
}
function save(list: Move[], must = false): void {
  try { writeState(FILE, { list }); unsaved = null; } catch (e) {
    if (must) throw e;
    if (!unsaved) console.error(`The notes of the moves are not on the disk yet: ${(e as Error).message}`);
    unsaved = list;
    setTimeout(() => { if (unsaved === list) save(list); }, 1_000).unref();
  }
}
/** The last time that this session went on somewhere else. */
export const wentTo = (id: string): Move | undefined => allMoves().findLast((m) => m.from.id === id && !m.copy);
/** Where this session comes from. */
export const cameFrom = (id: string): Move | undefined => allMoves().findLast((m) => m.to.id === id && m.state !== "failed");
/** A copy, or a new conversation from an earlier message, has the words of the same profiles. */
export function noteCopy(of: string, to: Place, whole: boolean): void {
  const m = cameFrom(of);
  if (m) noteMove({ ...m, to, kind: whole ? m.kind : "brief", state: "done", at: Date.now(), told: true, copy: true });
}
/** An earlier profile of this conversation that may not send there. Two steps that are allowed must not make one that is not. */
export function heldBy(id: string, to: Profile): Profile | undefined {
  const seen = new Set<string>();
  for (let m = cameFrom(id); m && !seen.has(m.to.id); m = cameFrom(m.from.id)) {
    if (m.from.profile !== to && !maySend(m.from.profile, to)) return m.from.profile;
    seen.add(m.to.id);
  }
}

/** What the page needs. */
export type ShownMove = Pick<Move, "from" | "to" | "kind" | "state" | "at" | "why" | "stop" | "cancelled" | "photos" | "text">;
const show = ({ from, to, kind, state, at, why, stop, cancelled, photos, text }: Move): ShownMove => ({ from, to, kind, state, at, why, photos, text: state === "failed" ? text : "", ...(stop && { stop }), ...(cancelled && { cancelled }) });
export type Moves = { went?: ShownMove; came?: ShownMove };
export function moveOf(id: string): Moves {
  const went = wentTo(id), came = cameFrom(id);
  return { ...(went && { went: show(went) }), ...(came && { came: show(came) }) };
}
