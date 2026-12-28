import { existsSync } from "node:fs";
import type { Label } from "./label.ts";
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
  /** The session from before a /clear: where its work goes on, and since when. */
  cleared: Record<string, Cleared>;
  /** What you put on a session to know it without its title. */
  labels: Record<string, Label>;
};
export type Cleared = { to: string; at: number };
/** `space` is the workspace in the address of the ticket. Empty: not known. */
export type TicketChoice = { id: string; space: string };
const FILE = "marks.json", MAX = 200, MAX_CLEARED = 1_000, MAX_VIEWED = 2_000, MAX_LABELS = 1_000;
let marks = readState<Marks>(FILE, { pins: {}, tell: [], viewed: {}, warned: {}, tickets: {}, cleared: {}, labels: {} });
const save = (part: Partial<Marks>) => { marks = { ...marks, ...part }; writeState(FILE, marks); };
const put = (list: string[], id: string, on: boolean) => [...list.filter((x) => x !== id), ...(on ? [id] : [])].slice(-MAX);

export const pins = (profile: Profile): string[] => marks.pins[profile] ?? [];
export const setPin = (profile: Profile, id: string, on: boolean) => save({ pins: { ...marks.pins, [profile]: put(pins(profile), id, on) } });
export const tells = (): string[] => marks.tell;
export const setTell = (id: string, on: boolean) => save({ tell: put(marks.tell, id, on) });
/** Without the older entry of the same name, so the latest is always the last. */
const last = <T>(all: Record<string, T>, id: string, value: T, max: number): Record<string, T> => Object.fromEntries([...Object.entries(all).filter(([x]) => x !== id), [id, value] as const].slice(-max));
/** What the list needs to know about each /clear. */
export function clearedIn(sessions: { id: string }[]): Record<string, Cleared> {
  const here = new Set(sessions.map((s) => s.id));
  return Object.fromEntries(Object.entries(marks.cleared).filter(([from, { to }]) => here.has(from) || here.has(to)));
}
/** After /clear the same work goes on under a new id. */
export function moveMarks(from: string, to: string): void {
  save({ cleared: last(marks.cleared, from, { to, at: Date.now() }, MAX_CLEARED) });
  const swap = (list: string[]) => [...new Set(list.map((x) => (x === from ? to : x)))];
  if ([...Object.values(marks.pins).flat(), ...marks.tell].includes(from)) save({ pins: Object.fromEntries(Object.entries(marks.pins).map(([p, list]) => [p, swap(list)])), tell: swap(marks.tell) });
  if (Object.hasOwn(marks.tickets, from)) save({ tickets: { ...marks.tickets, [to]: marks.tickets[from] } });
  if (Object.hasOwn(marks.labels, from)) setLabel(to, marks.labels[from]);
}

/** The work goes on in another profile, so your marks go there too. */
export function takeAlong(from: { profile: Profile; id: string }, to: { profile: Profile; id: string }): void {
  if (pins(from.profile).includes(from.id)) { setPin(from.profile, from.id, false); setPin(to.profile, to.id, true); }
  if (marks.tell.includes(from.id)) save({ tell: marks.tell.map((x) => (x === from.id ? to.id : x)) });
  if (Object.hasOwn(marks.tickets, from.id)) setTicket(to.id, marks.tickets[from.id]);
  if (Object.hasOwn(marks.labels, from.id)) setLabel(to.id, marks.labels[from.id]);
}

export const labelOf = (id: string): Label | null => (Object.hasOwn(marks.labels, id) ? marks.labels[id] : null);
/** The labels of these sessions. */
export const labelsIn = (sessions: { id: string }[]): Record<string, Label> => Object.fromEntries(sessions.flatMap(({ id }) => { const label = labelOf(id); return label ? [[id, label]] : []; }));
export function setLabel(id: string, label: Label | null): void {
  save({ labels: label ? last(marks.labels, id, label, MAX_LABELS) : Object.fromEntries(Object.entries(marks.labels).filter(([x]) => x !== id)) });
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
