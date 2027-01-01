import { randomUUID } from "node:crypto";
import { keyOf, levelOf, rowsOf, type Own, type PrFact, type Row, type SessionFact, type TicketFact } from "./agenda-rules.ts";
import type { Listed } from "./asking.ts";
import { Keep } from "./keep.ts";
import { needsYou } from "./needs.ts";
import { nameOf, type PrLink } from "./prlinks.ts";
import { profileIds, type Profile } from "./profile.ts";
import { readState, writeState } from "./state.ts";
import { lookTicket, readMine, type TicketService, type Yours as Theirs } from "./tickets.ts";
import { findTranscript } from "./transcript.ts";
import { ghError, peekPr, readPr, readYours, type Pr, type Yours } from "./work.ts";

/*
 * The to-do list of each profile: what you typed, plus what GitHub, Linear and Jira say is yours. The rules are in agenda-rules.ts.
 * Only the page service loads this file. The list of sessions asks for it every few seconds, so nothing here waits for another service: it shows what is kept, and asks in the background.
 */

/** Where rows come from, besides your own. `at` 0: it did not answer yet. `problem`: why there is no newer answer. */
export type Source = { name: "GitHub" | TicketService; at: number; problem: string };
/** `on` false: you turned the list off in this profile. Then nothing is read for it, and your own rows are kept. */
export type Agenda = { on: boolean; rows: Row[]; sources: Source[]; /** The row you removed last can come back. */ undo: boolean };

type Gone = { item: Own; link: string; first: boolean };
type Of = { items: Own[]; /** The rows you put first, the latest last. */ first: string[]; /** The session that Start made for a row. */ links: Record<string, string>; /** Who owns the repositories its sessions work in, on GitHub. */ owners: string[]; off: boolean; gone: Gone | null;
  /** The row where you put a session yourself, by the id of the session. "": under no row. */ hand: Record<string, string> };
