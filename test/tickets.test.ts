import "../scripts/fresh-state.ts";
import { query } from "@anthropic-ai/claude-agent-sdk";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, tmpdir, WINDOWS } from "../src/path.ts";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtempSync, program } from "../scripts/temp.ts";
import type { Helper, Server } from "../src/connect.ts";
import { claude, issue, PLACES, refOf, stateId, world, WRITES, type Ask } from "../scripts/made-up-tickets.ts";

/** A made-up Claude Code: nothing here starts a program or leaves this computer. `say` is its next answer. */
const asked: (Ask & { p: string })[] = [];
let say: ((a: Ask) => unknown) | null = null, slow = 0, starts = 0, open = 0, servers: Record<string, Server[]> = {}, alone = false, die = () => {};
const server = (name: string, host: string, more: Partial<Server> = {}): Server => ({ name, host, status: "connected", account: false, tools: null, ...more });
const LINEAR = server("linear", "mcp.linear.app"), /** The account has other connections too: when they are there, nothing more comes. */ OTHER = server("claude.ai Mail", "mail.example.com", { account: true }), JIRA = server("claude.ai Atlassian", "mcp.atlassian.com", { account: true });
const { ask, endHelper, endHelpers, findServers, startWith } = await import("../src/connect.ts");
startWith(async (p): Promise<Helper> => {
  starts++; open++; let end = () => {}; const over = new Promise<void>((r) => { end = () => { r(); }; }); die = end; void over.then(() => { open--; });
  return { over, close: end, servers: async () => [...(servers[p] ?? []), ...(alone ? [] : [OTHER])], call: async (tool, args: any) => {
    const [, on, name] = /^mcp__(.+)__(\w+)$/.exec(tool)!, a: Ask = { on, tool: name, args }; asked.push({ ...a, p });
    if (slow) await wait(slow);
    const own = say?.(a); if (own instanceof Error) throw own; if (own !== undefined) return own;
    return claude(a);
  } };
});
after(() => endHelpers());
const down = () => new Error("fetch failed"), no = (message: string, statusCode?: number) => new Error(statusCode ? JSON.stringify({ error: true, message, statusCode }) : message);
/** What Claude is connected to in this profile. Without a list: Linear. */
const connect = async (p = "acme", ...list: Server[]) => { servers[p] = list.length ? list : [LINEAR]; await lookAgain(p); };
// A made-up GitHub program: it fails while the file "down" is there.
const dir = mkdtempSync(join(tmpdir(), "tickets-")), off = join(dir, "down");
program(join(dir, "gh"), `#!/bin/sh\nif [ -e "${off}" ]; then echo "no network" >&2; exit 1; fi\necho '{"title":"Search page","url":"https://github.com/me/shop/pull/7","state":"OPEN"}'\n`);
process.env.PATH = `${dir}${delimiter}${process.env.PATH}`;

const { addComment, chooseTicket, connectTickets, findMain, forgetTickets, linksIn, linksOf, listTickets, lookAgain, lookTicket, setStatus } = await import("../src/tickets.ts");
const { plain, readTicket } = await import("../src/linear.ts");
const { Keep } = await import("../src/keep.ts");
const { moveMarks, setTicket, ticketOf } = await import("../src/marks.ts");
const { readPr } = await import("../src/work.ts");

let file = 0;
const line = (l: object) => `${JSON.stringify(l)}\n`;
const start = (...lines: object[]) => { const path = join(dir, `${++file}.jsonl`); writeFileSync(path, lines.map(line).join("")); return path; };
const says = (text: string, gitBranch = "main") => ({ type: "assistant", gitBranch, message: { content: [{ type: "text", text }] } });
const user = (content: unknown, gitBranch = "main") => ({ type: "user", uuid: "u", gitBranch, message: { content } });
const url = (id: string, space = "shop") => `https://linear.app/${space}/issue/${id}/some-words`;
const page = (id: string, site = "acme.atlassian.net") => `https://${site}/browse/${id}`;
const main = async (path: string | null, session = "s") => { const { main } = await lookTicket("acme", session, path); return main && [main.id, main.why, main.url]; };
/** How long the last answers count is tested with a clock that the test moves. */
async function later<T>(ms: number, then: () => Promise<T>): Promise<T> { const real = Date.now, at = real() + ms; Date.now = () => at; try { return await then(); } finally { Date.now = real; } }

test("an address: only whole numbers of tickets, in any case", () => {
  assert.deepEqual(linksIn(`see ${url("eng-12")}, (${url("OPS-3", "Shop")}) https://linear.app/shop/issue/ENG-4. https://linear.app/shop/issue/ENG-5abc linear.app/shop/project/ENG-6 https://linear.app/shop/issue/ENG-123456789`),
    [{ id: "ENG-12", space: "shop" }, { id: "OPS-3", space: "shop" }, { id: "ENG-4", space: "shop" }]);
});

test("the ticket of a session without a connection: branch, first message, the only one", async () => {
  assert.equal(await main(null), null, "no conversation yet");
  assert.equal(await main(start(user("Fix the total"), says("ok"))), null);
  assert.deepEqual(await main(start(user("Fix it"), says(`I read ${url("ENG-12")}`))), ["ENG-12", "only", "https://linear.app/shop/issue/ENG-12"]);
  assert.equal(await main(start(user("Fix it"), says(`I read ${url("ENG-12")} and ${url("ENG-13")}`))), null, "with two, nobody knows which");
  assert.deepEqual(await main(start(user(`Do ${url("ENG-13")}`), says(`I read ${url("ENG-12")}`))), ["ENG-13", "message", "https://linear.app/shop/issue/ENG-13"]);
  assert.deepEqual(await main(start(user(`Do ${url("ENG-13")}`), says(`I read ${url("ENG-12")}`, "me/eng-12-make-the-total-right"))), ["ENG-12", "branch", "https://linear.app/shop/issue/ENG-12"], "the branch goes before the first message");
});

