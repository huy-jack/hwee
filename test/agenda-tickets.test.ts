import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import type { Listed } from "../src/asking.ts";
import type { Helper, Server } from "../src/connect.ts";
import { claude, JQL_MINE, world, type Ask } from "../scripts/made-up-tickets.ts";

// A home of its own: the conversations of the made-up sessions are files in it.
const home = mkdtempSync(join(tmpdir(), "agenda-tickets-")); process.env.HOME = home;
// A made-up GitHub program with nothing that is yours.
writeFileSync(join(home, "gh"), `#!/bin/sh\necho '{"data":{"viewer":{"login":"me"},"mine":{"nodes":[]},"asked":{"nodes":[]},"issues":{"nodes":[]}}}'\n`); chmodSync(join(home, "gh"), 0o755);
process.env.PATH = `${home}${delimiter}${process.env.PATH}`;

/** A made-up Claude Code: nothing here starts a program or leaves this computer. `say` is its next answer. */
const asked: (Ask & { p: string })[] = [];
let say: ((a: Ask) => unknown) | null = null, starts = 0, servers: Record<string, Server[]> = {};
const server = (name: string, host: string): Server => ({ name, host, status: "connected", account: true, tools: null });
const LINEAR = server("linear", "mcp.linear.app"), JIRA = server("claude.ai Atlassian", "mcp.atlassian.com"), OTHER = server("claude.ai Mail", "mail.example.com");
const { endHelpers, startWith } = await import("../src/connect.ts");
startWith(async (p): Promise<Helper> => {
  starts++; let end = () => {}; const over = new Promise<void>((r) => { end = () => { r(); }; });
  return { over, close: end, servers: async () => [...(servers[p] ?? []), OTHER], call: async (tool, args: any) => {
    const [, on, name] = /^mcp__(.+)__(\w+)$/.exec(tool)!, a: Ask = { on, tool: name, args }; asked.push({ ...a, p });
    const own = say?.(a); if (own instanceof Error) throw own; if (own !== undefined) return own;
    return claude(a);
  } };
});
after(() => endHelpers());

world.state["HELP-6"] = "To Do";
const { connectTickets, forgetTickets, listTickets, lookAgain, readMine } = await import("../src/tickets.ts");
const { agendaOf, forgetAgenda, lookAgenda, showAgenda } = await import("../src/agenda.ts");

const NOW = Date.parse("2026-12-23T10:00:00Z"), S1 = "00000000-0000-4000-8000-000000000001";
const listed = (id: string, more: Partial<Listed> = {}): Listed => ({ id, profile: "acme", title: "A session", cwd: "/home/me/dev/shop", control: "full", status: "idle", updatedAt: NOW, answeredAt: NOW, line: "", prs: [], ...more });
const tools = (from = 0) => asked.slice(from).map((a) => a.tool);
const brief = (p: string, sessions: Listed[] = []) => agendaOf(p, sessions, NOW).rows.map((r) => [r.key, r.group, r.priority, r.level]);
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok(), "it came in time"); };

test("nobody looked at the connections yet: the list asks nothing and starts no Claude Code, until you press", async () => {
  servers.acme = [LINEAR, JIRA];
  assert.deepEqual(await readMine("acme"), []); agendaOf("acme", [], NOW); await new Promise((r) => setTimeout(r, 50));
  assert.equal(starts, 0); assert.deepEqual(asked, []);
});

