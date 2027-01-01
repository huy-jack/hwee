import { HttpError } from "./http.ts";
import { Keep } from "./keep.ts";
import { offText, SERVICES, ServiceError, TICKETS, type Service, type State, type TicketService, type Trouble } from "./connect.ts";
import * as jira from "./jira.ts";
import * as linear from "./linear.ts";
import { reader } from "./lines.ts";
import { setTicket, ticketOf } from "./marks.ts";
import { ageOf, connect, forgetPlaces, look, loggedOut, placeOf, sitesOf, type Site } from "./places.ts";
import { findProfile, type Profile } from "./profile.ts";
import { inFolder } from "./profiles.ts";
import { forgetPulls } from "./pulls.ts";
import { toItems } from "./transcript.ts";

/* The ticket that a session works on. What a ticket is does not depend on the service it comes from. */
export type { Service, State, TicketService } from "./connect.ts";
export type { Site } from "./places.ts";
export type Group = "todo" | "doing" | "done" | "dropped";
/** Each team has its own names for a status. The group is what they mean. */
export type Status = { name: string; group: Group };
export type Title = { id: string; title: string; status: Status };
/** A ticket that is yours and not finished, for the to-do list. */
export type Mine = Title & { url: string; priority: string; changed: number };
export type Comment = { id: string; who: string; at: number; text: string };
export type Ticket = Title & {
  /** What it can become, in the order of the service. The ids mean something only to that service. */ statuses: (Status & { id: string })[]; statusId: string;
  service: TicketService; /** What the service calls it, for a change. */ ref: string; url: string; /** Empty: none. */ priority: string; /** Who has it. Empty: nobody. */ person: string; text: string; changed: number;
  pulls: { title: string; url: string }[]; talk: Comment[]; /** There are older comments that are not here. */ older: boolean;
  /** It is from a customer: a comment is a note for your team. */ desk: boolean;
};
/** How it was found: you chose it, or its number is in the branch or in your first message, or the session names no other. */
export type Why = "you" | "branch" | "message" | "only";
export type TicketLook = {
  /** Claude is connected to the service of this ticket, or without a ticket to one of them. */ set: boolean;
  /** You disconnected the service of this ticket in Hwee. */ off: boolean;
  /** Nobody looked yet what Claude is connected to: ask again, that takes some seconds. */ wait: boolean;
  main: { id: string; url: string; why: Why; service: TicketService } | null;
  /** You said that this session has no ticket. */ none: boolean;
  /** How many others the session names. */ others: number;
  ticket: Ticket | null; /** When the service sent it. */ at: number;
  /** Why there is no ticket, or no newer one. Empty: all is well. */ problem: string; trouble: Trouble | "";
};
export type Named = { id: string; count: number; title: string; status: Status | null };

/* ---------- what a conversation says about tickets ---------- */
type Book = { next: number; /** How many lines have its address, the latest named goes last. */ named: Map<string, { space: string; count: number }>; /** The latest goes last. */ branches: Set<string>; now: string; first: string | null };
const BRANCH = Buffer.from('"gitBranch":"'), LINKS = [Buffer.from("linear.app/"), Buffer.from(".atlassian.net/")], USER = Buffer.from('"type":"user"'), QUOTE = 34;
const bookOf = reader((): Book => ({ next: 0, named: new Map(), branches: new Set(), now: "", first: null }), (book, line) => {
  const from = line.indexOf(BRANCH) + BRANCH.length;
  if (from >= BRANCH.length) {
    const branch = line.toString("utf8", from, line.indexOf(QUOTE, from));
    if (branch !== book.now) { book.now = branch; book.branches.delete(branch); book.branches.add(branch); }
  }
  if (book.first === null && line.includes(USER)) try { const said = toItems(JSON.parse(line.toString("utf8"))).find((i) => i.kind === "user"); if (said?.kind === "user" && said.text.trim()) book.first = said.text.slice(0, 4_000); } catch { /* no whole line */ }
  if (LINKS.some((l) => line.includes(l))) for (const [id, space] of new Map(linksIn(line.toString("utf8")).map((l) => [l.id, l.space]))) {
    const count = (book.named.get(id)?.count ?? 0) + 1;
    book.named.delete(id); book.named.set(id, { space, count });
  }
});
const NOTHING: Book = { next: 0, named: new Map(), branches: new Set(), now: "", first: null };
const ID = /(?<![a-z0-9])([a-z][a-z0-9]{0,9})-(\d{1,7})(?![a-z0-9])/gi, teamOf = (id: string) => id.split("-")[0];
/** Many words look like the number of a ticket: "utf-8", "node-24". So only the teams that are known count. */
const idIn = (text: string, teams: Set<string>) => [...text.matchAll(ID)].map((m) => `${m[1]}-${m[2]}`.toUpperCase()).find((id) => teams.has(teamOf(id)));