test("the ticket of a session: words that look like a number do not count", async () => {
  assert.equal(await main(start(user("Use utf-8 and node-24 for ENG-5", "fix/sha-256"))), null, "no team is known");
  assert.deepEqual(await main(start(user("Use utf-8 and node-24", "fix/sha-256"), says(url("ENG-5")))), ["ENG-5", "only", "https://linear.app/shop/issue/ENG-5"]);
  assert.equal(findMain({ named: new Map(), branches: new Set(["release-2026", "xeng-5", "eng-5a", "eng-"]), first: "peng-7 eng-7th" }, [{ space: "", teams: ["ENG"] }], null), null);
  assert.deepEqual(findMain({ named: new Map(), branches: new Set(["eng-5-a", "main"]), first: "ENG-7" }, [{ space: "shop", teams: ["ENG"] }], null), { id: "ENG-5", space: "shop", why: "branch" }, "main does not take it away");
});

test("the ticket of a session: the latest branch counts, also when the file grows, and a command as the first message", async () => {
  const path = start(user("Start", "eng-1-a"), says(url("ENG-1"), "eng-1-a"), says("b", "eng-2-b"));
  assert.deepEqual((await main(path))?.slice(0, 2), ["ENG-2", "branch"]);
  appendFileSync(path, line(says("back", "eng-1-a"))); assert.deepEqual((await main(path))?.slice(0, 2), ["ENG-1", "branch"]);
  const half = line(says("next", "eng-3-c")); appendFileSync(path, half.slice(0, 40)); assert.deepEqual((await main(path))?.slice(0, 2), ["ENG-1", "branch"], "half a line waits");
  appendFileSync(path, half.slice(40)); assert.deepEqual((await main(path))?.slice(0, 2), ["ENG-3", "branch"]);
  assert.deepEqual((await main(start(user("<command-message>dev</command-message>\n<command-name>/dev</command-name>\n<command-args>ENG-8</command-args>"), says(`${url("ENG-1")} ${url("ENG-2")}`))))?.slice(0, 2), ["ENG-8", "message"]);
});

test("your choice: a number, a link, none, and automatic again. It moves with the session", async () => {
  const path = start(user("Hello"), says(`${url("ENG-12")} ${url("ENG-13")}`)), bad = (text: unknown) => assert.rejects(chooseTicket("acme", "c1", path, text), { status: 400 });
  for (const text of ["hello", "ENG", "ENG-1 ENG-2", "../ENG-1", "ABC-1", 7, {}, undefined, "x".repeat(501)]) await bad(text);
  assert.equal(ticketOf("c1"), null, "a wrong one changes nothing");
  await chooseTicket("acme", "c1", path, " eng-13 "); assert.deepEqual(await main(path, "c1"), ["ENG-13", "you", "https://linear.app/shop/issue/ENG-13"]);
  assert.equal((await lookTicket("acme", "c1", path)).others, 1);
  await chooseTicket("acme", "c1", path, url("ZED-4", "other")); assert.deepEqual(await main(path, "c1"), ["ZED-4", "you", "https://linear.app/other/issue/ZED-4"]);
  moveMarks("c1", "c2"); assert.deepEqual((await main(path, "c2"))?.[0], "ZED-4");
  await chooseTicket("acme", "c1", path, ""); const look = await lookTicket("acme", "c1", path); assert.deepEqual([look.main, look.none, look.others], [null, true, 2]);
  await chooseTicket("acme", "c1", path, null); assert.equal(ticketOf("c1"), null);
  for (let i = 0; i < 205; i++) setTicket(`many${i}`, { id: "ENG-1", space: "" });
  assert.equal(ticketOf("many0"), null, "old ones go"); assert.equal(ticketOf("many204")?.id, "ENG-1");
});

/* ---------- the connection ---------- */
const FILE = join(process.env.DASHBOARD_STATE_DIR!, "tickets.json"), saved = () => JSON.parse(readFileSync(FILE, "utf8"));
test("the connection: Claude Code starts only when the session can name a ticket, and once a day", async () => {
  forgetTickets("private"); servers.private = []; const n = starts, seen = (path: string | null, more = {}) => lookTicket("private", "c", path, more);
  await seen(null); await seen(start(user("Make the page blue"), says("ok"))); assert.equal(starts, n, "nothing looks like a ticket");
  const path = start(user("Do ENG-5")), first = await seen(path, { peek: true }); assert.deepEqual([first.main, first.wait, starts], [null, true, n], "the page must ask again");
  assert.deepEqual([(await seen(path)).set, starts], [false, n + 1]); endHelper("private"); await seen(path); await seen(path, { fresh: true }); assert.equal(starts, n + 1, "that there is nothing is saved too");
  servers.private = [LINEAR]; await later(25 * 3_600_000, () => seen(path)); await wait(400); assert.equal((await seen(path)).main?.id, "ENG-5", "after a day it looks again, and nobody waits for that"); assert.equal(starts, n + 2);
});

