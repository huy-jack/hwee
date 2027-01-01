import { ask } from "./connect.ts";
import type { Profile } from "./profile.ts";
import type { Comment, Group, Mine, Site, Ticket, Title } from "./tickets.ts";

/* Everything that only Jira knows. The rest of Hwee sees a ticket. */
type At = { p: Profile; server: string; site: Site };
const run = async (p: Profile, server: string, cloudId: string, name: string, inputs: object) => (await ask(p, "Jira", server, "executeRead", { name, cloudId, inputs })).data;

/** One login can see more than one site. `ref` is what Jira calls it. */
export async function readSites(p: Profile, server: string): Promise<Site[]> {
  const { data } = await ask(p, "Jira", server, "getAccessibleAtlassianResources", {}), all: any[] = data.resources.filter((r: any) => !Array.isArray(r.products) || r.products.some((x: any) => x?.id === "jira"));
  return Promise.all(all.slice(0, 10).map(async (r): Promise<Site> => {
    const projects: any[] = [], ref = String(r.cloudId);
    for (let startAt = 0; startAt < 1_000; startAt += 100) {
      const some = await run(p, server, ref, "listJiraProjects", { maxResults: 100, startAt });
      projects.push(...some.values);
      if (some.isLast !== false) break;
    }
    return { service: "Jira", space: new URL(r.url).host.toLowerCase(), ref, teams: projects.map((x) => String(x.key).toUpperCase()), desks: projects.filter((x) => x.projectTypeKey === "service_desk").map((x) => String(x.key).toUpperCase()) };
  }));
}
const GROUPS: Record<string, Group> = { indeterminate: "doing", done: "done" };
const status = (s: any) => ({ name: String(s?.name ?? ""), group: GROUPS[s?.statusCategory?.key] ?? ("todo" as Group) }), time = (t: unknown) => Date.parse(String(t)) || 0;
const toComment = (c: any): Comment => ({ id: String(c.id), who: String(c.author?.displayName ?? "someone"), at: time(c.created), text: String(c.body ?? "") });
/** Only this view has the key of a status group, whose name is in the language of the person, and the kind of project. With `fields` it is not longer than the others. */
const VIEW = { view: "full" }, FIELDS = ["summary", "description", "status", "priority", "assignee", "updated", "project"];
/** It has no step to the status that it has already, so that one has a name of its own. */
const NOW = "now", ORDER: Group[] = ["todo", "doing", "done", "dropped"];
export async function readTicket({ p, server, site }: At, id: string): Promise<Ticket> {
  const is = { cloudId: site.ref, issueIdOrKey: id };
  const [issue, comments, steps] = await Promise.all([ask(p, "Jira", server, "getJiraIssue", { ...is, ...VIEW, fields: FIELDS }), ask(p, "Jira", server, "listJiraIssueComments", { ...is, maxResults: 50, orderBy: "-created" }),
    run(p, server, site.ref, "listJiraIssueTransitions", { issueIdOrKey: id }).catch(() => null) /* without them you can still read it */]);
  const raw = issue.data, f = raw.fields, now = status(f.status), talk: Comment[] = comments.data.comments.map(toComment);
  // Two steps can lead to the same status: the first counts.
  const targets = new Map([[now.name, { id: NOW, ...now }]]);
  for (const t of steps?.transitions ?? []) if (t.isAvailable !== false && t.to?.name && !targets.has(t.to.name)) targets.set(t.to.name, { id: String(t.id), ...status(t.to) });
  return {
    service: "Jira", id: String(raw.key), ref: "", url: addressOf(String(raw.key), site.space), title: String(f.summary), status: now, statusId: NOW, statuses: [...targets.values()].sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group)),
    priority: f.priority?.name && f.priority.name !== "None" ? String(f.priority.name) : "", person: String(f.assignee?.displayName ?? ""), text: String(f.description ?? ""), changed: time(f.updated), desk: f.project?.projectTypeKey === "service_desk" || site.desks.includes(String(raw.key).split("-")[0]),
    pulls: [], talk: talk.sort((a, b) => a.at - b.at), older: Number(comments.data.total) > talk.length,
  };
}
/** Jira wraps the list of a search in two ways: under "data" as a list, or under "issues" as "nodes". Both count. */
const listOf = (out: any): any[] => { const found = out?.data?.issues ?? out?.issues; return Array.isArray(found) ? found : Array.isArray(found?.nodes) ? found.nodes : []; };
/** The open tickets that are yours, the latest change first. At most 50 are read. */
export async function readMine({ p, server, site }: At): Promise<Mine[]> {
  const out = await ask(p, "Jira", server, "searchJiraIssuesUsingJql", { ...VIEW, cloudId: site.ref, jql: "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC", maxResults: 50, fields: ["summary", "status", "priority", "updated"] });
  return listOf(out).map((n) => ({ id: String(n.key), title: String(n.fields.summary), url: addressOf(String(n.key), site.space), status: status(n.fields.status), priority: n.fields.priority?.name && n.fields.priority.name !== "None" ? String(n.fields.priority.name) : "", changed: time(n.fields.updated) })).filter((t) => t.status.group !== "done");
}
/** One that Jira does not know is not in the answer. */
export async function readTitles({ p, server, site }: At, ids: string[]): Promise<Title[]> {
  return listOf(await ask(p, "Jira", server, "searchJiraIssuesUsingJql", { ...VIEW, cloudId: site.ref, jql: `key in (${ids.join(", ")})`, maxResults: 50, fields: ["summary", "status"] })).map((n: any) => ({ id: String(n.key), title: String(n.fields.summary), status: status(n.fields.status) }));
}
export const move = ({ p, server, site }: At, t: Ticket, step: string): Promise<unknown> => ask(p, "Jira", server, "transitionJiraIssue", { cloudId: site.ref, issueIdOrKey: t.id, transition: { id: step } });
/** A ticket of a service desk has a customer who gets every normal comment by mail. So there it is a note for your team. */
export const tell = ({ p, server, site }: At, t: Ticket, text: string): Promise<unknown> => ask(p, "Jira", server, "addOrEditJiraIssueComment", { cloudId: site.ref, issueIdOrKey: t.id, commentBody: text, ...(t.desk && { jsmCommentType: "internalNote" }) });

/* ---------- its addresses ---------- */
/** A ticket has its own page, or it is open over a board or in the list of a service desk. */
export const LINK = /([\w-]+\.atlassian\.net)\/(?:browse\/|jira\/[^\s"'<>()\\]{0,200}?\/|[^\s"'<>()\\]{0,300}?[?&]selectedIssue=)([a-z][a-z0-9_]{1,9}-\d{1,7})(?!\w)/gi;
export const addressOf = (id: string, space: string) => `https://${space}/browse/${id}`;
