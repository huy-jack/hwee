import { stat } from "node:fs/promises";
import type { PrLink } from "./prlinks.ts";
import type { Session } from "./sessions.ts";
import { FILLER, findTranscript, parseLines, readFrom, toItems } from "./transcript.ts";

/** Only the page service loads this file. The sessions do not, so an update of it does not restart them. */
export type Listed = Session & { /** Claude's last message ends with a question, and you wrote nothing after it. */ asks?: true; /** That question. */ question?: string; /** Its pull requests, from the whole conversation. `prs` has only numbers of GitHub that are not here. */ pulls?: PrLink[] };

const ENDS = /\?["')\]*_”’]*$/, MARK = /^[\s#>*-]*needs input:[*\s]*/im;
/**
 * The question to you at the end of an answer, in one line. Empty: it ends without one.
 * Its last part counts, because more can follow the question there: "Shall I go on? It takes an hour." A question higher up is not found.
 * "needs input:" is what Claude Code itself tells Claude to write. The question is behind it, or under it.
 */
export function askedIn(text: string): string {
  const plain = text.replace(/```[\s\S]*?(```|$)/g, "").trim(), marked = MARK.test(plain) ? plain.split(MARK).at(-1)!.trim() : null, last = plain.split(/\n\s*\n/).at(-1)!;
  const parts = last.split(/(?<=[.!?]["')\]*_”’]*)(\s+)/), at = parts.findIndex((p) => ENDS.test(p));
  if (marked === null && at < 0) return "";
  const said = marked ?? parts.slice(at).join(""); // with its line ends: a list can follow
  return said.split("\n").map((l) => l.replace(/^[\s#>*-]+/, "").replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim()).filter(Boolean).join(" ").slice(0, 240) || "Needs your input";
}

const TAIL = 200_000, known = new Map<string, { mtime: number; size: number; question: string }>();
/** The question that waits for you in a conversation, or "". Reads its end, and again only after it changed. */
export async function openQuestion(path: string): Promise<string> {
  const { size, mtimeMs: mtime } = await stat(path), hit = known.get(path);
  if (hit?.mtime === mtime && hit.size === size) return hit.question;
  const last = parseLines((await readFrom(path, Math.max(0, size - TAIL))).text).flatMap(toItems).findLast((i) => i.kind === "user" || (i.kind === "text" && i.text !== FILLER));
  const question = last?.kind === "text" ? askedIn(last.text) : "";
  known.set(path, { mtime, size, question });
  return question;
}
/** Only for sessions that wait: one that works asks nothing, a limit stops the next answer anyway, and the question of a stopped one is old. */
export async function withAsking(sessions: Session[]): Promise<Listed[]> {
  return Promise.all(sessions.map(async (s) => {
    if (s.status !== "idle" || s.stop) return s;
    const question = await findTranscript(s.profile, s.id).then((path) => (path === null ? "" : openQuestion(path))).catch(() => "");
    return question ? { ...s, asks: true as const, question } : s;
  }));
}
