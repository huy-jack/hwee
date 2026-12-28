import { join } from "node:path";
import { prLinks } from "./list.ts";
import type { Profile } from "./profile.ts";
import { addressOf } from "./prlinks.ts";
import { describe } from "./sessions.ts";
import { lookTicket } from "./tickets.ts";
import { findTranscript, readTail, readTodos } from "./transcript.ts";
import { readChanges, trace } from "./work.ts";

/** In letters: about 3,000 tokens. */
export const MAX_BRIEF = 12_000;
const YOURS = 5, ITS = 3, FILES = 40;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()} […]` : text);
const part = (title: string, lines: string[]) => (lines.length ? [`## ${title}`, ...lines, ""] : []);

/**
 * What a new session must know to go on with the work of another one. Hwee writes it itself: the account that would do it can be the one that is out.
 * Each part on its own: a service that does not answer leaves only its line out.
 */
export async function makeBrief(profile: Profile, id: string, path: string): Promise<string> {
  const { title, cwd } = await describe(path), quiet = <T>(p: Promise<T>, none: T) => p.catch(() => none);
  const [{ items }, todos, seen, prs, ticket] = await Promise.all([readTail(path, 300), readTodos(profile, id), quiet(trace(path), { edited: [], visited: [], prs: [], commits: [] }), quiet(prLinks(profile, id, path), []), quiet(lookTicket(profile, id, path, { peek: true }), null)]);
  const folders = await quiet(readChanges([...seen.edited, cwd].filter(Boolean), seen.commits), []), changed = folders.flatMap((f) => { const all = [...new Map([...f.branchFiles, ...f.openFiles, ...f.mine].filter((c) => !c.hidden).map((c) => [c.path, c])).values()]; return all.map((c) => `- ${f.path === cwd ? c.path : join(f.path, c.path)} (${c.kind})`); });
  const main = ticket?.main, open = todos.filter((t) => t.status !== "completed");
  const talk = items.flatMap((i, n) => ((i.kind === "user" || i.kind === "text") && i.text.trim() ? [{ n, who: i.kind, text: i.text.trim() }] : [])), of = (who: string, count: number) => talk.filter((t) => t.who === who).slice(-count);
  const last = [...of("user", YOURS), ...of("text", ITS)].sort((a, b) => a.n - b.n);
  const write = (max: number, files: number) => [
    "You take over work that another Claude Code session began. That session cannot go on, and you have no memory of it: what follows is all that came along.", "",
    ...part("The work", [`- Title: ${cut(title, 200)}`, `- Folder: ${cwd}`, ...folders.filter((f) => f.branch).slice(0, 4).map((f) => `- Branch of ${f.path}: ${f.branch}`), ...(main ? [`- Ticket: ${main.id} ${main.url}`] : []), ...prs.slice(0, 6).map((p) => `- Pull request: ${addressOf(p)}`)]),
    ...part("Files that are changed now, or that it committed", [...changed.slice(0, files), ...(changed.length > files ? [`- and ${changed.length - files} more`] : [])]),
    ...part("Tasks that are not done", open.slice(0, 30).map((t) => `- ${cut(t.title, 200)}${t.status === "in_progress" ? " (was in progress)" : ""}`)),
    ...part("The end of the conversation", last.flatMap((t) => [t.who === "user" ? "**The user wrote:**" : "**The other session answered:**", cut(t.text, max), ""])),
    ...part("The whole conversation", [`It is in this file, one JSON object on each line: ${path}`, "You may read this one file. It can be very large: search in it for what you need, and read only those lines. Look at the files of the project first, because they are newer than this text."]),
  ].join("\n").trim();
  for (let max = 2_000, files = FILES; ; max = Math.floor(max * 0.8), files = Math.floor(files * 0.8)) { const text = write(max, files); if (text.length <= MAX_BRIEF || max < 100) return text.slice(0, MAX_BRIEF); }
}
export async function briefOf(profile: Profile, id: string): Promise<string | null> { const path = await findTranscript(profile, id); return path ? makeBrief(profile, id, path) : null; }
