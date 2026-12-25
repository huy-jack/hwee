import { stat } from "node:fs/promises";
import type { PrLink } from "./prlinks.ts";
import type { Session } from "./sessions.ts";
import { FILLER, findTranscript, parseLines, readFrom, toItems } from "./transcript.ts";

/** Only the page service loads this file. The sessions do not, so an update of it does not restart them. */
export type Listed = Session & { /** Claude's last message ends with a question, and you wrote nothing after it. */ asks?: true; /** Its pull requests, from the whole conversation. `prs` has only numbers of GitHub that are not here. */ pulls?: PrLink[] };

/** Does the answer end with a question to you? Its last part counts, because more can follow the question there: "Shall I go on? It takes an hour." A question higher up is not found. */
export function endsAsking(text: string): boolean {
  const last = text.replace(/```[\s\S]*?(```|$)/g, "").trim().split(/\n\s*\n/).at(-1)!;
  return /\?["')\]*_”’]*(\s|$)/.test(last) || /^[\s#>*-]*needs input:/im.test(text);
}

const TAIL = 200_000, known = new Map<string, { mtime: number; asks: boolean }>();
/** Reads the end of a conversation, and again only after it changed. */
export async function isAsking(path: string): Promise<boolean> {
  const { size, mtimeMs: mtime } = await stat(path), hit = known.get(path);
  if (hit?.mtime === mtime) return hit.asks;
  const last = parseLines((await readFrom(path, Math.max(0, size - TAIL))).text).flatMap(toItems).findLast((i) => i.kind === "user" || (i.kind === "text" && i.text !== FILLER));
  const asks = last?.kind === "text" && endsAsking(last.text);
  known.set(path, { mtime, asks });
  return asks;
}
/** Only for sessions that wait: one that works asks nothing, and the question of a stopped one is old. */
export async function withAsking(sessions: Session[]): Promise<Listed[]> {
  return Promise.all(sessions.map(async (s) => {
    if (s.status !== "idle") return s;
    const asks = await findTranscript(s.profile, s.id).then((path) => path !== null && isAsking(path)).catch(() => false);
    return asks ? { ...s, asks: true as const } : s;
  }));
}
