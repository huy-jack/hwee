import { HttpError } from "./http.ts";
import { Keep } from "./keep.ts";
import { addressOf, connection, dropKey, LinearError, linksIn, readTicket, readTitles, saveKey, type Trouble } from "./linear.ts";
import { reader } from "./lines.ts";
import { setTicket, ticketOf } from "./marks.ts";
import type { Profile } from "./profile.ts";
import { toItems } from "./transcript.ts";

/* The ticket that a session works on. What a ticket is does not depend on the service it comes from. */
export type Group = "todo" | "doing" | "done" | "dropped";
/** Each team has its own names for a status. The group is what they mean. */
export type Status = { name: string; group: Group };
export type Title = { id: string; title: string; status: Status };
export type Ticket = Title & {
  service: "Linear"; url: string; /** Empty: none. */ priority: string; /** Who has it. Empty: nobody. */ person: string; text: string; changed: number;
  pulls: { title: string; url: string }[]; talk: { who: string; at: number; text: string }[]; /** There are older comments that are not here. */ older: boolean;
};
/** How it was found: you chose it, or its number is in the branch or in your first message, or the session names no other. */
export type Why = "you" | "branch" | "message" | "only";
export type TicketLook = {
  /** This profile has a key. */ set: boolean;
  main: { id: string; url: string; why: Why } | null;
  /** You said that this session has no ticket. */ none: boolean;
  /** How many others the session names. */ others: number;
  ticket: Ticket | null; /** When the service sent it. */ at: number;
  /** Why there is no ticket, or no newer one. Empty: all is well. */ problem: string; trouble: Trouble | "";
};
export type Named = { id: string; count: number; title: string; status: Status | null };

/* ---------- what a conversation says about tickets ---------- */
type Book = { next: number; /** How many lines have its address, the latest named goes last. */ named: Map<string, { space: string; count: number }>; /** The latest goes last. */ branches: Set<string>; now: string; first: string | null };
const BRANCH = Buffer.from('"gitBranch":"'), LINK = Buffer.from("linear.app/"), USER = Buffer.from('"type":"user"'), QUOTE = 34;
const bookOf = reader((): Book => ({ next: 0, named: new Map(), branches: new Set(), now: "", first: null }), (book, line) => {
  const from = line.indexOf(BRANCH) + BRANCH.length;
  if (from >= BRANCH.length) {
    const branch = line.toString("utf8", from, line.indexOf(QUOTE, from));
    if (branch !== book.now) { book.now = branch; book.branches.delete(branch); book.branches.add(branch); }
  }
  if (book.first === null && line.includes(USER)) try { const said = toItems(JSON.parse(line.toString("utf8"))).find((i) => i.kind === "user"); if (said?.kind === "user" && said.text.trim()) book.first = said.text.slice(0, 4_000); } catch { /* no whole line */ }
  if (line.includes(LINK)) for (const [id, space] of new Map(linksIn(line.toString("utf8")).map((l) => [l.id, l.space]))) {
    const count = (book.named.get(id)?.count ?? 0) + 1;
    book.named.delete(id); book.named.set(id, { space, count });
  }
});
const NOTHING: Book = { next: 0, named: new Map(), branches: new Set(), now: "", first: null };
const ID = /(?<![a-z0-9])([a-z][a-z0-9]{0,9})-(\d{1,7})(?![a-z0-9])/gi, teamOf = (id: string) => id.split("-")[0];
/** Many words look like the number of a ticket: "utf-8", "node-24". So only the teams that are known count. */
const idIn = (text: string, teams: Set<string>) => [...text.matchAll(ID)].map((m) => `${m[1]}-${m[2]}`.toUpperCase()).find((id) => teams.has(teamOf(id)));

type Main = { id: string; space: string; why: Why };
/** The first that fits: your choice, the latest branch with a number, your first message, the only one that is named. */
export function findMain(book: Pick<Book, "named" | "branches" | "first">, teams: string[], space: string, choice: { id: string; space: string } | null): Main | null {
  const known = new Set([...teams, ...[...book.named.keys()].map(teamOf)]), spaces = new Set([...book.named.values()].map((n) => n.space));
  const as = (id: string, why: Why): Main => ({ id, space: book.named.get(id)?.space || space || (spaces.size === 1 ? [...spaces][0] : ""), why });
  if (choice) return choice.id ? { ...as(choice.id, "you"), ...(choice.space && { space: choice.space }) } : null;
  for (const branch of [...book.branches].reverse()) { const id = idIn(branch, known); if (id) return as(id, "branch"); }
  const said = book.first && idIn(book.first, known);
  return said ? as(said, "message") : book.named.size === 1 ? as([...book.named.keys()][0], "only") : null;
}