const APIS = { Linear: linear, Jira: jira }, serviceOf = (space: string): TicketService => (space.includes(".") ? "Jira" : "Linear");
/** The tickets whose address is in the text. */
export const linksIn = (text: string): { id: string; space: string }[] => TICKETS.flatMap((s) => [...text.matchAll(APIS[s].LINK)]).sort((a, b) => a.index - b.index).map((m) => ({ id: m[2].toUpperCase(), space: m[1].toLowerCase() }));
const addressOf = (id: string, space: string) => (space ? APIS[serviceOf(space)].addressOf(id, space) : "");

type Main = { id: string; space: string; why: Why };
/** The first that fits: your choice, the latest branch with a number, your first message, the only one that is named. */
export function findMain(book: Pick<Book, "named" | "branches" | "first">, sites: Pick<Site, "space" | "teams">[], choice: { id: string; space: string } | null): Main | null {
  const known = new Set([...sites.flatMap((s) => s.teams), ...[...book.named.keys()].map(teamOf)]), spaces = new Set([...book.named.values()].map((n) => n.space));
  // An address says where it is. A number alone does not: then the first place counts that has these letters.
  const as = (id: string, why: Why): Main => ({ id, space: book.named.get(id)?.space || sites.find((s) => s.teams.includes(teamOf(id)))?.space || (spaces.size === 1 ? [...spaces][0] : ""), why });
  if (choice) return choice.id ? { ...as(choice.id, "you"), ...(choice.space && { space: choice.space }) } : null;
  for (const branch of [...book.branches].reverse()) { const id = idIn(branch, known); if (id) return as(id, "branch"); }
  const said = book.first && idIn(book.first, known);
  return said ? as(said, "message") : book.named.size === 1 ? as([...book.named.keys()][0], "only") : null;
}
/** Something in the session can be a ticket. Only then Claude Code starts, to see what it is connected to. */
const mayName = (book: Book, choice: { id: string } | null) => Boolean(choice?.id || book.named.size || [...book.branches, book.first ?? ""].some((t) => t.search(ID) >= 0));

/* ---------- for the page ---------- */
const tickets = new Keep<Ticket>(), titles = new Keep<Title[]>(50);
type At = { p: Profile; server: string; site: Site };
/** Where a ticket is, or why it cannot be read. */
function reach(p: Profile, main: { space: string }): At | { problem: string; trouble: Trouble } {
  const s = serviceOf(main.space), { state, server, sites } = placeOf(p, s), site = sites.find((x) => x.space === main.space);
  if (state === "login") return { problem: `Claude is not connected to ${s} any more. Connect it again.`, trouble: "login" };
  if (state === "odd") return { problem: `The connection to ${s} has tools that this version of Hwee does not know.`, trouble: "down" };
  if (!server) return { problem: `Claude's connection to ${s} does not answer.`, trouble: "down" };
  if (site) return { p, server, site };
  const where = sites.map((x) => x.space).join(" and ");
  return { problem: main.space && where ? `This ticket is in ${main.space}. Claude is connected to ${where}.` : `Claude's connection to ${s} does not know this ticket.`, trouble: "down" };
}
const keyOf = (p: Profile, main: { space: string; id: string }) => `${p} ${main.space} ${main.id}`;
/** Sees that a login is over, also for the next one who asks. */
const noting = <T>(at: At, ask: Promise<T>): Promise<T> => ask.catch((e) => { if (e instanceof ServiceError && e.kind === "login") loggedOut(at.p, at.site.service); throw e; });
/** `peek` asks nobody: the page shows the number at once, and then asks again for the rest. */
export async function lookTicket(p: Profile, session: string, path: string | null, { fresh = false, peek = false } = {}): Promise<TicketLook> {
  const book = path ? await bookOf(path) : NOTHING, choice = ticketOf(session), may = mayName(book, choice), find = () => findMain(book, sitesOf(p), choice);
  let main = find();
  if (!peek && may) {
    const age = ageOf(p), again = fresh && main !== null && !["on", "off"].includes(placeOf(p, serviceOf(main.space)).state);
    if (age === "never" || again) { await look(p, again); main = find(); } else if (age === "old") void look(p); // nobody waits for a new team
  }
  const wait = may && ageOf(p) === "never", service = main && serviceOf(main.space), set = wait || (service ? [service] : TICKETS).some((s) => !["none", "off"].includes(placeOf(p, s).state));
  const out: TicketLook = { set, off: service !== null && placeOf(p, service).state === "off", wait, main: main && { id: main.id, url: addressOf(main.id, main.space), why: main.why, service: service! }, none: choice?.id === "", others: [...book.named.keys()].filter((id) => id !== main?.id).length, ticket: null, at: 0, problem: "", trouble: "" };
  if (!main || !set || wait) return out;
  const key = keyOf(p, main), at = reach(p, main);
  if (!("site" in at)) { const { value, at: when } = tickets.peek(key); return { ...out, ticket: value ?? null, at: when, ...at }; }
  const { value, at: when, error } = peek ? tickets.peek(key) : await tickets.get(key, () => noting(at, APIS[at.site.service].readTicket(at, main.id)), fresh);
  return { ...out, ticket: value ?? null, at: when, ...say(error, service!) };
}
const say = (error: unknown, service: Service): Pick<TicketLook, "problem" | "trouble"> => {
  if (!error) return { problem: "", trouble: "" };
  if (error instanceof ServiceError) return { problem: error.message, trouble: error.kind };
  console.error(error);
  return { problem: `${service} sent an answer that Hwee does not understand.`, trouble: "down" };
};

