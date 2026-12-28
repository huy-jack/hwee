import { statSync } from "node:fs";
import { join } from "node:path";
import type { Profile } from "./profile.ts";
import { DIR, readState, writeState } from "./state.ts";
import type { Stop } from "./stop.ts";

/*
 * The notes of the sessions that went on in another profile. The session service writes them (src/move.ts), and both
 * services read them again when the file changed. A move that is "starting" locks both of its sessions, also after a restart.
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
};
const FILE = `moves-${process.env.DASHBOARD_PORT ?? 5197}.json`, MAX = 200;
let read: { at: string; list: Move[] } = { at: "", list: [] };
export function allMoves(): Move[] {
  const is = statSync(join(DIR, FILE), { throwIfNoEntry: false }), at = is ? `${is.ino} ${is.mtimeMs} ${is.size}` : "";
  if (at !== read.at) { const { list } = readState<{ list: Move[] }>(FILE, { list: [] }); read = { at, list: Array.isArray(list) ? list : [] }; }
  return read.list;
}
const watching = new Set<(m: Move) => void>();
export function onMove(fn: (m: Move) => void): () => void { watching.add(fn); return () => { watching.delete(fn); }; }
/** Only the session service writes. A new note takes the place of the one before it for the same new session, and of a failed one of the same first session. */
export function noteMove(m: Move): void {
  const list = allMoves().filter((o) => o.to.id !== m.to.id && !(o.state === "failed" && o.from.id === m.from.id));
  writeState(FILE, { list: [...list, m].slice(-MAX) });
  for (const fn of watching) fn(m);
}
export function dropMove(m: Move): void {
  writeState(FILE, { list: allMoves().filter((o) => o.to.id !== m.to.id) });
  for (const fn of watching) fn(m);
}
/** The last time that this session went on somewhere else. */
export const wentTo = (id: string): Move | undefined => allMoves().findLast((m) => m.from.id === id);
/** Where this session comes from. */
export const cameFrom = (id: string): Move | undefined => allMoves().findLast((m) => m.to.id === id && m.state !== "failed");

/** What the page needs. */
export type ShownMove = Pick<Move, "from" | "to" | "kind" | "state" | "at" | "why" | "stop" | "cancelled" | "photos" | "text">;
const show = ({ from, to, kind, state, at, why, stop, cancelled, photos, text }: Move): ShownMove => ({ from, to, kind, state, at, why, photos, text: state === "failed" ? text : "", ...(stop && { stop }), ...(cancelled && { cancelled }) });
export type Moves = { went?: ShownMove; came?: ShownMove };
export function moveOf(id: string): Moves {
  const went = wentTo(id), came = cameFrom(id);
  return { ...(went && { went: show(went) }), ...(came && { came: show(came) }) };
}