const FILE = "agenda.json", MAX = 100, MAX_TEXT = 2_000, MAX_FIRST = 50, MAX_LINKS = 300, MAX_HAND = 500, MAX_OWNERS = 50, MAX_READ = 10, MINUTE = 60_000;
const NONE: Of = { items: [], first: [], links: {}, owners: [], off: false, gone: null, hand: {} };
let all = readState<{ of: Record<Profile, Partial<Of>> }>(FILE, { of: {} });
const of = (p: Profile): Of => ({ ...NONE, ...(Object.hasOwn(all.of, p) ? all.of[p] : {}) });
const save = (p: Profile, part: Partial<Of>) => { all = { of: { ...all.of, [p]: { ...of(p), ...part } } }; writeState(FILE, all); };
const without = <T>(record: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
/** Without the older entry of the same name, so the latest is always the last. */
const last = <T>(record: Record<string, T>, key: string, value: T, max: number): Record<string, T> => Object.fromEntries([...Object.entries(without(record, key)), [key, value] as const].slice(-max));

/** A key comes from the page, so it is checked before it is kept. */
export const isKey = (v: unknown): v is string => typeof v === "string" && v.length <= 300 && /^(own|pr|issue|ticket):[\w.:/#-]+$/.test(v);
export const isSessionId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);
export const isOn = (p: Profile): boolean => !of(p).off;
/** On or off for one profile, on every device. */
export const showAgenda = (p: Profile, on: boolean) => save(p, { off: !on });

/** The key of the row. "": the list is full. The same text twice is one row. With `session`, that session goes under the row. */
export function addOwn(p: Profile, text: string, session = ""): string | null {
  const { items } = of(p), said = text.trim().slice(0, MAX_TEXT), had = items.find((i) => i.text === said);
  if (!said) return null;
  if (!had && items.length >= MAX) return "";
  const item = had ?? { id: randomUUID(), text: said, at: Date.now() };
  if (!had) save(p, { items: [...items, item] });
  if (session) attach(p, session, keyOf.own(item.id));
  return keyOf.own(item.id);
}
/** Nothing else removes a row of yours. It is kept once more, for Undo. */
export function removeOwn(p: Profile, id: string): void {
  const { items, first, links } = of(p), item = items.find((i) => i.id === id), key = keyOf.own(id);
  if (!item) return;
  save(p, { items: items.filter((i) => i !== item), first: first.filter((k) => k !== key), links: without(links, key), gone: { item, link: Object.hasOwn(links, key) ? links[key] : "", first: first.includes(key) } });
}
/** The row you removed last is back, with its session and its place. */
export function undoOwn(p: Profile): void {
  const { items, first, links, gone } = of(p);
  if (!gone || items.some((i) => i.id === gone.item.id)) return;
  const key = keyOf.own(gone.item.id);
  save(p, { items: [...items, gone.item].sort((a, b) => a.at - b.at).slice(-MAX), first: gone.first ? [...first, key].slice(-MAX_FIRST) : first, links: gone.link ? last(links, key, gone.link, MAX_LINKS) : links, gone: null });
}
export const setFirst = (p: Profile, key: string, on: boolean) => save(p, { first: [...of(p).first.filter((k) => k !== key), ...(on ? [key] : [])].slice(-MAX_FIRST) });
/** Start made this session for the row. A session that Start made before for it stays under the row. */
export function linkRow(p: Profile, key: string, session: string): void {
  const { links, hand } = of(p), was = Object.hasOwn(links, key) ? links[key] : "";
  save(p, { links: last(links, key, session, MAX_LINKS), hand: was && was !== session && !Object.hasOwn(hand, was) ? last(hand, was, key, MAX_HAND) : without(hand, session) });
}
/** You put the session under this row yourself. "": under no row. It leaves the row that Start made it for. */
export function attach(p: Profile, session: string, key: string): void {
  const { links, hand } = of(p);
  save(p, { hand: last(hand, session, key, MAX_HAND), links: Object.fromEntries(Object.entries(links).filter(([k, id]) => id !== session || k === key)) });
}

/** After /clear the same work goes on under a new id. */
export function moveAgenda(from: string, to: string): void {
  for (const [p, { links = {}, hand = {} }] of Object.entries(all.of)) {
    if (Object.values(links).includes(from)) save(p, { links: Object.fromEntries(Object.entries(links).map(([k, id]) => [k, id === from ? to : id])) });
    if (Object.hasOwn(hand, from)) save(p, { hand: last(without(hand, from), to, hand[from], MAX_HAND) });
  }
}
/** The work goes on in another profile. The row stays where you made it, and leads to the session there. */
export function carryAgenda(from: { id: string }, to: { id: string }): void { moveAgenda(from.id, to.id); }
/** A new profile with this name must not get the list of the old one. */
export function forgetAgenda(p: Profile): void { all = { of: without(all.of, p) }; writeState(FILE, all); theirs.delete(p); had.delete(p); }

/* ---------- GitHub ---------- */
/** One login for all profiles: the program of GitHub has one. So it is read once, and each profile shows its part. */
const yours = new Keep<Yours>(2), KEY = "yours";
let asked = 0, problem = "";
const tried = new Map<string, number>();
const noted = ({ error }: { error?: unknown }) => { problem = error ? ghError(error) : ""; };
/** Without a login, or without the program, the list is yours alone, and says nothing about it. */
const isQuiet = (text: string) => /not installed|gh auth login|not logged in/i.test(text);
/** You pressed Reload. */
export async function lookAgenda(p: Profile): Promise<void> { if (isOn(p)) { asked = Date.now(); await Promise.all([yours.get(KEY, readYours, true).then(noted), readTickets(p, true)]); } }

/* ---------- Linear and Jira ---------- */
/** Their answer comes through a Claude Code that Hwee starts for the profile. It ends 5 minutes after its last answer, so with a look every 30 minutes it runs 5 of them. A ticket changes a few times a day, and Look again reads at once. */
const TICKETS_EVERY = 30 * MINUTE, MAX_MAINS = 60;
const theirs = new Map<Profile, { asked: number; all: Theirs[] }>();
/** The tickets that each profile had, so that one that leaves your list can stay while a session of it is open. Only in memory. */
const had = new Map<Profile, Map<string, TicketFact>>();
function withGone(p: Profile, now: TicketFact[]): TicketFact[] {
  const before = had.get(p) ?? new Map<string, TicketFact>(), ids = new Set(now.map((t) => t.id));
  for (const t of now) { before.delete(t.id); before.set(t.id, t); }
  while (before.size > 200) before.delete(before.keys().next().value!);
  had.set(p, before);
  return [...now, ...[...before.values()].filter((t) => !ids.has(t.id)).map((t) => ({ ...t, status: "", group: "done" as const }))];
}
/** `first`: your press. Only that lets Claude Code start to see what it is connected to, when nobody looked before. */
async function readTickets(p: Profile, first = false): Promise<void> {
  theirs.set(p, { asked: Date.now(), all: theirs.get(p)?.all ?? [] });
  try { theirs.set(p, { asked: Date.now(), all: await readMine(p, { fresh: first, first }) }); } catch (e) { console.error(`Tickets for the to-do list: ${(e as Error).message}`); }
}
const ticketFact = (t: Theirs["tickets"][number]): TicketFact => ({ id: t.id, title: t.title, url: t.url, status: t.status.name, group: t.status.group, level: levelOf(t.priority), priority: t.priority, mine: true, person: "", changed: t.changed });
/** The ticket that a session works on, as its own page finds it. It is read from the conversation in the background, at most once a minute, and asks no service. */
const mains = new Map<string, { id: string; asked: number }>();
function mainOf(s: Listed, now: number): string {
  const had = mains.get(s.id);
  if (!had || now - had.asked > MINUTE) {
    mains.set(s.id, { id: had?.id ?? "", asked: now }); if (mains.size > 500) mains.delete(mains.keys().next().value!);
    void findTranscript(s.profile, s.id).then((path) => lookTicket(s.profile, s.id, path, { peek: true })).then((t) => { mains.set(s.id, { id: t.main?.id ?? "", asked: Date.now() }); }, () => {});
  }
  return had?.id ?? "";
}

const checksOf = (pr: Pr): PrFact["checks"] => (pr.checks.some((c) => c.state === "bad") ? "bad" : pr.checks.some((c) => c.state === "wait") ? "wait" : pr.checks.some((c) => c.state === "good") ? "good" : "none");
const factOf = (pr: Pr, login: string): PrFact => ({ link: { on: pr.on, repo: pr.repo, number: pr.number }, title: pr.title, url: pr.url, author: pr.author, mine: pr.author === login, asked: false, state: pr.state, review: pr.review, conflict: pr.conflict === "yes", checks: checksOf(pr), at: pr.ended || pr.made });
/** A pull request that ended is not among the open ones of GitHub. It is read alone, in the background, and not more often than once a minute. */
function ended(link: PrLink, login: string, now: number): PrFact[] {
  const name = nameOf(link), pr = peekPr(link);
  if (now - (tried.get(name) ?? 0) > MINUTE) { tried.set(name, now); if (tried.size > 500) tried.delete(tried.keys().next().value!); void readPr(link).catch(() => {}); }
  return pr && !pr.error ? [factOf(pr, login)] : [];
}

/** The list of one profile, from what is kept now. `sessions` are the ones in its list of sessions. */
export function agendaOf(p: Profile, sessions: Listed[], now = Date.now()): Agenda {
  const mine = of(p);
  if (mine.off) return { on: false, rows: [], sources: [], undo: false };
  const kept = yours.peek(KEY), { login = "", prs = [], issues = [] } = kept.value ?? {};
  if (now - Math.max(kept.at, asked) > MINUTE) { asked = now; void yours.get(KEY, readYours).then(noted); }
  const read = theirs.get(p), answered = (read?.all ?? []).filter((y) => y.at), tickets = answered.length ? withGone(p, answered.flatMap((y) => y.tickets.map(ticketFact))) : [];
  if (now - (read?.asked ?? 0) > TICKETS_EVERY) void readTickets(p);
  // Only the sessions with the latest change, and only when there is a ticket to find.
  const recent = new Set(tickets.length ? [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_MAINS).map((s) => s.id) : []);
  // A session can name a pull request by its number alone. It is the one of yours with that number, when there is only one.
  const byNumber = (n: number) => { const same = prs.filter((f) => f.link.number === n); return same.length === 1 ? [same[0].link] : []; };
  const facts: SessionFact[] = sessions.map((s) => ({ id: s.id, profile: s.profile, title: s.title, cwd: s.cwd, status: s.status, asks: needsYou(s), question: s.question ?? "", pulls: [...(s.pulls ?? []), ...s.prs.flatMap(byNumber)], ticket: recent.has(s.id) ? mainOf(s, now) : "", at: s.updatedAt }));
  // Each profile shows the repositories of the owners that its sessions work for. An owner that no profile knows yet shows in all of them.
  const owner = (repo: string) => repo.split("/")[0].toLowerCase(), seen = [...new Set(facts.flatMap((s) => s.pulls.filter((l) => l.on === "github").map((l) => owner(l.repo))))].filter((o) => !mine.owners.includes(o));
  if (seen.length) save(p, { owners: [...mine.owners, ...seen].slice(-MAX_OWNERS) });
  const here = new Set([...mine.owners, ...seen]), there = new Set(profileIds().filter((x) => x !== p).flatMap((x) => of(x).owners)), isHere = (repo: string) => here.has(owner(repo)) || !there.has(owner(repo));
  // The pull requests of the open sessions that Start made or that you put under a row: one that is merged says that the row is at its end. The open ones first, so that the limit passes over the ones that are closed.
  const open = new Set(prs.map((f) => nameOf(f.link))), linked = new Set([...Object.values(mine.links), ...Object.keys(mine.hand).filter((id) => mine.hand[id])]);
  const names = [...new Set(facts.filter((s) => linked.has(s.id) && s.status !== "stopped").sort((a, b) => b.at - a.at).flatMap((s) => s.pulls).filter((l) => l.on === "github" && !open.has(nameOf(l))).map((l) => JSON.stringify(l)))];
  const more = names.slice(0, MAX_READ).flatMap((n) => ended(JSON.parse(n) as PrLink, login, now));
  const rows = rowsOf({ own: mine.items, prs: [...prs.filter((f) => isHere(f.link.repo)), ...more], issues: issues.filter((i) => isHere(i.repo)), tickets, sessions: facts, first: mine.first, links: mine.links, hand: mine.hand, now });
  const sources: Source[] = [...(kept.at || (problem && !isQuiet(problem)) ? [{ name: "GitHub" as const, at: kept.at, problem }] : []), ...(read?.all ?? []).filter((y) => y.at || y.problem).map((y) => ({ name: y.service, at: y.at, problem: y.problem }))];
  return { on: true, rows, sources, undo: mine.gone !== null };
}
