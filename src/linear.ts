import { ask, ServiceError } from "./connect.ts";
import type { Profile } from "./profile.ts";
import type { Comment, Group, Mine, Site, Ticket, Title } from "./tickets.ts";

/* Everything that only Linear knows. The rest of Hwee sees a ticket. */
type At = { p: Profile; server: string; site: Site };

/* ---------- its texts ---------- */
const CODE = /(```[^]*?(?:```|$)|~~~[^]*?(?:~~~|$)|`[^`\n]*`)/, NAMES = "issue|user|project|document|initiative|customer|team|cycle|milestone|label|release|linear-[\\w-]+";
const TAG = new RegExp(`<(${NAMES})\\b([^<>]*?)(?:/>|>([^]*?)</\\1>)`, "g");
const plainText = (t: string) => t.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** Linear writes a ticket, a person or an image as a tag of its own. Here they are normal Markdown. What stands in code stays as it is. */
export function plain(text: string): string {
  return text.split(CODE).map((part, i) => (i % 2 ? part : part.replace(TAG, (_, name: string, rest: string, inner = "") => {
    const has = (key: string) => plainText(new RegExp(`\\b${key}="([^"]*)"`).exec(rest)?.[1] ?? ""), label = has("label") || inner.trim(), href = has("href") || has("src");
    if (name === "linear-image") return inner.includes("![") ? inner : `![${has("alt") || "image"}](${href || inner.trim()})`;
    if (name === "linear-date") return has("date") || inner;
    if (name === "user") return `@${label || "someone"}`;
    return /^https:\/\//.test(href) ? `[${(label || href).replace(/[[\]]/g, "")}](${href})` : label;
  }))).join("");
}