/* ---------- the tickets that are yours ---------- */
const mine = new Keep<Mine[]>(20);
export type Yours = { service: TicketService; tickets: Mine[]; at: number; problem: string };
/** From each ticket service that is connected in this profile. One that is not connected is not in the answer, and gets no request. When nobody looked at the connections yet, only `first` starts Claude Code to see them: that is your own press on a button. */
export async function readMine(p: Profile, { fresh = false, first = false } = {}): Promise<Yours[]> {
  const on = () => TICKETS.filter((s) => placeOf(p, s).state === "on" && placeOf(p, s).server);
  // Without your press, Claude Code starts only for a service that is connected: one that is not costs no program.
  if (ageOf(p) === "never") { if (!first) return []; await look(p); } else if (ageOf(p) === "old" && (first || on().length)) void look(p);
  return Promise.all(on().map(async (service): Promise<Yours> => {
    const { server, sites } = placeOf(p, service);
    const { value, at, error } = await mine.get(`${p} ${service}`, async () => (await Promise.all(sites.map((site) => noting({ p, server, site }, APIS[service].readMine({ p, server, site }))))).flat(), fresh);
    return { service, tickets: value ?? [], at, ...(error ? { problem: say(error, service).problem } : { problem: "" }) };
  }));
}

/* ---------- changes: other people see them ---------- */
const CODE: Record<Trouble, number> = { login: 403, gone: 404, rights: 422, says: 422, busy: 429, down: 502 }, MAX_COMMENT = 20_000;
type Edit = { /** Sends it. Not called when `there` is true before. */ make: (at: At, t: Ticket) => Promise<unknown>; /** The change is in the ticket. */ there: (now: Ticket, old: Ticket) => boolean; /** The ticket with the change, for a service that does not show it yet. */ then: (now: Ticket) => Ticket; /** You tried this before: so look first. */ again?: boolean };
/** Only the ticket that you looked at: the session can have another one by now, and the same number in another workspace is another ticket. */
function edit(p: Profile, session: string, path: string | null, id: unknown, plan: (t: Ticket) => Edit | null): Promise<TicketLook> {
  // One after the other: each answer holds the whole ticket, so an older one must not come last.
  const name = `${p} ${id}`, turn = (turns.get(name) ?? Promise.resolve()).then(() => editNow(p, session, path, id, plan)), over = turn.then(() => {}, () => {}).then(() => { if (turns.get(name) === over) turns.delete(name); });
  turns.set(name, over);
  return turn;
}
const turns = new Map<string, Promise<void>>();
async function editNow(p: Profile, session: string, path: string | null, id: unknown, plan: (t: Ticket) => Edit | null): Promise<TicketLook> {
  const now = await lookTicket(p, session, path), main = findMain(path ? await bookOf(path) : NOTHING, sitesOf(p), ticketOf(session));
  if (!now.main || !main || main.id !== id) throw new HttpError(409, "This session has another ticket now. Look at it first, then try again.");
  const at = reach(p, main), t = now.ticket;
  if (!t || !("site" in at)) throw new HttpError(now.trouble === "login" ? 403 : 409, now.problem || (now.off ? offText(now.main.service) : `Claude is not connected to ${now.main.service}.`));
  const what = plan(t);
  if (what) {
    try { tickets.put(keyOf(p, main), await make(at, main.id, t, what)); } catch (e) { throw e instanceof ServiceError ? new HttpError(CODE[e.kind], e.message) : e; }
    titles.drop(`${p} `); // they hold the status too
  }
  return lookTicket(p, session, path, { peek: true });
}
/**
 * Makes a change, and then reads the ticket: the answer to the change itself says little. A service can make it and its answer can still get lost, so a failure is checked too.
 * It never sends a change a second time by itself: other people see it.
 */
