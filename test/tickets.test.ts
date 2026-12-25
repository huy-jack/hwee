import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

/** A made-up Linear. `say` is its next answer; without it, it answers like the real one. */
const KEY = "lin_api_made_up_key_0123456789", asked: { key: string; query: string; variables: any }[] = [];
let say: ((q: string) => { status?: number; headers?: Record<string, string>; body?: unknown; cut?: boolean } | undefined) | null = null, slow = 0;
const state = { name: "In Review", type: "started" };
const issue = (id: string, more: object = {}) => ({ identifier: id, url: `https://linear.app/shop/issue/${id}/make-the-total-right`, title: "Make the total right", description: "It is **wrong**.", priority: 2, priorityLabel: "High", updatedAt: "2026-12-22T09:00:00.000Z", state, assignee: { displayName: "dev-one" },
  attachments: { nodes: [{ title: "Fix the total", url: "https://github.com/me/shop/pull/42" }, { title: "A page", url: "https://example.com/pull/1x" }, { title: "Bad", url: "javascript:alert(1)//pull/1" }] },
  comments: { nodes: [{ body: "Second", createdAt: "2026-12-22T08:00:00.000Z", user: null, externalUser: null, botActor: { name: "GitHub", userDisplayName: null } }, { body: "First", createdAt: "2026-12-21T08:00:00.000Z", user: { displayName: "dev-two" }, externalUser: null, botActor: null }], pageInfo: { hasNextPage: true } }, ...more });
const read = async (req: IncomingMessage) => { let text = ""; for await (const part of req) text += part; return JSON.parse(text); };
const linear = createServer(async (req, res) => {
  const { query, variables } = await read(req); asked.push({ key: String(req.headers.authorization), query, variables });
  if (slow) await wait(slow);
  const own = say?.(query);
  if (own?.cut) return void res.destroy();
  const data = query.includes("viewer") ? { viewer: { displayName: "dev-one" }, organization: { name: "The shop", urlKey: "Shop" }, teams: { nodes: [{ key: "ENG" }, { key: "OPS" }] } }
    : query.includes("issue(") ? { issue: issue(variables.id) } : { issues: { nodes: variables.filter.or.flatMap((f: any) => f.number.in.map((n: number) => ({ identifier: `${f.team.key.eq}-${n}`, title: `Ticket ${n}`, state }))).filter((n: any) => n.identifier !== "ENG-9") } };
  res.writeHead(own?.status ?? 200, { "content-type": "application/json", ...own?.headers }).end(JSON.stringify(own?.body ?? { data }));
});
await new Promise<void>((r) => linear.listen(0, "127.0.0.1", r));
after(() => linear.close());
process.env.DASHBOARD_LINEAR_API = `http://127.0.0.1:${(linear.address() as AddressInfo).port}/graphql`;
// A made-up GitHub program: it fails while the file "down" is there.
const dir = mkdtempSync(join(tmpdir(), "tickets-")), down = join(dir, "down");
writeFileSync(join(dir, "gh"), `#!/bin/sh\nif [ -e "${down}" ]; then echo "no network" >&2; exit 1; fi\necho '{"title":"Search page","url":"https://github.com/me/shop/pull/7","state":"OPEN"}'\n`); chmodSync(join(dir, "gh"), 0o755);
process.env.PATH = `${dir}${delimiter}${process.env.PATH}`;

const { chooseTicket, findMain, keyState, listTickets, lookTicket, removeKey, setKey } = await import("../src/tickets.ts");
const { linksIn, readTicket } = await import("../src/linear.ts");
const { Keep } = await import("../src/keep.ts");
const { moveMarks, setTicket, ticketOf } = await import("../src/marks.ts");
const { readPr } = await import("../src/work.ts");
const { rmSync } = await import("node:fs");