test("your tickets in Linear: the planned and the started ones, with their priority. Backlog, triage and finished are left out", async () => {
  await lookAgain("acme"); const from = asked.length, [linear] = await readMine("acme", { fresh: true });
  assert.equal(linear.service, "Linear"); assert.equal(linear.problem, ""); assert.ok(linear.at > 0);
  assert.deepEqual(linear.tickets.map((t) => [t.id, t.title, t.status.name, t.status.group, t.priority]), [["ENG-1", "Make the total right", "In Progress", "doing", "High"], ["ENG-2", "Tidy the notes", "Todo", "todo", "Low"], ["OPS-4", "Renew the certificate", "Todo", "todo", ""], ["OPS-7", "Pay the invoice", "Todo", "todo", "Urgent"]]);
  assert.equal(linear.tickets[0].url, "https://linear.app/shop/issue/ENG-1/make-the-total-right"); assert.equal(linear.tickets[0].changed, Date.parse("2026-12-22T09:00:00.000Z"));
  const mine = asked.slice(from).filter((a) => a.on === "linear"); assert.deepEqual(mine.map((a) => a.tool), ["GetCurrentUser", "ListIssues"]);
  assert.equal((mine[1].args as any).view.facet, "assigned");
});

test("your tickets in Jira: one question for all of them", async () => {
  const [, jira] = await readMine("acme"); // kept from the question before
  assert.equal(jira.service, "Jira"); assert.deepEqual(jira.tickets.map((t) => [t.id, t.title, t.status.name, t.status.group, t.priority, t.url]), [["SHOP-5", "The basket is empty", "In Review", "doing", "Medium", "https://acme.atlassian.net/browse/SHOP-5"], ["HELP-6", "The basket is empty", "To Do", "todo", "Medium", "https://acme.atlassian.net/browse/HELP-6"]]);
  const search = asked.filter((a) => a.tool === "searchJiraIssuesUsingJql"); assert.equal(search.length, 1); assert.equal((search[0].args as any).jql, JQL_MINE);
});

test("a service that fails: its last tickets stay, with what is wrong. And the other form of Jira's answer counts", async () => {
  await new Promise((r) => setTimeout(r, 5_100)); // a new question counts after 5 seconds
  // The other form: the list under "nodes", and nothing around it.
  say = (a) => (a.on === "linear" ? new Error("fetch failed") : a.tool === "searchJiraIssuesUsingJql" ? { issues: { nodes: [{ key: "SHOP-8", fields: { summary: "Other form", status: { name: "To Do", statusCategory: { key: "new" } }, priority: { name: "None" }, updated: "2026-12-20T09:00:00.000+0100" } }, { key: "SHOP-9", fields: { summary: "Over", status: { name: "Done", statusCategory: { key: "done" } } } }] }, pageInfo: { hasNextPage: false } } : undefined);
  const [linear, jira] = await readMine("acme", { fresh: true }); say = null;
  assert.equal(linear.tickets.length, 4); assert.notEqual(linear.problem, ""); assert.equal(jira.problem, "");
  assert.deepEqual(jira.tickets.map((t) => [t.id, t.title, t.status.group, t.priority]), [["SHOP-8", "Other form", "todo", ""]]);
  await new Promise((r) => setTimeout(r, 5_100));
});

test("the list: rows of Linear and Jira in the order of their priority, and the sources", async () => {
  forgetAgenda("acme"); await lookAgenda("acme");
  // Without a session a ticket is not started here, whatever its status says. An urgent one that nobody started is your move.
  assert.deepEqual(brief("acme"), [["ticket:OPS-7", "move", "Urgent", 4], ["ticket:ENG-1", "new", "High", 3], ["ticket:HELP-6", "new", "Medium", 2], ["ticket:SHOP-5", "new", "Medium", 2], ["ticket:ENG-2", "new", "Low", 1], ["ticket:OPS-4", "new", "", 0]]);
  assert.deepEqual(agendaOf("acme", [], NOW).rows.filter((r) => /OPS-7|ENG-1$/.test(r.key)).map((r) => [r.step, r.lead, r.why]), [["urgent", "Urgent priority, not started", "Todo"], ["new", "", "In Progress, no session yet"]]);
  const { rows, sources } = agendaOf("acme", [], NOW), one = rows.find((r) => r.key === "ticket:ENG-1")!;
  assert.deepEqual([one.kind, one.ref, one.title, one.url, one.say], ["ticket", "ENG-1", "Make the total right", "https://linear.app/shop/issue/ENG-1/make-the-total-right", "ENG-1: Make the total right\nhttps://linear.app/shop/issue/ENG-1/make-the-total-right"]);
  assert.deepEqual(sources.map((s) => [s.name, s.at > 0, s.problem]), [["GitHub", true, ""], ["Linear", true, ""], ["Jira", true, ""]]);
});