async function make(at: At, id: string, old: Ticket, { make, there, then, again }: Edit): Promise<Ticket> {
  const s = at.site.service, read = () => noting(at, APIS[s].readTicket(at, id));
  if (again) { const now = await read(); if (there(now, old)) return now; }
  let failed: unknown = null;
  try { await noting(at, make(at, old)); } catch (e) { if (e instanceof ServiceError && (e.kind === "login" || e.kind === "busy")) throw e; failed = e; }
  const now = await read().catch(() => null);
  if (now && there(now, old)) return now;
  if (!failed) return then(now ?? old);
  if (now || (failed instanceof ServiceError && failed.kind !== "down")) throw failed;
  throw new ServiceError("down", `${s} did not answer, so Hwee does not know if this is saved. Look in ${s}, or try again later.`);
}
export const setStatus = (p: Profile, session: string, path: string | null, id: unknown, status: unknown) => edit(p, session, path, id, (t) => {
  const to = t.statuses.find((s) => s.id === status);
  if (!to) throw new HttpError(409, "This ticket cannot get that status any more. Press Reload.");
  if (to.id === t.statusId) return null;
  // The name and not the id: in Jira the id is only the step to it.
  return { make: (at, t) => APIS[at.site.service].move(at, t, to.id), there: (now) => now.status.name === to.name, then: (now) => ({ ...now, status: { name: to.name, group: to.group } }) };
});
/** The services write a text in their own way: with other signs, with a tag for the address of a ticket, or all of it as HTML (Jira, when one comment has a table or a picture). So only the words count. */
const TICKET_LINK = TICKETS.map((s) => new RegExp(`(?:https?:\\/\\/)?${APIS[s].LINK.source}[^\\s)\\]<>"]*`, "gi"));
const words = (text: string): string => {
  const flat = text.replace(/<a\s[^<>]*?href="([^"]*)"[^<>]*>(.*?)<\/a>/gi, "[$2]($1)").replace(/\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, (_, label: string, url: string) => (label === url || linksIn(url).length ? url : `${label} ${url}`)).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/gi, " ").replace(/&(?:[a-z]+|#\d+|#x[\da-f]+);/gi, " ");
  return TICKET_LINK.reduce((t, link) => t.replace(link, "$2"), flat).replace(/[^\p{L}\p{N}]+/gu, "").toUpperCase() || text.trim();
};
/** Clocks are not the same everywhere. */
const CLOCKS = 5 * 60_000;
/**
 * `tried` is when this device sent the same text the first time, or 0. A service takes the same comment twice, and nobody can tell it that it is the same one.
 * So before a second try Hwee looks if the first one is there.
 */
export async function addComment(p: Profile, session: string, path: string | null, id: unknown, text: unknown, tried: unknown): Promise<TicketLook> {
  if (typeof text !== "string" || !text.trim()) throw new HttpError(400, "Write a comment first.");
  if (text.length > MAX_COMMENT) throw new HttpError(400, `This comment is too long. The most is ${MAX_COMMENT} letters.`);
  if (typeof tried !== "number" || !Number.isFinite(tried) || tried < 0) throw new HttpError(400, "This comment does not say if it was sent before. Load the page again.");
  const body = text.trim(), is = words(body);
  return edit(p, session, path, id, () => ({
    again: tried > 0, make: (at, t) => APIS[at.site.service].tell(at, t, body),
    there: (now, old) => now.talk.some((c) => words(c.text) === is && (tried ? c.at > tried - CLOCKS : !old.talk.some((o) => o.id === c.id))),
    then: (now) => ({ ...now, talk: [...now.talk, { id: `new ${now.talk.length}`, who: "you", at: Date.now(), text: body }] }),
  }));
}

