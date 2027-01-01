import { readdirSync, statSync } from "node:fs";
import { join } from "./path.ts";
import { HttpError } from "./http.ts";
import { BUILD, type Build } from "./part.ts";
import { CHANGES } from "./release.ts";
import { DIR, readState, writeState } from "./state.ts";

/*
 * What is new in Hwee: the card on the start page after an update. Only the page service loads this file.
 * An item comes with the version that has its feature. It has a name and no number of a version: that number is chosen at the release, after the item is written.
 * What you saw is kept here and not in the browser, so the card does not come back on your phone.
 */
/** `target`: where "Show me" goes. A page that does not know it shows no button. */
export type NewsItem = { id: string; title: string; text: string; target: string };
export type News = { version: string; items: NewsItem[]; /** The changes of every version, on GitHub. */ more: string };
/** The newest last, each with a name that no other item had before. Only the last three can show: an older one is in the list of all changes. */
export const ITEMS: NewsItem[] = [
  { id: "to-do", title: "A to-do list on your start page", text: "What you type, your pull requests and issues on GitHub, and your tickets in Linear and Jira. Hwee sorts them by who has to act.", target: "todo" },
  { id: "keep-awake", title: "Keep your computer awake", text: "One switch in the settings. Claude goes on working, and your phone can open Hwee while you are away.", target: "awake" },
  { id: "tasks", title: "Your tasks, with their sessions", text: "The start page shows each task with the sessions that work on it. Put a session under a task from its menu. The switch at the top goes back to the list of sessions.", target: "todo" },
  { id: "tasks-tab", title: "Your tasks moved to the Tasks tab", text: "The Sessions tab shows only your sessions now, also on a wide screen. Each task says its state in the same words for Linear, Jira, GitHub and Bitbucket, and you can give any task your own priority.", target: "todo" },
];
const FILE = "news.json", MAX = 3;

/**
 * What an install saw when it has no file yet. One with a file that is older than this version came here by an update, so it saw nothing.
 * A new one saw all of it: the one who just installed Hwee does not need to hear what changed.
 */
export const firstSeen = (items: NewsItem[], built: number, oldest: number): string[] => (oldest < built ? [] : items.map((i) => i.id));
/** The newest first. */
export const unseen = (items: NewsItem[], seen: string[]): NewsItem[] => items.slice(-MAX).filter((i) => !seen.includes(i.id)).reverse();

/** When the oldest file in the state folder was written. */
function oldest(): number { try { return Math.min(Date.now(), ...readdirSync(DIR).filter((n) => n !== FILE).map((n) => statSync(join(DIR, n)).mtimeMs)); } catch { return Date.now(); } }
/** Reads what this install saw. The first time it decides that, and keeps it. The project folder has no versions, so nothing is new there and nothing is kept. */
export function loadSeen(build: Pick<Build, "date"> | null, items = ITEMS): string[] {
  if (!build) return items.map((i) => i.id);
  const had = readState<{ seen: unknown }>(FILE, { seen: null });
  if (Array.isArray(had.seen)) return had.seen.filter((id): id is string => typeof id === "string");
  const first = firstSeen(items, Date.parse(build.date) || 0, oldest());
  writeState(FILE, { seen: first });
  return first;
}
let seen = loadSeen(BUILD);
export const newsOf = (build: Pick<Build, "version"> | null, saw: string[], items = ITEMS): News | null => { const some = build ? unseen(items, saw) : []; return some.length ? { version: build!.version, items: some, more: CHANGES } : null; };
/** Null: nothing is new for this install. */
export const newsNow = (): News | null => newsOf(BUILD, seen);
/** What you saw, with the items of a button that you pressed. The names of items that left the list are dropped. */
export function marked(saw: string[], ids: unknown, items = ITEMS): string[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || !ids.every((id) => typeof id === "string" && items.some((i) => i.id === id))) throw new HttpError(400, "These are not items of what is new.");
  return items.map((i) => i.id).filter((id) => saw.includes(id) || ids.includes(id));
}
export function sawNews(ids: unknown): void { seen = marked(seen, ids); if (BUILD) writeState(FILE, { seen }); }