test("the connection: what is saved, and what the settings show", async () => {
  await connect("acme", LINEAR, JIRA);
  assert.deepEqual(linksOf("acme")!.map((l) => [l.service, l.state, l.where]), [["Linear", "on", ["shop"]], ["Jira", "on", ["acme.atlassian.net"]], ["Bitbucket", "on", ["acme"]]], "a site without Jira does not count");
  assert.deepEqual(saved().acme.places.Jira, { state: "on", server: "claude.ai Atlassian", sites: [{ service: "Jira", space: "acme.atlassian.net", ref: PLACES.cloud, teams: ["SHOP", "HELP"], desks: ["HELP"] }] });
  const states = async (...list: Server[]) => (servers.private = list, (await lookAgain("private")).map((l) => l.state));
  assert.deepEqual(await states(server("linear", "example.com"), server("x", "mcp.atlassian.com", { status: "needs-auth" })), ["none", "login", "login"], "the address counts, not the name");
  assert.deepEqual(await states(server("a", "mcp.linear.app", { tools: ["get_issue"] }), server("b", "mcp.atlassian.com", { status: "failed" })), ["odd", "down", "down"]);
  assert.match(linksOf("private")![0].how, /^claude$/); await states(); assert.match(linksOf("private")![1].how, /^claude mcp add .*atlassian/); assert.match((servers.acme = [], (await lookAgain("acme"))[0]).how, WINDOWS ? /^\$env:CLAUDE_CONFIG_DIR = '[^']*\/\.claude-acme'; claude mcp add/ : /^CLAUDE_CONFIG_DIR=~\/\.claude-acme claude mcp add/); await connect("acme", LINEAR, JIRA);
});

test("the connection: one of this computer goes first, and the one from last time before that", async () => {
  const mine = server("linear", "mcp.linear.app"), other = server("claude.ai Linear", "mcp.linear.app", { account: true }); servers.private = [other, mine];
  assert.equal((await findServers("private")).Linear.server, "linear"); assert.equal((await findServers("private", { Linear: "claude.ai Linear" })).Linear.server, "claude.ai Linear");
  servers.private = [other, { ...mine, status: "needs-auth" }]; assert.deepEqual((await findServers("private", { Linear: "linear" })).Linear, { server: "claude.ai Linear", state: "on" }, "one that works goes before all");
  servers.private = []; alone = true; setTimeout(() => { servers.private = [other, JIRA]; }, 300); assert.equal((await findServers("private")).Jira.state, "on", "the ones of the account come later"); alone = false;
});

test("the connection: only what is on the list goes out", async () => {
  await connect("acme", LINEAR, JIRA); const n = asked.length;
  for (const [s, tool, args] of [["Linear", "DeleteIssue", {}], ["Linear", "getJiraIssue", {}], ["Jira", "executeWrite", { name: "listJiraProjects" }], ["Jira", "executeDestructive", {}], ["Jira", "executeRead", { name: "deleteJiraIssue" }], ["Jira", "executeRead", {}]] as const) await assert.rejects(ask("acme", s, "linear", tool, args), /may not use/);
  assert.equal(asked.length, n);
});

test("the connection: the SDK still has the request that Hwee uses", async () => {
  const types = readFileSync(join(import.meta.dirname, "../node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts"), "utf8"); assert.match(types, /subtype: 'mcp_call';/); assert.match(types, /result_not_for_model\?: boolean;/);
  // A program that only waits, in the place of Claude Code: nothing goes out.
  const still = join(dir, "still.mjs"); writeFileSync(still, "process.stdin.resume();\n");
  const q = query({ prompt: "x", options: { pathToClaudeCodeExecutable: still } }); try { assert.equal(typeof (q as any).request, "function"); } finally { q.close(); }
});

test("the connection: when Claude Code dies, the next question starts a new one", async () => {
  await connect(); const path = start(user("ENG-61")), n = starts; await lookTicket("acme", "d", path); assert.equal(starts, n);
  slow = 200; const cut = lookTicket("acme", "d", start(user("ENG-62"))); await wait(40); die(); assert.deepEqual([(await cut).problem, (await cut).trouble], ["Linear did not answer.", "down"]); slow = 0;
  assert.equal((await lookTicket("acme", "d", start(user("ENG-63")))).ticket?.id, "ENG-63"); assert.equal(starts, n + 1);
  slow = 60; const last = lookTicket("acme", "d", start(user("ENG-64"))); await wait(10); endHelper("acme"); assert.equal((await last).ticket?.id, "ENG-64", "one that must end still gives its last answer"); slow = 0; await wait(20); assert.equal(open, runsLeft());
});
/** Only the ones that nobody ended yet. */
const runsLeft = () => { const n = open; endHelpers(); return n; };

/* ---------- a ticket ---------- */
test("Linear: its own tags are normal text, but not in code", () => {
  assert.equal(plain('See <issue id="1" label="ENG-1" href="https://linear.app/shop/issue/ENG-1/x" /> of <user id="2" label="dev-one" />, <linear-date date="2026-11-03" />'), "See [ENG-1](https://linear.app/shop/issue/ENG-1/x) of @dev-one, 2026-11-03");
  assert.equal(plain('<linear-image quality="low">![the page](https://uploads.linear.app/a.png)</linear-image> <linear-image quality="low" href="https://uploads.linear.app/b.png" />'), "![the page](https://uploads.linear.app/a.png) ![image](https://uploads.linear.app/b.png)");
  assert.equal(plain('`<user label="a" />` and\n```\n<label for="x">a</label>\n```'), '`<user label="a" />` and\n```\n<label for="x">a</label>\n```'); assert.equal(plain('<project label="A &quot;b&quot;" href="javascript:x" /> <b>c</b> 1 < 2'), 'A "b" <b>c</b> 1 < 2');
});