/* ---------- questions ---------- */
const retrieve = async (at: At, ids: string[], select: object): Promise<any[]> => (await ask(at.p, "Linear", at.server, "RetrieveEntities", { entities: ids.map((id) => ({ type: "Issue", id })), selectByType: { Issue: select } })).entities;
/** The workspace, as in its addresses, and the letters before the number of a ticket. */
export async function readSites(p: Profile, server: string): Promise<Site[]> {
  const teams: { key: string; url: string }[] = [];
  for (let skip = 0; skip < 500; skip += 50) {
    const some = await ask(p, "Linear", server, "ListTeams", { limit: 50, ...(skip && { skip }), select: { key: true, url: true } });
    teams.push(...some.teams);
    if (!some.page?.hasMore) break;
  }
  const space = teams.map((t) => /linear\.app\/([\w-]+)\//.exec(String(t.url))?.[1]).find(Boolean);
  return space ? [{ service: "Linear", space: space.toLowerCase(), ref: "", teams: teams.map((t) => String(t.key).toUpperCase()), desks: [] }] : [];
}
const GROUPS: Record<string, Group> = { started: "doing", completed: "done", canceled: "dropped", duplicate: "dropped" }, ORDER = ["triage", "backlog", "unstarted", "started", "completed", "canceled", "duplicate"];
const group = (type: unknown): Group => GROUPS[String(type)] ?? "todo", time = (t: unknown) => Date.parse(String(t)) || 0, web = (url: unknown) => (typeof url === "string" && url.startsWith("https://") ? url : "");
const who = (c: any) => String(c.author?.name || c.authorName || c.botActor?.name || (typeof c.botActor === "string" && c.botActor) || "someone");
/** An answer to a comment is a comment too. */
const toComments = (c: any): Comment[] => [{ id: String(c.id), who: who(c), at: time(c.createdAt), text: plain(String(c.body ?? "")) }, ...(c.replies?.items ?? c.replies ?? []).flatMap(toComments)];
const TALK = 50, talk = (offset: number) => ({ offset, limit: TALK, select: { body: true, createdAt: true, author: true, authorName: true, botActor: true, replies: true } });
const FIELDS = { identifier: true, url: true, title: true, description: true, status: true, statusType: true, priority: true, assignee: true, updatedAt: true, team: { select: { key: true, issueStates: true } }, attachments: { select: { title: true, url: true } } };

export async function readTicket(at: At, id: string): Promise<Ticket> {
  const [raw] = await retrieve(at, [id], { ...FIELDS, comments: talk(0) });
  if (!raw) throw new ServiceError("gone", "Linear has no such ticket, or you cannot see it.");
  // Linear gives the oldest first, and here the latest count.
  const total = Number(raw.comments?.page?.totalCount) || 0, some = total > TALK ? (await retrieve(at, [id], { comments: talk(total - TALK) }))[0]?.comments : raw.comments;
  const states: any[] = raw.team?.issueStates ?? [], now = states.find((s) => s.name === raw.status);
  return {
    service: "Linear", id: String(raw.identifier), ref: String(raw.id), url: web(raw.url), title: String(raw.title), status: { name: String(raw.status ?? ""), group: group(raw.statusType) }, statusId: String(now?.id ?? ""),
    // In the order of Linear. Triage and Duplicate need more than a new status, so they are there only when the ticket has them now.
    statuses: states.filter((s) => s === now || (s.stateType !== "triage" && s.stateType !== "duplicate")).sort((a, b) => ORDER.indexOf(a.stateType) - ORDER.indexOf(b.stateType) || a.position - b.position).map((s) => ({ id: String(s.id), name: String(s.name), group: group(s.stateType) })),
    priority: raw.priority && raw.priority !== "No priority" ? String(raw.priority) : "", person: String(raw.assignee?.name ?? ""), text: plain(String(raw.description ?? "")), changed: time(raw.updatedAt), desk: false,
    pulls: (raw.attachments ?? []).filter((a: any) => /^https:\/\/[^/]+\/.+\/(pull|merge_requests)\/\d+/.test(a.url)).map((a: any) => ({ title: String(a.title), url: a.url })),
    talk: (some?.items ?? []).flatMap(toComments).sort((a: Comment, b: Comment) => a.at - b.at), older: total > TALK,
  };
}
/** The tickets that are yours and planned or started, the latest change first. One in the backlog or in triage is not work for now. At most 100 are read. */
export async function readMine(at: At): Promise<Mine[]> {
  const me = String((await ask(at.p, "Linear", at.server, "GetCurrentUser", { select: { id: true } })).user?.id ?? ""), all: any[] = [];
  if (!me) return [];
  for (let skip = 0; skip < 100; skip += 50) {
    const some = await ask(at.p, "Linear", at.server, "ListIssues", { view: { type: "User", userId: me, facet: "assigned" }, limit: 50, ...(skip && { skip }), orderBy: "updatedAt", select: { identifier: true, url: true, title: true, status: true, statusType: true, priority: true, updatedAt: true } });
    all.push(...(some.issues ?? []));
    if (!some.page?.hasMore) break;
  }
  return all.filter((n) => ["todo", "doing"].includes(group(n.statusType)) && !["backlog", "triage"].includes(String(n.statusType))).map((n) => ({ id: String(n.identifier), title: String(n.title), url: web(n.url), status: { name: String(n.status ?? ""), group: group(n.statusType) }, priority: n.priority && n.priority !== "No priority" ? String(n.priority) : "", changed: time(n.updatedAt) }));
}
/** One that Linear does not know is not in the answer. It takes 10 at a time. */
export async function readTitles(at: At, ids: string[]): Promise<Title[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / 10) }, (_, i) => ids.slice(i * 10, i * 10 + 10));
  return (await Promise.all(parts.map((some) => retrieve(at, some, { identifier: true, title: true, status: true, statusType: true })))).flat().map((n) => ({ id: String(n.identifier), title: String(n.title), status: { name: String(n.status), group: group(n.statusType) } }));
}
export const move = (at: At, t: Ticket, status: string): Promise<unknown> => ask(at.p, "Linear", at.server, "UpdateIssue", { issue: { id: t.ref }, state: { id: status } });
export const tell = (at: At, t: Ticket, text: string): Promise<unknown> => ask(at.p, "Linear", at.server, "PostComment", { body: text, target: { type: "Issue", id: t.ref } });

/* ---------- its addresses ---------- */
export const LINK = /linear\.app\/([\w-]+)\/issue\/([a-z][a-z0-9]{0,9}-\d{1,7})(?!\w)/gi;
export const addressOf = (id: string, space: string) => `https://linear.app/${space}/issue/${id}`;
