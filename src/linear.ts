import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Profile } from "./profile.ts";
import { DIR, writeState } from "./state.ts";
import type { Group, Ticket, Title } from "./tickets.ts";

/* Everything that only Linear knows. The rest of Hwee sees a ticket, so another service can come beside this one. */
const API = process.env.DASHBOARD_LINEAR_API ?? "https://api.linear.app/graphql", FILE = "linear.json", DAY = 86_400_000;

/** "key": Linear refuses the key. "busy": too many requests. "gone": there is no such ticket for this key. "down": no answer, or one that says nothing. */
export type Trouble = "key" | "busy" | "gone" | "down";
export class LinearError extends Error {
  kind: Trouble;
  constructor(kind: Trouble, message: string) { super(message); this.kind = kind; }
}

/* ---------- the key of each profile ---------- */
/** `space` is the workspace as in its addresses. `teams` are the letters before the number of a ticket. */
type Account = { key: string; space: string; name: string; who: string; teams: string[]; at: number };
/** A broken file must not stop Hwee. The error of the reader can hold a part of the file, so it is not shown. */
function readAccounts(): Record<Profile, Account> {
  const path = join(DIR, FILE);
  try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}; } catch { console.error(`${FILE} is not readable.`); return {}; }
}
/** In its own file and never in the settings: those go to the page. */
let accounts = readAccounts();
const save = (next: Record<Profile, Account>) => { accounts = next; writeState(FILE, next); };
const find = (p: Profile): Account | null => (Object.hasOwn(accounts, p) ? accounts[p] : null);
/** All that others may know about it. */
export type Connection = Omit<Account, "key" | "at">;
export const connection = (p: Profile): Connection | null => { const a = find(p); return a && { space: a.space, name: a.name, who: a.who, teams: a.teams }; };

const WHO = "query { viewer { displayName } organization { name urlKey } teams(first: 250) { nodes { key } } }";
async function check(key: string): Promise<Account> {
  const d = await ask(key, WHO);
  return { key, space: String(d.organization.urlKey).toLowerCase(), name: String(d.organization.name), who: String(d.viewer.displayName), teams: d.teams.nodes.map((t: any) => String(t.key).toUpperCase()), at: Date.now() };
}
/** Asks Linear first, so a key that does not work is never saved. */
export async function saveKey(p: Profile, key: string): Promise<void> {
  if (!/^[\w-]{20,200}$/.test(key)) throw new LinearError("key", "This does not look like a Linear key. Copy it again.");
  const account = await check(key);
  save({ ...accounts, [p]: account });
}
export function dropKey(p: Profile): void { if (find(p)) save(Object.fromEntries(Object.entries(accounts).filter(([x]) => x !== p))); }
/** A new team gets known within a day. Nobody waits for it, and when it fails the old list stays. */
function lookAgain(p: Profile, a: Account): void {
  if (Date.now() - a.at < DAY) return;
  a.at = Date.now();
  void check(a.key).then((next) => { if (find(p)?.key === a.key) save({ ...accounts, [p]: next }); }, () => {});
}

/* ---------- questions ---------- */
/** Linear said to wait: until then it gets no more requests with this key. */
const waits = new Map<string, number>();
const inMinutes = (until: number) => { const n = Math.max(1, Math.ceil((until - Date.now()) / 60_000)); return `${n} minute${n === 1 ? "" : "s"}`; };
const busy = (until: number) => new LinearError("busy", `Linear got too many requests. It answers again in ${inMinutes(until)}.`);
/** Never puts the key into an error: errors go to the page and to the log. */
async function ask(key: string, query: string, variables: object = {}): Promise<any> {
  const until = waits.get(key) ?? 0;
  if (until > Date.now()) throw busy(until);
  let res: Response, body: any;
  try {
    res = await fetch(API, { method: "POST", headers: { authorization: key, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), redirect: "error", signal: AbortSignal.timeout(10_000) });
    body = await res.json().catch(() => null);
  } catch { throw new LinearError("down", "Linear did not answer."); }
  const error = body?.errors?.[0], text = String(error?.message ?? ""), code = `${error?.extensions?.code} ${error?.extensions?.type}`.toLowerCase();
  if (res.status === 429 || code.includes("ratelimit")) {
    const after = Number(res.headers.get("retry-after")) * 1000, reset = Number(res.headers.get("x-ratelimit-requests-reset")) - Date.now(), wait = after > 0 ? after : reset > 0 ? reset : 60_000;
    waits.set(key, Date.now() + Math.min(wait, 3_600_000));
    throw busy(waits.get(key)!);
  }
  waits.delete(key);
  if (res.status === 401 || code.includes("authentication")) throw new LinearError("key", "Linear does not accept this key any more.");
  if (res.status === 403 || code.includes("forbidden")) throw new LinearError("key", "This key may not read that in Linear.");
  if (/not found/i.test(text)) throw new LinearError("gone", "Linear has no such ticket, or this key cannot see it.");
  if (error || !body?.data) throw new LinearError("down", "Linear answered with an error.");
  return body.data;
}
const own = (p: Profile): Account => { const a = find(p); if (!a) throw new LinearError("key", "This profile has no Linear key."); lookAgain(p, a); return a; };