test("Linear: what the page gets", async () => {
  await connect(); const look = await lookTicket("acme", "t1", start(user("Please do ENG-21"))), t = look.ticket!;
  assert.deepEqual([look.main, look.problem, t.service, t.id, t.status, t.priority, t.person, t.older, t.desk], [{ id: "ENG-21", url: "https://linear.app/shop/issue/ENG-21", why: "message", service: "Linear" }, "", "Linear", "ENG-21", { name: "In Review", group: "doing" }, "High", "dev-one", false, false]);
  assert.equal(t.text, "It is **wrong**, see [ENG-9](https://linear.app/shop/issue/ENG-9/other)."); assert.deepEqual(t.pulls, [{ title: "Fix the total", url: "https://github.com/me/shop/pull/42" }], "only pull requests, and no script");
  assert.deepEqual(t.talk.map((c) => [c.who, c.text]), [["dev-two", "First"], ["GitHub", "Second"], ["dev-one", "An answer"]], "the oldest first, with the answers");
  const at = { p: "acme", server: "linear", site: { service: "Linear" as const, space: "shop", ref: "", teams: [], desks: [] } }, groups: string[] = [];
  for (const type of ["triage", "backlog", "unstarted", "started", "completed", "canceled", "duplicate", "new-one"]) { say = (a) => ({ entities: [issue("ENG-1", { url: "javascript:x", assignee: null, priority: "No priority", status: type, statusType: type, team: null, attachments: null })] }); const t = await readTicket(at, "ENG-1"); groups.push([t.status.group, t.url, t.person, t.priority].join()); }
  say = null; assert.deepEqual(groups, ["todo,,,", "todo,,,", "todo,,,", "doing,,,", "done,,,", "dropped,,,", "dropped,,,", "todo,,,"]);
  world.many = 120; const long = (await lookTicket("acme", "t1", start(user("ENG-22")))).ticket!; world.many = 2; assert.deepEqual([long.talk.length, long.talk[0].text, long.talk.at(-1)!.text, long.older], [50, "Number 71", "Number 120", true], "the latest 50, though Linear starts with the oldest");
});

test("Jira: what the page gets, from a branch, a board and its page", async () => {
  await connect("acme", LINEAR, JIRA); const look = await lookTicket("acme", "j1", start(user("Go on", "shop-7-empty-basket"))), t = look.ticket!;
  assert.deepEqual([look.main, look.problem, t.service, t.id, t.url, t.title, t.status, t.priority, t.person, t.text, t.older, t.desk], [{ id: "SHOP-7", url: page("SHOP-7"), why: "branch", service: "Jira" }, "", "Jira", "SHOP-7", page("SHOP-7"), "The basket is empty", { name: "In Review", group: "doing" }, "Medium", "dev-one", "After **login**", false, false]);
  assert.deepEqual([t.statuses.map((s) => [s.name, s.id]), t.statusId], [[["To Do", "11"], ["In Review", "now"], ["In Progress", "21"], ["Done", "31"]], "now"], "one for each status, though two steps lead to one");
  assert.deepEqual(linksIn(`${page("SHOP-1")}?focusedId=3 https://acme.atlassian.net/jira/software/projects/SHOP/boards/2?selectedIssue=SHOP-2, https://acme.atlassian.net/jira/servicedesk/projects/HELP/queues/custom/9/HELP-3 https://acme.atlassian.net/wiki/spaces/SHOP-4 ${page("SHOP-5x")} ${url("ENG-6")}`).map((l) => `${l.space} ${l.id}`), ["acme.atlassian.net SHOP-1", "acme.atlassian.net SHOP-2", "acme.atlassian.net HELP-3", "shop ENG-6"]);
  say = (a) => (a.args.name === "listJiraIssueTransitions" ? no("no") : undefined); const bare = await lookTicket("acme", "j1", start(user("SHOP-8"))); say = null; assert.deepEqual([bare.problem, bare.ticket?.statuses.map((s) => s.name)], ["", ["In Review"]], "without the steps you can still read it");
  assert.equal((await lookTicket("acme", "j1", start(user("SHOP-404")))).problem, "Jira has no such ticket, or you cannot see it."); assert.equal((await lookTicket("acme", "j1", start(user("ENG-404")))).problem, "Linear has no such ticket, or you cannot see it.");
});

test("the same letters in Linear and in Jira: an address says which, else Linear counts", async () => {
  PLACES.projects.push(["ENG", "software"]); await connect("acme", LINEAR, JIRA); PLACES.projects.pop();
  assert.equal((await lookTicket("acme", "b", start(user("ENG-3")))).ticket?.service, "Linear"); assert.equal((await lookTicket("acme", "b", start(user(`Do ${page("ENG-3")}`)))).ticket?.service, "Jira"); assert.equal((await lookTicket("acme", "b", start(user(`Do ${url("ENG-3")}`)))).ticket?.service, "Linear");
  await connect("acme", LINEAR, JIRA);
});

test("a ticket: the service is asked once a minute, and once for two that ask together", async () => {
  await connect(); const path = start(user("ENG-31")), n = asked.length, at = () => asked.length - n; slow = 40;
  assert.equal((await lookTicket("acme", "o", path, { peek: true })).ticket, null); assert.equal(at(), 0, "peek asks nobody");
  await Promise.all([lookTicket("acme", "o", path), lookTicket("acme", "o", path)]); slow = 0; assert.equal(at(), 1);
  await lookTicket("acme", "o", path); await lookTicket("acme", "o", path, { fresh: true }); assert.equal(at(), 1, "Reload waits 5 seconds too");
  assert.equal((await lookTicket("acme", "o", path, { peek: true })).ticket?.id, "ENG-31");
  await later(6_000, () => lookTicket("acme", "o", path)); assert.equal(at(), 1); await later(6_000, () => lookTicket("acme", "o", path, { fresh: true })); assert.equal(at(), 2);
  await later(70_000, () => lookTicket("acme", "o", path)); assert.equal(at(), 3);
});