const MAX_LIST = 20;
/** The tickets that the session names, the most named first. Without an answer of the service they have no title. */
export async function listTickets(p: Profile, path: string | null): Promise<{ list: Named[]; more: number; problem: string }> {
  const book = path ? await bookOf(path) : NOTHING, all = [...book.named].reverse().sort(([, a], [, b]) => b.count - a.count), some = all.slice(0, MAX_LIST), known = new Map<string, Title>(), problems: string[] = [];
  if (some.length && ageOf(p) === "never") await look(p);
  await Promise.all(sitesOf(p).map(async (site) => {
    const ids = some.filter(([, n]) => n.space === site.space).map(([id]) => id).sort(), at = reach(p, site);
    if (!ids.length) return;
    if (!("site" in at)) return void problems.push(at.problem);
    const { value, error } = await titles.get(`${p} ${site.space} ${ids.join()}`, () => noting(at, APIS[site.service].readTitles(at, ids)));
    for (const t of value ?? []) known.set(t.id, t);
    if (error) problems.push(say(error, site.service).problem);
  }));
  return { list: some.map(([id, { count }]) => ({ id, count, title: known.get(id)?.title ?? "", status: known.get(id)?.status ?? null })), more: all.length - some.length, problem: [...new Set(problems)].join(" ") };
}
/** `text` is a number or an address. Empty: this session has no ticket. Null: Hwee finds it by itself again. */
export async function chooseTicket(p: Profile, session: string, path: string | null, text: unknown): Promise<void> {
  if (text === null) return setTicket(session, null);
  if (text === "") return setTicket(session, { id: "", space: "" });
  if (typeof text !== "string" || text.length > 500) throw new HttpError(400, "Write the number of a ticket, for example ENG-123.");
  const link = linksIn(text)[0];
  if (link) return setTicket(session, link);
  const id = text.trim().toUpperCase(), book = path ? await bookOf(path) : NOTHING;
  if (!/^[A-Z][A-Z0-9_]{0,9}-\d{1,7}$/.test(id)) throw new HttpError(400, "Write the number of a ticket, for example ENG-123, or paste its link.");
  if (ageOf(p) === "never") await look(p);
  const sites = sitesOf(p);
  if (![...sites.flatMap((s) => s.teams), ...[...book.named.keys()].map(teamOf)].includes(teamOf(id))) throw new HttpError(400, sites.length ? `Nothing in ${[...new Set(sites.map((s) => s.service))].join(" and ")} starts with ${teamOf(id)}, or Claude's connection cannot see it.` : "Paste the link of the ticket. Hwee is not connected to Linear or Jira in this profile, so it does not know your teams.");
  // Where it is stays with it: else it becomes a ticket of the other service when you disconnect this one.
  setTicket(session, { id, space: book.named.get(id)?.space || sites.find((s) => s.teams.includes(teamOf(id)))?.space || "" });
}

/* ---------- the connections ---------- */
/** What the settings show. */
export type Link = { service: Service; state: State; /** Its workspace or its sites. */ where: string[]; /** The command to connect it, or to log in again. */ how: string };
/** From the guides of Linear and Atlassian. For all your folders: else it counts only in the one where you ran it. */
const ATLASSIAN = "claude mcp add --scope user --transport http atlassian https://mcp.atlassian.com/v2/mcp", ADD: Record<Service, string> = { Linear: "claude mcp add --scope user --transport http linear https://mcp.linear.app/mcp", Jira: ATLASSIAN, Bitbucket: ATLASSIAN };
/** Null: nobody looked yet. */
export const linksOf = (p: Profile): Link[] | null => (ageOf(p) === "never" ? null : SERVICES.map((service) => { const { state, sites } = placeOf(p, service); return { service, state, where: sites.map((s) => s.space), how: inFolder({ dir: findProfile(p)?.dir ?? null }, state === "none" ? ADD[service] : "claude") }; }));
export async function lookAgain(p: Profile): Promise<Link[]> { await look(p, true); return linksOf(p)!; }
/** "Disconnect" and "Connect" in the settings. What Hwee read there goes too. */
export async function connectTickets(p: Profile, service: unknown, on: unknown): Promise<Link[] | null> {
  const s = SERVICES.find((x) => x === service);
  if (!s || typeof on !== "boolean") throw new HttpError(400, "Choose Linear, Jira or Bitbucket, and on or off.");
  const sites = await connect(p, s, on);
  if (s === "Bitbucket") { if (!on) forgetPulls(p); } else for (const { space } of sites) { tickets.drop(`${p} ${space} `); titles.drop(`${p} ${space} `); }
  return linksOf(p);
}
/** A new profile with this name must not get what the old one could see. */
export function forgetTickets(p: Profile): void { forgetPlaces(p); forgetPulls(p); tickets.drop(`${p} `); titles.drop(`${p} `); mine.drop(`${p} `); }
