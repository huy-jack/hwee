import { existsSync } from "node:fs";
import type { Profile } from "./profile.ts";
import { readState, writeState } from "./state.ts";

/** Your own marks on sessions and files. Kept here and not in the browser, so the Mac and the phone show the same. */
type Marks = {
  pins: Record<Profile, string[]>;
  /** Sessions that tell every device when Claude finishes. */
  tell: string[];
  /** For each checkout, the files you ticked and how each one looked then. */
  viewed: Record<string, [path: string, stamp: string][]>;
  /** The end of the 5-hour window you were warned about. */
  warned: Partial<Record<Profile, number>>;
  /** The ticket that you chose for a session. An empty id: you said that it has none. */
  tickets: Record<string, TicketChoice>;
};
/** `space` is the workspace in the address of the ticket. Empty: not known. */
export type TicketChoice = { id: string; space: string };
const FILE = "marks.json", MAX = 200, MAX_VIEWED = 2_000;
let marks = readState<Marks>(FILE, { pins: {}, tell: [], viewed: {}, warned: {}, tickets: {} });
const save = (part: Partial<Marks>) => { marks = { ...marks, ...part }; writeState(FILE, marks); };
const put = (list: string[], id: string, on: boolean) => [...list.filter((x) => x !== id), ...(on ? [id] : [])].slice(-MAX);

export const pins = (profile: Profile): string[] => marks.pins[profile] ?? [];
export const setPin = (profile: Profile, id: string, on: boolean) => save({ pins: { ...marks.pins, [profile]: put(pins(profile), id, on) } });
export const tells = (): string[] => marks.tell;
export const setTell = (id: string, on: boolean) => save({ tell: put(marks.tell, id, on) });
/** After /clear the same work goes on under a new id. */
export function moveMarks(from: string, to: string): void {
  const swap = (list: string[]) => [...new Set(list.map((x) => (x === from ? to : x)))];
  if ([...Object.values(marks.pins).flat(), ...marks.tell].includes(from)) save({ pins: Object.fromEntries(Object.entries(marks.pins).map(([p, list]) => [p, swap(list)])), tell: swap(marks.tell) });
  if (Object.hasOwn(marks.tickets, from)) save({ tickets: { ...marks.tickets, [to]: marks.tickets[from] } });
}

export const viewedIn = (folder: string): Map<string, string> => new Map(Object.hasOwn(marks.viewed, folder) ? marks.viewed[folder] : []);
export function setViewed(folder: string, path: string, stamp: string | null): void {
  const files = viewedIn(folder);
  files.delete(path);
  if (stamp) files.set(path, stamp);
  // A checkout that is gone needs no marks.
  const others = Object.entries(marks.viewed).filter(([f]) => f !== folder && existsSync(f));
  save({ viewed: Object.fromEntries([...others, ...(files.size ? [[folder, [...files].slice(-MAX_VIEWED)] as const] : [])]) });
}

export const warnedUntil = (profile: Profile): number => marks.warned[profile] ?? 0;
export const setWarned = (profile: Profile, until: number) => save({ warned: { ...marks.warned, [profile]: until } });

export const ticketOf = (id: string): TicketChoice | null => (Object.hasOwn(marks.tickets, id) ? marks.tickets[id] : null);
export function setTicket(id: string, choice: TicketChoice | null): void {
  const others = Object.entries(marks.tickets).filter(([x]) => x !== id);
  save({ tickets: Object.fromEntries([...others, ...(choice ? [[id, choice] as const] : [])].slice(-MAX)) });
}