test("a ticket: when the service fails, the last answer stays and says how old it is", async () => {
  await connect(); const path = start(user("ENG-41")), good = await lookTicket("acme", "f", path), look = (more = {}) => later(120_000, () => lookTicket("acme", "f", path, more)), real = console.error; console.error = () => {};
  try {
    say = () => down(); let now = await look(); assert.deepEqual([now.ticket?.id, now.at, now.problem, now.trouble], ["ENG-41", good.at, "Linear did not answer.", "down"]);
    say = () => ({ entities: [] }); assert.equal((await look()).trouble, "gone"); say = () => no("Gateway", 502); assert.equal((await look()).trouble, "down");
    for (const odd of [{ entities: null }, "<html>", {}, null]) { say = () => odd; now = await look(); assert.deepEqual([now.ticket?.id, now.problem], ["ENG-41", "Linear sent an answer that Hwee does not understand."], "an odd answer does not break the page"); }
    say = () => no(`Unknown   field\n${"x".repeat(300)}`); now = await look(); assert.ok(now.problem.startsWith("Linear says: Unknown field xxx") && now.problem.length < 220);
    say = () => no("Tool RetrieveEntities not found"); assert.match((await look()).problem, /has other tools now/);
  } finally { console.error = real; say = null; }
  assert.equal((await look()).problem, "");
});

test("a ticket: the login is over. After a new login, Reload is enough", async () => {
  await connect(); const path = start(user("ENG-43")), good = await lookTicket("acme", "l", path); servers.acme = [{ ...LINEAR, status: "needs-auth" }]; say = () => no("connection closed");
  const now = await later(61_000, () => lookTicket("acme", "l", path)); assert.deepEqual([now.trouble, now.problem, now.ticket?.id, now.at], ["login", "Claude is not connected to Linear any more. Connect it again.", "ENG-43", good.at]); say = null;
  const n = asked.length; assert.equal((await lookTicket("acme", "l", path)).trouble, "login"); await assert.rejects(setStatus("acme", "l", path, "ENG-43", stateId("Done")), { status: 403 }); assert.equal(asked.length, n, "it is not asked again and again");
  assert.equal(linksOf("acme")![0].state, "login"); servers.acme = [LINEAR]; assert.equal((await later(200_000, () => lookTicket("acme", "l", path, { fresh: true }))).trouble, "");
});

test("a ticket: after too many requests the service is left alone for a minute", async () => {
  await connect("private"); /* the clock of this test runs ahead, so the other tests use the other profile */ const path = start(user("ENG-51")); await lookTicket("private", "b", path); say = () => no("Rate limit exceeded");
  let look = await later(61_000, () => lookTicket("private", "b", path)); assert.deepEqual([look.trouble, look.ticket?.id, look.problem], ["busy", "ENG-51", "Linear got too many requests. Try again in a minute."]);
  say = null; const n = asked.length; look = await later(90_000, () => lookTicket("private", "b", path)); assert.equal(look.trouble, "busy"); assert.equal(asked.length, n);
  look = await later(130_000, () => lookTicket("private", "b", path)); assert.deepEqual([look.trouble, asked.length], ["", n + 1]);
});

test("a ticket of another workspace is not asked for: the same number can be another ticket there", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user(url("ENG-1", "other"))), n = asked.length, look = await lookTicket("acme", "w", path);
  assert.deepEqual([look.main?.url, look.ticket, look.problem], ["https://linear.app/other/issue/ENG-1", null, "This ticket is in other. Claude is connected to shop."]);
  assert.equal((await lookTicket("acme", "w", start(user(page("SHOP-1", "other.atlassian.net"))))).problem, "This ticket is in other.atlassian.net. Claude is connected to acme.atlassian.net.");
  assert.deepEqual((await listTickets("acme", path)).list, [{ id: "ENG-1", count: 1, title: "", status: null }]); assert.equal(asked.length, n);
  await connect("acme", JIRA); const none = await lookTicket("acme", "w", path); assert.deepEqual([none.set, none.problem, none.main?.service], [false, "", "Linear"], "Jira alone does not help");
});

test("the list to choose from: the most named first, from both services", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user("Hi"), says(url("ENG-9")), says(`${url("OPS-2")} ${url("OPS-2")}`), says(`${url("ENG-7")} ${url("OPS-2")} ${page("SHOP-3")}`)), n = asked.length;
  assert.deepEqual((await listTickets("acme", path)).list.map((t) => [t.id, t.count, t.title, t.status?.group]), [["OPS-2", 2, "Make the total right", "doing"], ["SHOP-3", 1, "The basket is empty", "doing"], ["ENG-7", 1, "Make the total right", "doing"], ["ENG-9", 1, "", undefined]]); assert.equal(asked.length, n + 2);
  const many = await listTickets("acme", start(user(Array.from({ length: 25 }, (_, i) => url(`ENG-${i + 10}`)).join(" ")))); assert.deepEqual([many.list.length, many.list.every((t) => t.title), many.more, many.problem], [20, true, 5, ""], "Linear takes 10 at a time");
  say = (a) => (a.on === "linear" ? down() : undefined); const cut = await listTickets("acme", start(user(`${url("ENG-60")} ${page("SHOP-4")}`))); say = null; assert.deepEqual([cut.list.map((t) => t.title), cut.problem], [["The basket is empty", ""], "Linear did not answer."], "one that fails does not take the other along");
  await assert.rejects(chooseTicket("acme", "x", path, "ABC-1"), /Nothing in Linear and Jira starts with ABC/); await chooseTicket("acme", "x", path, "help-4"); assert.deepEqual(await main(path, "x"), ["HELP-4", "you", page("HELP-4")]);
});