let file = 0;
const line = (l: object) => `${JSON.stringify(l)}\n`;
const start = (...lines: object[]) => { const path = join(dir, `${++file}.jsonl`); writeFileSync(path, lines.map(line).join("")); return path; };
const says = (text: string, gitBranch = "main") => ({ type: "assistant", gitBranch, message: { content: [{ type: "text", text }] } });
const user = (content: unknown, gitBranch = "main") => ({ type: "user", uuid: "u", gitBranch, message: { content } });
const url = (id: string, space = "shop") => `https://linear.app/${space}/issue/${id}/some-words`;
const main = async (path: string | null, session = "s") => { const { main } = await lookTicket("acme", session, path, { peek: true }); return main && [main.id, main.why, main.url]; };
/** How long the last answers count is tested with a clock that the test moves. */
async function later<T>(ms: number, then: () => Promise<T>): Promise<T> { const real = Date.now, at = real() + ms; Date.now = () => at; try { return await then(); } finally { Date.now = real; } }

test("an address: only whole numbers of tickets, in any case", () => {
  assert.deepEqual(linksIn(`see ${url("eng-12")}, (${url("OPS-3", "Shop")}) https://linear.app/shop/issue/ENG-4. https://linear.app/shop/issue/ENG-5abc linear.app/shop/project/ENG-6 https://linear.app/shop/issue/ENG-123456789`),
    [{ id: "ENG-12", space: "shop" }, { id: "OPS-3", space: "shop" }, { id: "ENG-4", space: "shop" }]);
});