test("a session that works on a ticket: the row opens it, and says what the session says", async () => {
  const dir = join(home, ".claude-acme", "projects", "shop"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${S1}.jsonl`), `${JSON.stringify({ type: "user", uuid: "u", gitBranch: "main", message: { content: "Do https://linear.app/shop/issue/ENG-2/tidy-the-notes" } })}\n`);
  const of = () => agendaOf("acme", [listed(S1, { status: "busy" })], NOW).rows.find((r) => r.key === "ticket:ENG-2")!;
  assert.equal(of().session, undefined, "the conversation is read in the background"); await until(() => of().session !== undefined);
  assert.deepEqual([of().session!.id, of().group, of().step], [S1, "wait", "works"]);
});

test("later looks: in the background, and not before 30 minutes are over", async () => {
  const from = asked.length, real = Date.now, at = (minutes: number) => { const now = real() + minutes * 60_000; Date.now = () => now; try { agendaOf("acme", [], now); } finally { Date.now = real; } };
  at(29); await new Promise((r) => setTimeout(r, 50)); assert.deepEqual(tools(from), []);
  at(31); await until(() => tools(from).includes("ListIssues") && tools(from).includes("searchJiraIssuesUsingJql"));
});

test("the tickets that a session names: Jira's other form of answer gives their titles too", async () => {
  const path = join(home, "names.jsonl"); writeFileSync(path, `${JSON.stringify({ type: "user", uuid: "u", gitBranch: "main", message: { content: "See https://acme.atlassian.net/browse/SHOP-8 and https://acme.atlassian.net/browse/SHOP-404" } })}\n`);
  say = (a) => (a.tool === "searchJiraIssuesUsingJql" ? { issues: { nodes: [{ key: "SHOP-8", fields: { summary: "Other form", status: { name: "To Do", statusCategory: { key: "new" } } } }], pageInfo: { hasNextPage: false } } } : undefined);
  const { list, problem } = await listTickets("acme", path); say = null;
  assert.equal(problem, ""); assert.deepEqual(list.map((n) => [n.id, n.title, n.status?.group ?? null]), [["SHOP-404", "", null], ["SHOP-8", "Other form", "todo"]], "the last one named is first, and one that Jira does not know has no title");
});

test("a service that you disconnect, and a list that is off: nothing is asked", async () => {
  await connectTickets("acme", "Jira", false); forgetAgenda("acme"); await lookAgenda("acme");
  assert.deepEqual(agendaOf("acme", [], NOW).sources.map((s) => s.name), ["GitHub", "Linear"]); assert.ok(brief("acme").every(([key]) => !/SHOP|HELP/.test(String(key))));
  showAgenda("acme", false); const from = asked.length; await lookAgenda("acme"); agendaOf("acme", [], Date.now() + 60 * 60_000); await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(tools(from), []); assert.deepEqual(agendaOf("acme", [], NOW), { on: false, rows: [], sources: [], undo: false });
  showAgenda("acme", true); await connectTickets("acme", "Jira", true);
});

test("a profile without Linear and Jira: your press looks once, and later looks start nothing", async () => {
  forgetTickets("private"); servers.private = []; const before = starts, from = asked.length;
  await lookAgenda("private"); assert.equal(starts, before + 1, "the press looks at the connections");
  assert.deepEqual(agendaOf("private", [], NOW).sources.map((s) => s.name), ["GitHub"]); assert.deepEqual(tools(from).filter((t) => /ListIssues|searchJira/.test(t)), []);
});