/* ---------- disconnected in Hwee ---------- */
const OFF = join(process.env.DASHBOARD_STATE_DIR!, "tickets-off.json"), offs = () => JSON.parse(readFileSync(OFF, "utf8"));
test("disconnect: nothing goes to that service, and what Hwee read there is gone. The other one and the other profile stay", async () => {
  await connect("acme", LINEAR, JIRA); await connect("private", LINEAR, JIRA);
  const path = start(user("Fix it", "eng-7-total"), says(url("ENG-7"), "eng-7-total"), says(page("HELP-7"), "eng-7-total")), of = (more = {}) => lookTicket("acme", "off", path, more);
  const before = await of(); assert.ok(before.ticket && !before.off);
  const links = await connectTickets("acme", "Linear", false); assert.deepEqual(links!.map((l) => [l.service, l.state, l.where]), [["Linear", "off", []], ["Jira", "on", ["acme.atlassian.net"]], ["Bitbucket", "on", ["acme"]]]); assert.deepEqual(offs(), { acme: ["Linear"] });
  const n = asked.length, linear = () => asked.slice(n).filter((a) => a.p === "acme" && a.on === "linear").length;
  for (const more of [{}, { peek: true }, { fresh: true }]) { const t = await of(more); assert.deepEqual([t.main?.id, t.main?.url, t.off, t.set, t.ticket, t.problem], ["ENG-7", "https://linear.app/shop/issue/ENG-7", true, false, null, ""], "the number and its link stay: the conversation has them"); }
  await assert.rejects(setStatus("acme", "off", path, "ENG-7", stateId("Done")), /Linear is disconnected in this profile/); await assert.rejects(addComment("acme", "off", path, "ENG-7", "Hi", 0), (e: any) => e.status === 409 && /Settings, Connections/.test(e.message)); await assert.rejects(ask("acme", "Linear", "linear", "ListTeams", {}), /disconnected/);
  const list = await listTickets("acme", path); assert.deepEqual([list.list.map((t) => [t.id, Boolean(t.title)]), list.problem], [[["HELP-7", true], ["ENG-7", false]], ""]);
  await lookAgain("acme"); await later(25 * 3_600_000, () => of()); await wait(300); assert.equal(linear(), 0, "also after Look again and after a day"); assert.equal(linksOf("acme")![0].state, "off");
  assert.notEqual(linksOf("private")![0].state, "off", "the other profile has it"); assert.equal((await lookTicket("private", "off", path)).off, false);
  assert.deepEqual((await connectTickets("acme", "Linear", true))!.map((l) => [l.state, l.where]), [["on", ["shop"]], ["on", ["acme.atlassian.net"]], ["on", ["acme"]]]); assert.equal((await of()).ticket?.id, "ENG-7"); assert.deepEqual(offs(), {});
});

test("disconnect: the same letters in both then mean the other service, but a ticket that you chose stays where it is", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user("Do SHOP-7"));
  await chooseTicket("acme", "chosen", path, "HELP-7"); await connectTickets("acme", "Jira", false);
  const chosen = await lookTicket("acme", "chosen", path); assert.deepEqual([chosen.main?.service, chosen.off, chosen.ticket], ["Jira", true, null], "it is not a ticket of Linear now");
  assert.equal((await lookTicket("acme", "found", path)).main, null, "its letters are not known any more"); await assert.rejects(chooseTicket("acme", "other", path, "HELP-8"), /Nothing in Linear starts with HELP/);
  await connectTickets("acme", "Jira", true); assert.equal((await lookTicket("acme", "found", path)).ticket?.service, "Jira"); setTicket("chosen", null);
});

test("disconnect: with all of them off no Claude Code starts. A connection that comes back while Hwee looks counts", async () => {
  forgetTickets("acme"); servers.acme = [LINEAR, JIRA]; await connectTickets("acme", "Linear", false); await connectTickets("acme", "Jira", false); await connectTickets("acme", "Bitbucket", false); const n = starts, path = start(user("Do ENG-5"), says(url("ENG-5")));
  const t = await lookTicket("acme", "both", path); assert.deepEqual([t.off, t.wait, t.main?.id], [true, false, "ENG-5"], "also when nobody looked before"); await lookAgain("acme"); assert.equal(starts, n);
  await connectTickets("acme", "Jira", true); await connectTickets("acme", "Bitbucket", true); assert.equal(starts, n + 2, "each looks once"); slow = 100; const runs = lookAgain("acme"); await wait(20); const links = await connectTickets("acme", "Linear", true); slow = 0; await runs;
  assert.deepEqual(links!.map((l) => l.state), ["on", "on", "on"]); for (const [s, on] of [["GitHub", true], ["constructor", false], ["Jira", "no"], [undefined, true]]) await assert.rejects(connectTickets("acme", s, on), (e: any) => e.status === 400);
  await connectTickets("acme", "Jira", false); forgetTickets("acme"); assert.deepEqual(offs(), {}, "a new profile with this name starts with all of it"); await connect("acme", LINEAR, JIRA);
});

test("a profile that goes takes its tickets along", async () => {
  await connect(); const path = start(user(url("ENG-71"))); assert.ok((await lookTicket("acme", "r", path)).ticket); forgetTickets("acme"); assert.equal(saved().acme, undefined);
  servers.acme = []; const look = await lookTicket("acme", "r", path); assert.deepEqual([look.set, look.ticket, look.main?.id], [false, null, "ENG-71"]); await connect(); assert.equal((await lookTicket("acme", "r", path, { peek: true })).ticket, null);
});

/* ---------- changes ---------- */
const writes = () => asked.filter((a) => WRITES.includes(a.tool)), isWrite = (a: Ask) => WRITES.includes(a.tool);