/* ---------- tickets ---------- */
const GROUPS: Record<string, Group> = { started: "doing", completed: "done", canceled: "dropped", duplicate: "dropped" };
const status = (state: any): Ticket["status"] => ({ name: String(state?.name ?? ""), group: GROUPS[state?.type] ?? "todo" });
const time = (t: unknown) => Date.parse(String(t)) || 0;
const web = (url: unknown) => (typeof url === "string" && url.startsWith("https://") ? url : "");
export function toTicket(raw: any): Ticket {
  const talk = (raw.comments?.nodes ?? []).map((c: any) => ({ who: String(c.user?.displayName ?? c.externalUser?.displayName ?? c.botActor?.userDisplayName ?? c.botActor?.name ?? "someone"), at: time(c.createdAt), text: String(c.body ?? "") }));
  return {
    service: "Linear", id: String(raw.identifier), url: web(raw.url), title: String(raw.title), status: status(raw.state), priority: raw.priority ? String(raw.priorityLabel) : "", person: String(raw.assignee?.displayName ?? ""), text: String(raw.description ?? ""), changed: time(raw.updatedAt),
    pulls: (raw.attachments?.nodes ?? []).filter((a: any) => /^https:\/\/[^/]+\/.+\/(pull|merge_requests)\/\d+/.test(a.url)).map((a: any) => ({ title: String(a.title), url: a.url })),
    talk: talk.sort((a: Ticket["talk"][number], b: Ticket["talk"][number]) => a.at - b.at), older: Boolean(raw.comments?.pageInfo?.hasNextPage),
  };
}
const ONE = `query($id: String!) { issue(id: $id) { identifier url title description priority priorityLabel updatedAt state { name type } assignee { displayName }
  attachments(first: 30) { nodes { title url } } comments(first: 50) { nodes { body createdAt user { displayName } externalUser { displayName } botActor { name userDisplayName } } pageInfo { hasNextPage } } } }`;
export const readTicket = async (p: Profile, id: string): Promise<Ticket> => toTicket((await ask(own(p).key, ONE, { id })).issue);

const SOME = "query($filter: IssueFilter) { issues(first: 50, filter: $filter) { nodes { identifier title state { name type } } } }";
/** The names of a few tickets, with one request. One that Linear does not know is not in the answer. */
export async function readTitles(p: Profile, ids: string[]): Promise<Title[]> {
  const teams = Map.groupBy(ids, (id) => id.split("-")[0]);
  const { issues } = await ask(own(p).key, SOME, { filter: { or: [...teams].map(([key, of]) => ({ team: { key: { eq: key } }, number: { in: of.map((id) => Number(id.split("-")[1])) } })) } });
  return issues.nodes.map((n: any) => ({ id: String(n.identifier), title: String(n.title), status: status(n.state) }));
}

/* ---------- its addresses ---------- */
const ADDRESS = /linear\.app\/([\w-]+)\/issue\/([a-z][a-z0-9]{0,9}-\d{1,7})(?!\w)/gi;
/** The tickets whose address is in the text. */
export const linksIn = (text: string): { id: string; space: string }[] => [...text.matchAll(ADDRESS)].map((m) => ({ id: m[2].toUpperCase(), space: m[1].toLowerCase() }));
export const addressOf = (id: string, space: string) => (space ? `https://linear.app/${space}/issue/${id}` : "");