test("the ticket of a session without a key: branch, first message, the only one", async () => {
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
  assert.equal(findMain({ named: new Map(), branches: new Set(["release-2026", "xeng-5", "eng-5a", "eng-"]), first: "peng-7 eng-7th" }, ["ENG"], "", null), null);
  assert.deepEqual(findMain({ named: new Map(), branches: new Set(["eng-5-a", "main"]), first: "ENG-7" }, ["ENG"], "shop", null), { id: "ENG-5", space: "shop", why: "branch" }, "main does not take it away");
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

test("the key: asked first, saved only when it works, and never shown", async () => {
  const words: string[] = [], real = console.error; console.error = (...x) => void words.push(x.map((e) => (e instanceof Error ? `${e.stack}` : JSON.stringify(e))).join());
  try {
    assert.deepEqual(keyState("acme"), { set: false, name: "", who: "" });
    for (const key of ["", 5, "short", `${KEY}\nx: y`]) if (key !== "") await assert.rejects(setKey("acme", key), { status: 400 });
    assert.equal(asked.length, 0, "what is no key does not go out");
    say = () => ({ status: 401, body: { errors: [{ message: `Authentication required for ${KEY}`, extensions: { code: "AUTHENTICATION_ERROR" } }] } });
    await assert.rejects(setKey("acme", KEY), (e: any) => e.status === 400 && e.message === "Linear does not accept this key." && !e.message.includes(KEY));
    say = () => ({ cut: true }); await assert.rejects(setKey("acme", KEY), { status: 502, message: "Linear did not answer." });
    assert.equal(keyState("acme").set, false); say = null;
    const saved = await setKey("acme", ` ${KEY} `); assert.deepEqual(saved, { set: true, name: "The shop", who: "dev-one" }); assert.equal(asked.at(-1)!.key, KEY);
    assert.equal(keyState("private").set, false, "each profile has its own");
    const path = join(process.env.DASHBOARD_STATE_DIR!, "linear.json"); assert.equal(statSync(path).mode & 0o777, 0o600);
    const page = JSON.stringify([saved, keyState("acme"), await lookTicket("acme", "k", start(user("ENG-1"))), await listTickets("acme", start(user(url("ENG-1"))))]);
    assert.ok(!page.includes(KEY)); assert.ok(readFileSync(path, "utf8").includes(KEY)); assert.ok(!words.join().includes(KEY));
  } finally { console.error = real; say = null; }
});

test("a ticket: what the page gets", async () => {
  const look = await lookTicket("acme", "t1", start(user("Please do ENG-21"))), t = look.ticket!;
  assert.deepEqual([look.main, look.problem, t.id, t.status, t.priority, t.person, t.older], [{ id: "ENG-21", url: "https://linear.app/shop/issue/ENG-21", why: "message" }, "", "ENG-21", { name: "In Review", group: "doing" }, "High", "dev-one", true]);
  assert.deepEqual(t.pulls, [{ title: "Fix the total", url: "https://github.com/me/shop/pull/42" }], "only pull requests, and no script");
  assert.deepEqual(t.talk.map((c) => [c.who, c.text]), [["dev-two", "First"], ["GitHub", "Second"]], "the oldest first");
  const groups: string[] = [];
  for (const type of ["triage", "backlog", "unstarted", "started", "completed", "canceled", "duplicate", "new-one"]) { say = () => ({ body: { data: { issue: issue("ENG-1", { url: "javascript:x", assignee: null, priority: 0, state: { name: type, type } }) } } }); const t = await readTicket("acme", "ENG-1"); groups.push([t.status.group, t.url, t.person, t.priority].join()); }
  say = null; assert.deepEqual(groups, ["todo,,,", "todo,,,", "todo,,,", "doing,,,", "done,,,", "dropped,,,", "dropped,,,", "todo,,,"]);
});

test("a ticket: Linear is asked once a minute, and once for two that ask together", async () => {
  const path = start(user("ENG-31")), n = asked.length, at = () => asked.length - n; slow = 40;
  assert.equal((await lookTicket("acme", "o", path, { peek: true })).ticket, null); assert.equal(at(), 0, "peek asks nobody");
  await Promise.all([lookTicket("acme", "o", path), lookTicket("acme", "o", path)]); slow = 0; assert.equal(at(), 1);
  await lookTicket("acme", "o", path); await lookTicket("acme", "o", path, { fresh: true }); assert.equal(at(), 1, "Reload waits 5 seconds too");
  assert.equal((await lookTicket("acme", "o", path, { peek: true })).ticket?.id, "ENG-31");
  await later(6_000, () => lookTicket("acme", "o", path)); assert.equal(at(), 1); await later(6_000, () => lookTicket("acme", "o", path, { fresh: true })); assert.equal(at(), 2);
  await later(70_000, () => lookTicket("acme", "o", path)); assert.equal(at(), 3);
});

test("a ticket: when Linear fails, the last answer stays and says how old it is", async () => {
  const path = start(user("ENG-41")), good = await lookTicket("acme", "f", path), look = () => later(120_000, () => lookTicket("acme", "f", path));
  say = () => ({ cut: true }); let now = await look(); assert.deepEqual([now.ticket?.id, now.at, now.problem, now.trouble], ["ENG-41", good.at, "Linear did not answer.", "down"]);
  say = () => ({ status: 200, body: { errors: [{ message: "Entity not found: Issue", extensions: { type: "invalid input" } }] } }); assert.equal((await look()).trouble, "gone");
  say = () => ({ status: 502, body: "<html>" }); assert.equal((await look()).trouble, "down");
  say = () => ({ body: { data: { issue: null } } }); assert.equal((await look()).ticket?.id, "ENG-41", "an odd answer does not break the page");
  say = () => ({ status: 401, body: {} }); now = await look(); assert.deepEqual([now.trouble, now.problem], ["key", "Linear does not accept this key any more."]);
  const other = await lookTicket("acme", "f", start(user("ENG-42"))); assert.deepEqual([other.ticket, other.at, other.trouble], [null, 0, "key"], "without an older answer there is none");
  say = null; assert.equal((await look()).problem, "");
});

test("a ticket: after too many requests Linear is left alone until it says", async () => {
  const path = start(user("ENG-51")), reset = Date.now() + 10 * 60_000; await lookTicket("acme", "b", path);
  say = () => ({ status: 400, headers: { "x-ratelimit-requests-reset": String(reset) }, body: { errors: [{ message: "Rate limit exceeded", extensions: { code: "RATELIMITED" } }] } });
  let look = await later(61_000, () => lookTicket("acme", "b", path)); assert.deepEqual([look.trouble, look.ticket?.id, look.problem], ["busy", "ENG-51", "Linear got too many requests. It answers again in 9 minutes."]);
  say = null; const n = asked.length; look = await later(122_000, () => lookTicket("acme", "b", path)); assert.equal(look.trouble, "busy"); assert.equal(asked.length, n);
  look = await later(11 * 60_000, () => lookTicket("acme", "b", path)); assert.deepEqual([look.trouble, asked.length], ["", n + 1]);
});

test("a ticket of another workspace is not asked for: the same number can be another ticket there", async () => {
  const path = start(user(url("ENG-1", "other"))), n = asked.length, look = await lookTicket("acme", "w", path);
  assert.deepEqual([look.main?.url, look.ticket, look.problem], ["https://linear.app/other/issue/ENG-1", null, "This ticket is in the workspace other. The key of this profile is for The shop."]);
  assert.deepEqual((await listTickets("acme", path)).list, [{ id: "ENG-1", count: 1, title: "", status: null }]); assert.equal(asked.length, n);
});

test("the list to choose from: the most named first, with one request", async () => {
  const path = start(user("Hi"), says(url("ENG-9")), says(`${url("OPS-2")} ${url("OPS-2")}`), says(`${url("ENG-7")} ${url("OPS-2")}`)), n = asked.length;
  assert.deepEqual((await listTickets("acme", path)).list.map((t) => [t.id, t.count, t.title, t.status?.group]), [["OPS-2", 2, "Ticket 2", "doing"], ["ENG-7", 1, "Ticket 7", "doing"], ["ENG-9", 1, "", undefined]]); assert.equal(asked.length, n + 1);
  const many = await listTickets("private", start(user(Array.from({ length: 25 }, (_, i) => url(`ENG-${i + 1}`)).join(" ")))); assert.deepEqual([many.list.length, many.more, many.problem], [20, 5, ""]);
  say = () => ({ cut: true }); const cut = await listTickets("acme", start(user(url("ENG-60")))); say = null; assert.deepEqual([cut.list[0].id, cut.problem], ["ENG-60", "Linear did not answer."]);
  await assert.rejects(chooseTicket("acme", "x", path, "ABC-1"), /knows no team ABC/);
});

test("a removed key takes its tickets along", async () => {
  const path = start(user(url("ENG-71"))); assert.ok((await lookTicket("acme", "r", path)).ticket);
  removeKey("acme"); const look = await lookTicket("acme", "r", path); assert.deepEqual([look.set, look.ticket, look.main?.id], [false, null, "ENG-71"]);
  assert.ok(!readFileSync(join(process.env.DASHBOARD_STATE_DIR!, "linear.json"), "utf8").includes(KEY));
  await setKey("acme", KEY); assert.equal((await lookTicket("acme", "r", path, { peek: true })).ticket, null, "a new key starts empty"); assert.equal((await setKey("acme", " ")).set, false);
});

test("kept answers: the oldest go first, and a key that goes while it is asked leaves nothing behind", async () => {
  const keep = new Keep<number>(2); for (const n of [1, 2, 3]) await keep.get(`k${n}`, async () => n);
  assert.deepEqual([1, 2, 3].map((n) => keep.peek(`k${n}`).value), [undefined, 2, 3]);
  const asks = keep.get("k9", async () => { await wait(20); return 9; }); keep.drop("k"); await asks; assert.equal(keep.peek("k9").value, undefined);
});

test("a pull request: when GitHub fails, the last answer stays", async () => {
  const link = { repo: "me/shop", number: 7 }; writeFileSync(down, "");
  const none = await readPr(link); assert.deepEqual([none.title, none.error, none.old], ["Pull request #7", "no network", undefined]);
  rmSync(down); const good = await readPr(link); assert.deepEqual([good.title, good.error, good.old], ["Search page", undefined, undefined], "an error does not count for a minute");
  writeFileSync(down, ""); const old = await later(61_000, () => readPr(link)); assert.deepEqual([old.title, old.error, old.old?.why, typeof old.old?.at], ["Search page", undefined, "no network", "number"]);
});