test("a new status in Linear: only one of the team, and it shows at once everywhere", async () => {
  await connect(); const path = start(user(url("ENG-81"))), t = (await lookTicket("acme", "m1", path)).ticket!, n = writes().length;
  assert.deepEqual([t.statusId, t.statuses.map((s) => s.name)], [stateId("In Review"), ["Backlog", "In Progress", "In Review", "Done"]], "in the order of Linear, without triage and duplicate"); await listTickets("acme", path);
  const look = await setStatus("acme", "m1", path, "ENG-81", stateId("Done")); assert.deepEqual([look.ticket?.status, look.ticket?.statusId, look.problem], [{ name: "Done", group: "done" }, stateId("Done"), ""]);
  assert.deepEqual(writes().slice(n).map((w) => [w.on, w.tool, w.args]), [["linear", "UpdateIssue", { issue: { id: refOf("ENG-81") }, state: { id: stateId("Done") } }]]);
  const count = asked.length; assert.equal((await lookTicket("acme", "m1", path, { fresh: true })).ticket?.status.name, "Done"); assert.equal(asked.length, count); await listTickets("acme", path); assert.equal(asked.length, count + 1, "the list asks again");
  await setStatus("acme", "m1", path, "ENG-81", stateId("Done")); assert.equal(writes().length, n + 1, "the same status sends nothing");
});

test("a new status in Jira: the step to it goes out", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user("SHOP-81")), n = writes().length, look = await setStatus("acme", "m1", path, "SHOP-81", "31"); assert.deepEqual([look.ticket?.status, look.ticket?.statusId], [{ name: "Done", group: "done" }, "now"]);
  assert.deepEqual(writes().slice(n).map((w) => [w.on, w.tool, w.args]), [["claude_ai_Atlassian", "transitionJiraIssue", { cloudId: PLACES.cloud, issueIdOrKey: "SHOP-81", transition: { id: "31" } }]]); await setStatus("acme", "m1", path, "SHOP-81", "now"); assert.equal(writes().length, n + 1);
  say = (a) => (isWrite(a) ? no("Resolution is required.", 400) : undefined); await assert.rejects(setStatus("acme", "m1", path, "SHOP-81", "11"), { status: 422, message: "Jira says: Resolution is required." }); say = null; assert.equal((await lookTicket("acme", "m1", path)).ticket?.status.name, "Done");
});

test("changes that never leave this computer", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user("ENG-82")), other = start(user(url("ENG-82", "other"))), n = writes().length, no = (ask: Promise<unknown>, status: number) => assert.rejects(ask, { status });
  for (const status of ["s-made-up", stateId("Duplicate"), stateId("Triage"), "31", "", undefined, {}]) await no(setStatus("acme", "m2", path, "ENG-82", status), 409);
  for (const id of ["ENG-83", "", undefined]) { await no(setStatus("acme", "m2", path, id, stateId("Done")), 409); await no(addComment("acme", "m2", path, id, "Hi", 0), 409); }
  await no(addComment("acme", "m2", other, "ENG-82", "Hi", 0), 409); await no(setStatus("acme", "m2", null, "ENG-82", stateId("Done")), 409);
  for (const text of ["", "  \n", undefined, 5, "x".repeat(20_001)]) await no(addComment("acme", "m2", path, "ENG-82", text, 0), 400);
  for (const tried of ["", undefined, -1, NaN, null]) await no(addComment("acme", "m2", path, "ENG-82", "Hi", tried), 400);
  assert.equal(writes().length, n);
});

test("a comment: it is in the ticket. A customer of a service desk does not get it", async () => {
  await connect("acme", LINEAR, JIRA); const n = writes().length, look = await addComment("acme", "m3", start(user("ENG-84")), "ENG-84", "  It **works** now. ", 0), last = look.ticket!.talk.at(-1)!; assert.deepEqual([last.who, last.text], ["dev-one", "It **works** now."]);
  await addComment("acme", "m3", start(user("SHOP-84")), "SHOP-84", "Hi", 0); const desk = await addComment("acme", "m3", start(user("HELP-84")), "HELP-84", "Hi", 0); assert.equal(desk.ticket?.desk, true); assert.equal(world.talk["HELP-84"][0].internal, true);
  assert.deepEqual(writes().slice(n).map((w) => w.args), [{ body: "It **works** now.", target: { type: "Issue", id: refOf("ENG-84") } }, { cloudId: PLACES.cloud, issueIdOrKey: "SHOP-84", commentBody: "Hi" }, { cloudId: PLACES.cloud, issueIdOrKey: "HELP-84", commentBody: "Hi", jsmCommentType: "internalNote" }]);
});

for (const [service, id, doing] of [["Linear", "ENG-85", stateId("In Progress")], ["Jira", "SHOP-85", "21"]] as const) test(`the answer of ${service} gets lost: Hwee looks if the change is there, and never sends it twice`, async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user(id)), text = `Made, see ${url("ENG-7")} <b>now</b> & "so"`, count = () => world.talk[id].filter((c) => c.text.startsWith("Made")).length, send = (words: string, tried: number) => addComment("acme", "m4", path, id, words, tried); await lookTicket("acme", "m4", path); let n = writes().length; world.lose = true;
  try { assert.match((await send(text, 0)).ticket!.talk.at(-1)!.text, /^Made/); assert.equal(writes().length, n + 1); assert.equal((await setStatus("acme", "m4", path, id, doing)).ticket!.status.name, "In Progress"); assert.equal(writes().length, n + 2); } finally { world.lose = false; }
  // The first answer got lost on the way to this device, or everything was down: the second try looks first.
  n = writes().length; assert.equal((await send(text, Date.now() - 60_000)).ticket!.talk.filter((c) => c.text.startsWith("Made")).length, 1); assert.deepEqual([writes().length, count()], [n, 1], "nothing goes out");
  assert.equal((await send(text, 0)).ticket!.talk.filter((c) => c.text.startsWith("Made")).length, 2, "but you can write the same words again"); assert.equal(count(), 2);
  await send(text, Date.now() + 60 * 60_000); assert.equal(count(), 3, "an old one with the same words does not count");
  n = writes().length; say = (a) => (isWrite(a) ? down() : undefined); await assert.rejects(send("Not made", 0), { status: 502, message: `${service} did not answer.` }); await assert.rejects(send(text, 0), { status: 502 }, "the same words from before are not this comment"); await assert.rejects(setStatus("acme", "m4", path, id, (await lookTicket("acme", "m4", path)).ticket!.statuses[0].id), { status: 502 }); assert.equal(writes().length, n + 3);
  say = () => down(); await assert.rejects(send("Who knows", 0), /does not know if this is saved/); n = writes().length; await assert.rejects(send("Who knows", Date.now()), { status: 502 }); assert.equal(writes().length, n, "a second try that cannot look sends nothing"); say = null;
  assert.equal((await lookTicket("acme", "m4", path)).ticket!.status.name, "In Progress", "a failed change leaves the ticket as it was");
});