/* ---------- for the page ---------- */
const tickets = new Keep<Ticket>(), titles = new Keep<Title[]>(50);
/** `peek` asks nobody: the page shows the number at once, and then asks again for the rest. */
export async function lookTicket(p: Profile, session: string, path: string | null, { fresh = false, peek = false } = {}): Promise<TicketLook> {
  const book = path ? await bookOf(path) : NOTHING, account = connection(p), choice = ticketOf(session), main = findMain(book, account?.teams ?? [], account?.space ?? "", choice);
  const look: TicketLook = { set: account !== null, main: main && { id: main.id, url: addressOf(main.id, main.space), why: main.why }, none: choice?.id === "", others: [...book.named.keys()].filter((id) => id !== main?.id).length, ticket: null, at: 0, problem: "", trouble: "" };
  if (!main || !account) return look;
  if (main.space && main.space !== account.space) return { ...look, problem: `This ticket is in the workspace ${main.space}. The key of this profile is for ${account.name}.` };
  const name = `${p} ${main.id}`, { value, at, error } = peek ? tickets.peek(name) : await tickets.get(name, () => readTicket(p, main.id), fresh);
  return { ...look, ticket: value ?? null, at, ...say(error) };
}
const say = (error: unknown): Pick<TicketLook, "problem" | "trouble"> => {
  if (!error) return { problem: "", trouble: "" };
  if (error instanceof LinearError) return { problem: error.message, trouble: error.kind };
  console.error(error);
  return { problem: "Linear sent an answer that Hwee does not understand.", trouble: "down" };
};
const MAX_LIST = 20;
/** The tickets that the session names, the most named first. Without an answer of the service they have no title. */
export async function listTickets(p: Profile, path: string | null): Promise<{ list: Named[]; more: number; problem: string }> {
  const book = path ? await bookOf(path) : NOTHING, account = connection(p), all = [...book.named].reverse().sort(([, a], [, b]) => b.count - a.count), some = all.slice(0, MAX_LIST);
  const ours = account ? some.filter(([, n]) => n.space === account.space).map(([id]) => id).sort() : [];
  const { value, error } = ours.length ? await titles.get(`${p} ${ours.join()}`, () => readTitles(p, ours)) : {}, known = new Map((value ?? []).map((t) => [t.id, t]));
  return { list: some.map(([id, { count }]) => ({ id, count, title: known.get(id)?.title ?? "", status: known.get(id)?.status ?? null })), more: all.length - some.length, problem: say(error).problem };
}
/** `text` is a number or an address. Empty: this session has no ticket. Null: Hwee finds it by itself again. */
export async function chooseTicket(p: Profile, session: string, path: string | null, text: unknown): Promise<void> {
  if (text === null) return setTicket(session, null);
  if (text === "") return setTicket(session, { id: "", space: "" });
  if (typeof text !== "string" || text.length > 500) throw new HttpError(400, "Write the number of a ticket, for example ENG-123.");
  const link = linksIn(text)[0];
  if (link) return setTicket(session, link);
  const id = text.trim().toUpperCase(), account = connection(p), book = path ? await bookOf(path) : NOTHING;
  if (!/^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/.test(id)) throw new HttpError(400, "Write the number of a ticket, for example ENG-123, or paste its link.");
  if (![...(account?.teams ?? []), ...[...book.named.keys()].map(teamOf)].includes(teamOf(id))) throw new HttpError(400, account ? `The key of this profile knows no team ${teamOf(id)} in Linear.` : "Paste the link of the ticket. Without a Linear key, Hwee does not know your teams.");
  setTicket(session, { id, space: book.named.get(id)?.space ?? "" });
}

/* ---------- the key ---------- */
/** What the settings show. The key itself never goes to the page. */
export type KeyState = { set: boolean; name: string; who: string };
export const keyState = (p: Profile): KeyState => { const a = connection(p); return { set: a !== null, name: a?.name ?? "", who: a?.who ?? "" }; };
const forget = (p: Profile) => { tickets.drop(`${p} `); titles.drop(`${p} `); };
export async function setKey(p: Profile, key: unknown): Promise<KeyState> {
  if (typeof key !== "string") throw new HttpError(400, "Paste the key first.");
  if (!key.trim()) { removeKey(p); return keyState(p); }
  try { await saveKey(p, key.trim()); } catch (e) { throw e instanceof LinearError ? new HttpError(e.kind === "key" ? 400 : 502, e.kind === "key" ? e.message.replace(" any more", "") : e.message) : e; }
  forget(p);
  return keyState(p);
}
export function removeKey(p: Profile): void { dropKey(p); forget(p); }