test("Jira sends all comments as HTML when one of them has a table or a picture: Hwee still finds its own one", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user("SHOP-89")), text = 'Say "so" & see [the page](https://shop.example/a?b=1&c=2), it\'s **done** in `<div>`'; await lookTicket("acme", "m9", path); const n = writes().length;
  say = (a) => (a.tool === "listJiraIssueComments" ? { data: { total: 1, isLast: true, appliedContentFormat: "html", comments: [{ id: "7", author: { displayName: "dev-one" }, created: new Date().toISOString(), body: "<p>Say &quot;so&quot; &amp; see <a href=\"https://shop.example/a?b=1&amp;c=2\" data-card-appearance=\"inline\">the page</a>, it&#039;s <strong>done</strong> in <code>&lt;div&gt;</code></p>" }] } } : undefined);
  try { await addComment("acme", "m9", path, "SHOP-89", text, Date.now() - 1_000); assert.equal(writes().length, n, "it is there already, so nothing goes out"); await addComment("acme", "m9", path, "SHOP-89", "Another one", Date.now() - 1_000); assert.equal(writes().length, n + 1); } finally { say = null; }
});

test("a service that shows a change only later: you see it at once", async () => {
  await connect("acme", LINEAR, JIRA); const path = start(user("SHOP-88")); await lookTicket("acme", "m7", path); world.late = true;
  try { assert.equal((await setStatus("acme", "m7", path, "SHOP-88", "31")).ticket!.status.name, "Done"); const said = (await addComment("acme", "m7", path, "SHOP-88", "Hi", 0)).ticket!.talk.at(-1)!; assert.deepEqual([said.who, said.text], ["you", "Hi"]); } finally { world.late = false; }
});

test("a change that is refused: the reason is clear, and the ticket stays", async () => {
  await connect(); const path = start(user("ENG-86")); await lookTicket("acme", "m5", path); const tries = async (e: Error, status: number, message: RegExp) => { say = (a) => (isWrite(a) ? e : undefined); await assert.rejects(setStatus("acme", "m5", path, "ENG-86", stateId("Done")), (x: any) => x.status === status && message.test(x.message)); say = null; };
  await tries(no("Forbidden"), 422, /does not let you do this/); await tries(no("x", 403), 422, /does not let you/); await tries(no("Add an estimate first."), 422, /^Linear says: Add an estimate first\.$/); await tries(no("no such state", 404), 404, /no such ticket/);
  const look = await lookTicket("acme", "m5", path); assert.deepEqual([look.ticket?.status.name, look.trouble], ["In Review", ""], "it can still be read");
});

test("two changes at the same time go one after the other, so the last answer is the newest", async () => {
  await connect(); const path = start(user("ENG-87")); await lookTicket("acme", "m6", path); const n = writes().length; slow = 40;
  const first = setStatus("acme", "m6", path, "ENG-87", stateId("In Progress")); await wait(5); slow = 0; const second = addComment("acme", "m6", path, "ENG-87", "Hi", 0), wrong = assert.rejects(setStatus("acme", "m6", path, "ENG-87", "s-made-up"), { status: 409 }), third = setStatus("acme", "m6", path, "ENG-87", stateId("Done"));
  assert.equal((await first).ticket!.status.name, "In Progress"); assert.equal((await second).ticket!.status.name, "In Progress"); await wrong; const last = (await third).ticket!; assert.deepEqual([last.status.name, last.talk.at(-1)!.text], ["Done", "Hi"], "one that fails does not hold up the next");
  assert.deepEqual(writes().slice(n).map((w) => w.tool), ["UpdateIssue", "PostComment", "UpdateIssue"]); assert.equal((await lookTicket("acme", "m6", path, { peek: true })).ticket!.status.name, "Done");
});

test("kept answers: the oldest go first, and a key that goes while it is asked leaves nothing behind", async () => {
  const keep = new Keep<number>(2); for (const n of [1, 2, 3]) await keep.get(`k${n}`, async () => n);
  assert.deepEqual([1, 2, 3].map((n) => keep.peek(`k${n}`).value), [undefined, 2, 3]);
  const asks = keep.get("k9", async () => { await wait(20); return 9; }); keep.drop("k"); await asks; assert.equal(keep.peek("k9").value, undefined);
});

test("a pull request: when GitHub fails, the last answer stays", async () => {
  const link = { on: "github" as const, repo: "me/shop", number: 7 }; writeFileSync(off, "");
  const none = await readPr(link); assert.deepEqual([none.title, none.error, none.old], ["Pull request #7", "no network", undefined]);
  rmSync(off); const good = await readPr(link); assert.deepEqual([good.title, good.error, good.old], ["Search page", undefined, undefined], "an error does not count for a minute");
  writeFileSync(off, ""); const old = await later(61_000, () => readPr(link)); assert.deepEqual([old.title, old.error, old.old?.why, typeof old.old?.at], ["Search page", undefined, "no network", "number"]);
});

test("kept answers: what comes with a change stays, also when an older request ends later", async () => {
  const keep = new Keep<string>(5), old = keep.get("k", async () => { await wait(20); return "old"; }); keep.put("k", "new"); await old; assert.equal(keep.peek("k").value, "new");
});
