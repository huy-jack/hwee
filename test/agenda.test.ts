import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join, tmpdir } from "../src/path.ts";
import { after, test } from "node:test";
import { mkdtempSync, program } from "../scripts/temp.ts";
import type { Listed } from "../src/asking.ts";
import { keyOf, levelOf, rowsOf, stateOf, type Facts, type PrFact, type SessionFact, type TicketFact } from "../src/agenda-rules.ts";

// A made-up program of GitHub: it answers what the file beside it says, or fails when that file says so.
const bin = mkdtempSync(join(tmpdir(), "agenda-gh-")), answer = join(bin, "answer.json"), calls = join(bin, "calls"), asked = () => (existsSync(calls) ? readFileSync(calls, "utf8").length : 0);
program(join(bin, "gh"), `#!/bin/sh\nprintf x >> "${calls}"\nif grep -q '^fail' "${answer}"; then echo "GitHub is down" >&2; exit 1; fi\ncat "${answer}"\n`);
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;
// No Claude Code starts here: the made-up one is connected to nothing, so the list asks Linear and Jira nothing.
const { endHelpers, startWith } = await import("../src/connect.ts");
startWith(async () => ({ over: new Promise(() => {}), close: () => {}, servers: async () => [{ name: "claude.ai Mail", host: "mail.example.com", status: "connected" as const, account: true, tools: null }], call: async () => { throw new Error("nothing to ask"); } }));
after(() => endHelpers());
const { addOwn, agendaOf, attach, carryAgenda, forgetAgenda, isKey, isOn, linkRow, lookAgenda, moveAgenda, pickOwner, removeOwn, setFirst, setLevel, showAgenda, shows, undoOwn } = await import("../src/agenda.ts"), { toYours } = await import("../src/work.ts");

const NOW = Date.parse("2026-12-23T10:00:00Z"), DAY = 86_400_000, S1 = "00000000-0000-4000-8000-000000000001", S2 = "00000000-0000-4000-8000-000000000002", S3 = "00000000-0000-4000-8000-000000000003";
const link = (number: number, repo = "acme/shop") => ({ on: "github" as const, repo, number });
const pr = (number: number, more: Partial<PrFact> = {}): PrFact => ({ link: link(number), title: `Pull ${number}`, url: `https://github.com/acme/shop/pull/${number}`, author: "me", mine: true, asked: false, state: "open", review: "none", conflict: false, checks: "good", at: NOW - number, ...more });
const session = (id: string, more: Partial<SessionFact> = {}): SessionFact => ({ id, profile: "acme", title: "A session", cwd: "/home/me/dev/shop", status: "idle", asks: false, question: "", pulls: [], ticket: "", at: NOW, ...more });
const ticket = (id: string, more: Partial<TicketFact> = {}): TicketFact => ({ id, title: `Ticket ${id}`, url: `https://linear.app/shop/issue/${id}`, status: "Todo", group: "todo", level: 2, priority: "Medium", mine: true, person: "me", changed: NOW - DAY, ...more });
const facts = (more: Partial<Facts>): Facts => ({ own: [], prs: [], issues: [], tickets: [], sessions: [], first: [], links: {}, now: NOW, ...more });
const one = (more: Partial<Facts>) => { const [row, ...rest] = rowsOf(facts(more)); assert.equal(rest.length, 0, "one row"); return row; };
const said = (more: Partial<Facts>) => { const { group, step, lead, why } = one(more); return [group, step, lead, why]; };

test("a pull request of yours: who has to act, and why", () => {
  const cases: [Partial<PrFact>, string, string, string, string][] = [
    [{ review: "approved" }, "move", "ready", "Ready to merge", "#7 is approved, all checks passed"],
    [{ review: "approved", checks: "none" }, "move", "ready", "Ready to merge", "#7 is approved"],
    [{ checks: "bad", review: "approved" }, "move", "failed", "Checks failed", "#7 cannot merge before they pass"],
    [{ review: "changes" }, "move", "changes", "Changes asked", "A reviewer wants changes in #7"],
    [{ conflict: true, review: "approved" }, "move", "conflict", "Conflict", "#7 does not fit on its base branch any more"],
    [{ mine: false, asked: true, author: "dev-one" }, "move", "review", "Review asked", "dev-one asks your review of #7"],
    [{}, "wait", "waits", "Waits for a review", "#7 is open, all checks passed"],
    [{ checks: "wait" }, "wait", "running", "Checks run", "#7 waits for them and for a review"],
    [{ checks: "wait", review: "approved" }, "wait", "running", "Checks run", "#7 is approved"],
    [{ state: "draft", review: "approved" }, "wait", "draft", "Draft", "#7 is not ready for a review yet"],
  ];
  for (const [more, ...want] of cases) assert.deepEqual(said({ prs: [pr(7, more)] }), want, JSON.stringify(more));
  assert.deepEqual(rowsOf(facts({ prs: [pr(7, { state: "merged" }), pr(8, { state: "closed" }), pr(9, { mine: false })] })), [], "one that ended, or that is not yours, has no row");
});
test("its session says more than the pull request", () => {
  const open = { prs: [pr(7, { checks: "bad" })] }, at = (more: Partial<SessionFact>) => ({ ...open, sessions: [session(S1, { pulls: [link(7)], ...more })] });
  assert.deepEqual(said(at({ status: "needs-you", asks: true })), ["move", "asks", "Claude asks you", "Its session waits for your answer"]);
  assert.deepEqual(said(at({ asks: true, question: "Shall I merge it?" })), ["move", "asks", "Claude asks you", "Shall I merge it?"]);
  assert.deepEqual(said(at({ status: "busy" })), ["wait", "works", "Claude works on it", "#7 is open"]);
  assert.deepEqual(said(at({})), ["move", "failed", "Checks failed", "#7 cannot merge before they pass"], "a session that finished leaves the word to the pull request");
  assert.deepEqual(said(at({ status: "stopped", asks: true })), ["move", "failed", "Checks failed", "#7 cannot merge before they pass"], "a closed session asks nothing");
  const row = one({ ...open, sessions: [session(S1, { pulls: [link(7)], at: NOW - 5 }), session(S2, { pulls: [link(7)] }), session("other", { pulls: [link(8)] })] });
  assert.deepEqual(row.session, { id: S2, profile: "acme", closed: false, more: 1 }, "the newest one, and how many more");
  assert.equal(row.folder, "/home/me/dev/shop", "Start proposes the folder of a session in the same repository");
});
test("a row of your own: from nothing to merged", () => {
  const own = [{ id: "a", text: "Fix the total\nIt is wrong with two discounts", at: NOW }], links = { [keyOf.own("a")]: S1 };
  const row = one({ own });
  assert.deepEqual([row.key, row.title, row.say, row.group, row.step, row.lead, row.session], ["own:a", "Fix the total", own[0].text, "new", "new", "", undefined]);
  assert.deepEqual(said({ own, links, sessions: [session(S1, { status: "busy" })] }), ["wait", "works", "Claude works on it", ""]);
  assert.deepEqual(said({ own, links, sessions: [session(S1)] }), ["move", "finished", "Claude finished", "Read its answer in the session"]);
  assert.equal(one({ own, links, sessions: [session(S1, { codex: true, asks: true })] }).lead, "Codex asks you");
  assert.equal(one({ own, links, sessions: [session(S1, { codex: true, status: "busy" })] }).lead, "Codex works on it");
  assert.equal(one({ own, links, sessions: [session(S1, { codex: true })] }).lead, "Codex finished");
  assert.equal(one({ own, links, sessions: [session(S1, { codex: true })] }).state, "Codex finished");
  assert.equal(one({ own, links, sessions: [session(S1, { codex: true, asks: true })] }).state, "Codex asks");
  assert.deepEqual(said({ own, links, sessions: [session(S1, { status: "stopped" })] }), ["new", "paused", "Paused", "Its session is under Earlier"]);
  const old = one({ own, links }); // older than the list of sessions
  assert.deepEqual([old.step, old.session], ["paused", { id: S1, profile: "", closed: true, more: 0 }], "a session that the list no longer has is still its session: no second Start");
  const withPull = (more: Partial<PrFact>) => said({ own, links, prs: [pr(7, more)], sessions: [session(S1, { pulls: [link(7)] })] });
  assert.deepEqual(withPull({}), ["wait", "waits", "Waits for a review", "#7 is open, all checks passed"]);
  assert.deepEqual(withPull({ state: "merged" }), ["move", "merged", "Merged", "#7 is merged. Remove this row when you are done"]);
  assert.deepEqual(withPull({ state: "closed" }), ["move", "finished", "Claude finished", "Read its answer in the session"], "a closed pull request says nothing");
  assert.equal(rowsOf(facts({ own, links, prs: [pr(7)], sessions: [session(S1, { pulls: [link(7)] })] })).length, 1, "its pull request has no row of its own");
  assert.equal(one({ own, links, prs: [pr(7, { state: "merged", at: NOW }), pr(8)], sessions: [session(S1, { pulls: [link(7), link(8)] })] }).step, "waits", "an open pull request counts before a merged one");
});
test("a ticket: its priority, and who has it", () => {
  assert.deepEqual(said({ tickets: [ticket("ENG-1")] }), ["new", "new", "", "Todo"]);
  assert.deepEqual(said({ tickets: [ticket("ENG-1", { level: 3, priority: "High" })] }), ["move", "urgent", "High priority, not started", "Todo"]);
  assert.deepEqual(said({ tickets: [ticket("ENG-1", { level: 4, priority: "Urgent", group: "doing", status: "In Progress" })] }), ["new", "new", "", "In Progress, no session yet"], "started outside Hwee is not urgent to start, and the row says that it has no session");
  assert.deepEqual(said({ tickets: [ticket("ENG-1", { mine: false, person: "dev-one", level: 3, priority: "High" })] }), ["wait", "theirs", "dev-one has it", "Todo, no change for 1 day"]);
  assert.deepEqual(said({ tickets: [ticket("ENG-1", { mine: false, person: "", changed: NOW - 3 * DAY })] }).slice(2), ["Somebody else has it", "Todo, no change for 3 days"]);
  assert.equal(said({ tickets: [ticket("ENG-1", { mine: false, changed: NOW - 1000 })] })[3], "Todo, no change today");
  assert.deepEqual(rowsOf(facts({ tickets: [ticket("ENG-1", { group: "done" }), ticket("ENG-2", { group: "dropped" })] })), [], "a ticket that ended leaves the list by itself");
  const worked = { tickets: [ticket("ENG-1", { group: "doing", status: "In Review" })], sessions: [session(S1, { ticket: "ENG-1", pulls: [link(7)] })] };
  assert.deepEqual(said({ ...worked, prs: [pr(7, { state: "merged" })] }), ["move", "merged", "Merged, ticket still open", "#7 is merged, and ENG-1 is still In Review"]);
  assert.deepEqual(said({ ...worked, prs: [pr(7, { review: "approved" })] }), ["move", "ready", "Ready to merge", "#7 is approved, all checks passed"]);
  assert.deepEqual(["Urgent", "highest", "High", "medium", "Low", "Lowest", "No priority", ""].map(levelOf), [4, 4, 3, 2, 1, 1, 0, 0]);
  // The names that teams give themselves in Jira, and the labels of GitHub.
  assert.deepEqual(["Blocker", "Critical", "1 - Critical", "P0", "Priority: P1", "prio/high", "Sev 2", "severity: critical", "p-2", "Normal", "Minor", "P3", "sev-4"].map(levelOf), [4, 4, 4, 4, 3, 3, 3, 4, 2, 2, 1, 1, 1]);
  assert.deepEqual(["bug", "low-hanging fruit", "Hoch", "S1", "priority", "good first issue"].map(levelOf), [0, 0, 0, 0, 0, 0], "a word that names no priority counts as none");
});
test("a priority on any row: yours first, then the ticket, then a label", () => {
  const prio = (more: Partial<Facts>) => { const r = one(more); return [r.level, r.priority, r.from, r.step]; };
  assert.deepEqual(prio({ tickets: [ticket("ENG-1", { level: 0, priority: "Hoch" })] }), [0, "Hoch", "ticket", "new"], "a word that Hwee does not know is shown as it is");
  assert.deepEqual(prio({ tickets: [ticket("ENG-1", { level: 4, priority: "Urgent" })], levels: { "ticket:ENG-1": 1 } }), [1, "Low", "you", "new"], "yours counts before Linear's, also for the step");
  assert.deepEqual(prio({ tickets: [ticket("ENG-1")], levels: { "ticket:ENG-1": 0 } }), [0, "", "you", "new"], "you can say none");
  assert.deepEqual(prio({ own: [{ id: "a", text: "Fix the total", at: NOW }], levels: { "own:a": 3 } }), [3, "High", "you", "urgent"], "a high row of your own that is not started is your move, as a ticket is");
  assert.deepEqual(prio({ prs: [pr(7, { labels: ["bug", "priority: high"] })] }), [3, "priority: high", "label", "waits"]);
  assert.deepEqual(prio({ issues: [{ repo: "acme/shop", number: 3, title: "A bug", url: "https://github.com/acme/shop/issues/3", at: NOW, labels: ["P0", "P2"] }] }), [4, "P0", "label", "urgent"], "the highest label counts");
  assert.deepEqual(prio({ prs: [pr(7)] }), [0, "", "", "waits"], "no source: no priority");
  const order = rowsOf(facts({ own: [{ id: "a", text: "A", at: NOW }, { id: "b", text: "B", at: NOW - 1 }], levels: { "own:b": 2 } })).map((r) => r.key);
  assert.deepEqual(order, ["own:b", "own:a"], "your priority sorts the rows");
});
test("the state in a few words is the same with every service, and without one", () => {
  const state = (more: Partial<Facts>) => { const r = one(more); return [r.state, r.status]; };
  assert.deepEqual(state({ own: [{ id: "a", text: "Fix the total", at: NOW }] }), ["Not started", ""]);
  assert.deepEqual(state({ tickets: [ticket("OPS-7", { group: "doing", status: "Waiting for QA" })] }), ["Started", "Waiting for QA"], "a status that a team named itself says Started, and its own name stays for the detail");
  assert.deepEqual(state({ tickets: [ticket("OPS-7", { group: "todo", status: "Ready for dev" })] }), ["Not started", "Ready for dev"]);
  assert.deepEqual(state({ prs: [pr(7, { review: "approved" })] }), ["Ready to merge", ""]);
  assert.deepEqual(state({ prs: [pr(7, { checks: "bad" })] }), ["Checks failed", ""]);
  assert.deepEqual(state({ own: [{ id: "a", text: "Fix", at: NOW }], links: { "own:a": S1 }, sessions: [session(S1, { status: "busy" })] }), ["Working", ""]);
  const steps = ["asks", "review", "failed", "changes", "conflict", "ready", "merged", "ended", "finished", "urgent", "works", "running", "waits", "draft", "theirs", "paused", "new"] as const;
  for (const step of steps) assert.ok(stateOf(step).length > 0 && stateOf(step).length <= 16, `${step} has short words`);
  // Under Your move a row says why it is your move: never the words of a row that is simply not started.
  assert.deepEqual(state({ own: [{ id: "a", text: "Fix", at: NOW }], levels: { "own:a": 4 } }), ["Up next", ""], "an urgent row that nobody started");
  assert.deepEqual(state({ own: [{ id: "a", text: "Fix", at: NOW }], first: ["own:a"] }), ["Up next", ""], "a row that you put first");
  const rows = rowsOf(facts({ own: [{ id: "a", text: "A", at: NOW }, { id: "b", text: "B", at: NOW }], first: ["own:a"], levels: { "own:b": 3 }, tickets: [ticket("OPS-7", { group: "todo", level: 4, priority: "Urgent" })] }));
  for (const r of rows.filter((x) => x.group === "move")) assert.notEqual(r.state, stateOf("new"), `${r.key} says why it is your move`);
});
test("an issue that is yours", () => {
  const issues = [{ repo: "acme/shop", number: 3, title: "A bug", url: "https://github.com/acme/shop/issues/3", at: NOW }];
  const row = one({ issues });
  assert.deepEqual([row.key, row.ref, row.group, row.why, row.say], ["issue:acme/shop#3", "#3", "new", "Assigned to you", "Issue: A bug\nhttps://github.com/acme/shop/issues/3"]);
  assert.equal(one({ issues, links: { [row.key]: S1 }, sessions: [session(S1, { status: "busy" })] }).step, "works");
});
test("the order: the group, then what you put first, then the priority, then what blocks Claude, then what is nearest to its end", () => {
  const rows = rowsOf(facts({
    own: [{ id: "new", text: "New and not started", at: NOW }, { id: "asks", text: "Claude asks", at: NOW }, { id: "pinned", text: "Pinned, and not started", at: NOW }, { id: "pinned2", text: "Pinned later", at: NOW }],
    prs: [pr(1, { review: "approved" }), pr(2, { checks: "bad" }), pr(3), pr(4, { checks: "wait" })],
    tickets: [ticket("ENG-1", { level: 1, priority: "Low" }), ticket("ENG-2", { level: 3, priority: "High" }), ticket("ENG-3", { level: 4, priority: "Urgent" }), ticket("ENG-4", { level: 2, priority: "Medium", group: "doing" })],
    sessions: [session(S1, { asks: true })], links: { "own:asks": S1 }, first: ["own:pinned", "own:pinned2"],
  }));
  assert.deepEqual(rows.map((r) => `${r.group} ${r.key}`), [
    "move own:pinned", "move own:pinned2", // first, in the order you put them there
    "move ticket:ENG-3", "move ticket:ENG-2", // then the priority
    "move own:asks", "move pr:github:acme/shop#1", "move pr:github:acme/shop#2", // Claude waits, then ready to merge, then a failure
    "wait pr:github:acme/shop#3", "wait pr:github:acme/shop#4",
    "new ticket:ENG-4", "new ticket:ENG-1", "new own:new",
  ]);
  assert.deepEqual(rows.filter((r) => r.first).map((r) => [r.step, r.group]), [["new", "move"], ["new", "move"]], "a row you put first is your move, and keeps its reason");
});
test("each session is under one row: yours by hand, then Start, then what it names", () => {
  const own = [{ id: "a", text: "Fix the total", at: NOW }, { id: "b", text: "Call the bank", at: NOW }];
  const under = (more: Partial<Facts>) => Object.fromEntries(rowsOf(facts({ own, ...more })).map((r) => [r.key, (r.sessions ?? []).map((s) => s.id)]));
  // The ticket row shows the pull request of its session. A second session that names only that pull request is under the ticket too, and the pull request has no row.
  const work = { tickets: [ticket("ENG-1", { group: "doing" })], prs: [pr(7)], sessions: [session(S1, { ticket: "ENG-1", pulls: [link(7)] }), session(S2, { pulls: [link(7)], at: NOW - 5 })] };
  assert.deepEqual(under(work), { "own:a": [], "own:b": [], "ticket:ENG-1": [S1, S2] });
  assert.deepEqual(under({ ...work, links: { "own:a": S2 } }), { "own:a": [S2], "own:b": [], "ticket:ENG-1": [S1] }, "Start counts before what a session names");
  assert.deepEqual(under({ ...work, links: { "own:a": S2 }, hand: { [S2]: "own:b" } }), { "own:a": [], "own:b": [S2], "ticket:ENG-1": [S1] }, "your hand counts before Start");
  assert.equal(rowsOf(facts({ own, ...work, links: { "own:a": S2 }, hand: { [S2]: "own:b" } })).find((r) => r.key === "own:a")!.session, undefined, "the row that Start made it for does not lead to it any more");
  assert.deepEqual(under({ ...work, hand: { [S1]: "" } }), { "own:a": [], "own:b": [], "ticket:ENG-1": [], "pr:github:acme/shop#7": [S2] }, "under no row, by your choice: then nothing ties the pull request to the ticket");
  assert.deepEqual(under({ ...work, hand: { [S1]: "own:gone", [S2]: "ticket:ENG-9" } }), { "own:a": [], "own:b": [], "ticket:ENG-1": [S1, S2] }, "a place whose row is not here now is passed over");
  assert.deepEqual(under({ prs: [pr(7)], sessions: [session(S1, { pulls: [link(7)] })], hand: { [S1]: "pr:github:acme/shop#7" } })["pr:github:acme/shop#7"], [S1]);
  assert.deepEqual(under({ ...work, hand: { [S3]: "pr:github:acme/shop#7" }, sessions: [...work.sessions, session(S3)] })["ticket:ENG-1"], [S1, S3, S2], "put under a pull request that a ticket shows, it is under that ticket");
});
test("the session that asks says what the row is, and the open ones come first", () => {
  const row = one({ own: [{ id: "a", text: "Fix the total", at: NOW }], links: { "own:a": S1 }, sessions: [session(S1, { status: "stopped" }), session(S2, { at: NOW - 9 }), session(S3, { asks: true, question: "Which total?", at: NOW - 5 })], hand: { [S2]: "own:a", [S3]: "own:a" } });
  assert.deepEqual([row.step, row.why], ["asks", "Which total?"], "not the one that Start made, which is closed");
  assert.deepEqual(row.sessions, [{ id: S3, profile: "acme", closed: false }, { id: S2, profile: "acme", closed: false }, { id: S1, profile: "acme", closed: true }]);
  assert.deepEqual(row.session, { id: S3, profile: "acme", closed: false, more: 2 }, "a page from before 1.41 opens the one that asks");
});
test("a row whose work ended stays while a session of it is open", () => {
  const done = ticket("ENG-1", { group: "done", status: "" });
  assert.deepEqual(said({ tickets: [done], sessions: [session(S1, { ticket: "ENG-1" })] }), ["move", "ended", "ENG-1 left your list", "A session of it is still open"]);
  assert.deepEqual(said({ tickets: [{ ...done, status: "Done" }], sessions: [session(S1, { ticket: "ENG-1", asks: true })] }).slice(1, 3), ["asks", "Claude asks you"], "a question still comes first");
  assert.deepEqual(rowsOf(facts({ tickets: [done], sessions: [session(S1, { ticket: "ENG-1", status: "stopped" })] })), [], "with its sessions closed it leaves");
  const merged = { prs: [pr(7, { state: "merged" })], sessions: [session(S1, { pulls: [link(7)] })] };
  assert.deepEqual(rowsOf(facts(merged)), [], "a merged pull request has no row for what its session names");
  assert.deepEqual(said({ ...merged, hand: { [S1]: "pr:github:acme/shop#7" } }), ["move", "ended", "Merged", "#7 is merged, and a session of it is still open"], "one you put there yourself stays");
});

/* ---------- what is kept ---------- */
const listed = (id: string, more: Partial<Listed> = {}): Listed => ({ id, profile: "acme", title: "A session", cwd: "/home/me/dev/shop", control: "full", status: "idle", updatedAt: NOW, answeredAt: NOW, line: "", prs: [], ...more });
const keys = (p = "acme", sessions: Listed[] = []) => agendaOf(p, sessions, NOW).rows.map((r) => r.key), texts = (p = "acme") => agendaOf(p, [], NOW).rows.map((r) => r.title);
writeFileSync(answer, "fail"); // GitHub has no answer before its own test
const shown = (p: string, sessions: Listed[] = []) => { const { sources: _, ...rest } = agendaOf(p, sessions, NOW); return rest; };

test("your own rows: add, remove, undo, first", () => {
  assert.deepEqual(shown("acme"), { on: true, rows: [], undo: false });
  assert.ok(addOwn("acme", "  Fix the total  ")); assert.ok(addOwn("acme", "Fix the total"), "the same text is one row"); assert.ok(addOwn("acme", "Call the bank")); assert.ok(addOwn("private", "Only here"));
  assert.deepEqual([texts().sort(), texts("private")], [["Call the bank", "Fix the total"], ["Only here"]], "each profile has its own");
  const key = (title: string) => agendaOf("acme", [], NOW).rows.find((r) => r.title === title)!.key, a = key("Fix the total"), b = key("Call the bank"), id = (k: string) => k.slice(4);
  setFirst("acme", b, true); linkRow("acme", b, S1);
  assert.deepEqual(agendaOf("acme", [], NOW).rows.map((r) => [r.key, r.group, r.first, r.session?.id]), [[b, "move", true, S1], [a, "new", false, undefined]]);
  removeOwn("acme", id(b)); assert.deepEqual([keys(), agendaOf("acme", [], NOW).undo], [[a], true]);
  undoOwn("acme"); assert.deepEqual(agendaOf("acme", [], NOW).rows.map((r) => [r.key, r.first, r.session?.id]), [[b, true, S1], [a, false, undefined]], "back with its session and its place");
  undoOwn("acme"); assert.equal(keys().length, 2, "a second Undo brings nothing twice"); assert.equal(agendaOf("acme", [], NOW).undo, false);
  removeOwn("acme", "toString"); removeOwn("acme", "__proto__"); assert.equal(keys().length, 2);
  setFirst("acme", b, false); assert.equal(agendaOf("acme", [], NOW).rows.some((r) => r.first), false);
  for (let i = 0; i < 98; i++) assert.ok(addOwn("acme", `Row ${i}`)); assert.equal(addOwn("acme", "One too many"), "", "100 rows"); assert.equal(keys().length, 100);
  assert.equal(agendaOf("acme", [], NOW).rows.find((r) => r.key === a)!.say.length <= 2_000, true); assert.ok(addOwn("private", "x".repeat(5_000))); assert.equal(agendaOf("private", [], NOW).rows.at(-1)!.say.length <= 2_000, true);
});
test("a key from the page is checked", () => {
  for (const good of ["own:0a1b-2c", "pr:github:acme/shop#7", "issue:acme/shop.js#12", "ticket:ENG-12"]) assert.ok(isKey(good), good);
  for (const bad of ["", "own:", "x:1", "own:a b", "own:<b>", "__proto__", 7, null, `own:${"a".repeat(400)}`]) assert.equal(isKey(bad), false, String(bad).slice(0, 20));
});
test("the session of a row follows /clear and another profile, and a removed profile keeps nothing", () => {
  forgetAgenda("private"); assert.deepEqual(texts("private"), []);
  addOwn("private", "Write the report"); const [key] = keys("private"); linkRow("private", key, S1);
  moveAgenda(S1, S2); assert.equal(agendaOf("private", [], NOW).rows[0].session?.id, S2);
  carryAgenda({ id: S2 }, { id: S1 }); assert.equal(agendaOf("private", [], NOW).rows[0].session?.id, S1);
  assert.equal(agendaOf("private", [listed(S1, { profile: "private", status: "busy" })], NOW).rows[0].step, "works");
  forgetAgenda("private"); assert.deepEqual(shown("private"), { on: true, rows: [], undo: false });
});
test("by hand: attach, a second Start, a new row for a session, /clear", () => {
  forgetAgenda("private"); const p = "private", row = (k: string, sessions: Listed[]) => agendaOf(p, sessions, NOW).rows.find((r) => r.key === k)!;
  const a = addOwn(p, "Write the report")!, b = addOwn(p, "Send the report")!, open = [S1, S2, S3].map((id) => listed(id, { profile: p }));
  linkRow(p, a, S1); linkRow(p, a, S2);
  assert.deepEqual(row(a, open).sessions?.map((s) => s.id), [S1, S2], "the session that Start made before stays under the row");
  attach(p, S1, b); assert.deepEqual([row(a, open).sessions?.map((s) => s.id), row(b, open).sessions?.map((s) => s.id)], [[S2], [S1]]);
  attach(p, S2, ""); assert.deepEqual([row(a, open).sessions, row(a, open).session], [undefined, undefined], "under no row, and Start offers a new session again");
  assert.equal(addOwn(p, "A new task", S3), addOwn(p, "A new task"), "the same text is the same row");
  assert.deepEqual(row(addOwn(p, "A new task")!, open).sessions?.map((s) => s.id), [S3]);
  moveAgenda(S1, S2); assert.deepEqual(row(b, open).sessions?.map((s) => s.id), [S2], "after /clear the new id is where you put the old one");
  forgetAgenda(p);
});
test("off: no rows and no question to GitHub, and your own rows are kept", async () => {
  forgetAgenda("private"); addOwn("private", "Keep me"); showAgenda("private", false);
  assert.equal(isOn("private"), false); assert.deepEqual(agendaOf("private", [], NOW), { on: false, rows: [], sources: [], undo: false });
  await lookAgenda("acme"); const before = asked(); // one that still runs is over now
  await new Promise((r) => setTimeout(r, 50)); agendaOf("private", [], NOW + 10 * 60_000); await lookAgenda("private"); await new Promise((r) => setTimeout(r, 50)); assert.equal(asked(), before, "nothing asked GitHub");
  showAgenda("private", true); assert.deepEqual(texts("private"), ["Keep me"]);
});

/* ---------- GitHub ---------- */
const node = (number: number, more: object = {}, repo = "acme/shop") => ({ number, title: `Pull ${number}`, url: `https://github.com/${repo}/pull/${number}`, isDraft: false, updatedAt: "2026-12-23T09:00:00Z", reviewDecision: null, mergeable: "MERGEABLE", author: { login: "me" }, repository: { nameWithOwner: repo }, latestReviews: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] }, ...more });
const answers = (mine: unknown[], asked: object[] = [], issues: object[] = []) => ({ data: { viewer: { login: "me" }, mine: { nodes: mine }, asked: { nodes: asked }, issues: { nodes: issues } } });
test("what GitHub says becomes facts", () => {
  const { login, prs, issues } = toYours(answers([node(1, { reviewDecision: "APPROVED" }), node(2, { latestReviews: { nodes: [{ state: "APPROVED" }] } }), node(3, { reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING", isDraft: true, commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }), node(4, { reviewDecision: "REVIEW_REQUIRED", latestReviews: { nodes: [{ state: "APPROVED" }] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] } }), { url: "https://example.com/x" }, null],
    [node(9, { author: { login: "dev-one" }, commits: { nodes: [{ commit: { statusCheckRollup: { state: "PENDING" } } }] } })], [{ number: 3, title: "A bug", url: "https://github.com/acme/shop/issues/3", updatedAt: "2026-12-23T09:00:00Z", repository: { nameWithOwner: "acme/shop" } }, {}]).data);
  assert.equal(login, "me");
  assert.deepEqual(prs.map((p) => [p.link.number, p.mine, p.asked, p.state, p.review, p.conflict, p.checks]), [[1, true, false, "open", "approved", false, "good"], [2, true, false, "open", "approved", false, "good"], [3, true, false, "draft", "changes", true, "none"], [4, true, false, "open", "none", false, "bad"], [9, false, true, "open", "none", false, "wait"]]);
  assert.deepEqual(issues, [{ repo: "acme/shop", number: 3, title: "A bug", url: "https://github.com/acme/shop/issues/3", at: Date.parse("2026-12-23T09:00:00Z") }]);
  assert.deepEqual(toYours({}), { login: "", prs: [], issues: [] });
  const labelled = toYours(answers([node(1, { labels: { nodes: [{ name: "P1" }, { name: "bug" }] } })], [], [{ number: 3, title: "A bug", url: "https://github.com/acme/shop/issues/3", updatedAt: "2026-12-23T09:00:00Z", repository: { nameWithOwner: "acme/shop" }, labels: { nodes: [{ name: "urgent" }] } }]).data);
  assert.deepEqual([labelled.prs[0].labels, labelled.issues[0].labels], [["P1", "bug"], ["urgent"]], "the labels come with them");
});
test("rows from GitHub: kept while it fails, and each profile shows the owners of its own sessions", async () => {
  forgetAgenda("acme"); forgetAgenda("private"); await lookAgenda("acme"); // one that still runs has the old answer
  writeFileSync(answer, JSON.stringify(answers([node(1, { reviewDecision: "APPROVED" }), node(5, {}, "home/notes")], [node(9, { author: { login: "dev-one" } })], [{ number: 3, title: "A bug", url: "https://github.com/acme/shop/issues/3", updatedAt: "2026-12-23T09:00:00Z", repository: { nameWithOwner: "acme/shop" } }])));
  await lookAgenda("acme");
  const all = ["pr:github:acme/shop#1", "pr:github:acme/shop#9", "pr:github:home/notes#5", "issue:acme/shop#3"];
  assert.deepEqual([keys().sort(), keys("private").sort()], [[...all].sort(), [...all].sort()], "an owner that no profile knows shows in all of them");
  const now = agendaOf("acme", [listed(S1, { prs: [1] })], NOW); // a session names it by its number alone
  assert.deepEqual(now.rows.find((r) => r.key === all[0])!.session, { id: S1, profile: "acme", closed: false, more: 0 });
  assert.deepEqual([now.sources.length, now.sources[0].name, now.sources[0].problem, now.sources[0].at > 0], [1, "GitHub", "", true]);
  agendaOf("acme", [listed(S1, { pulls: [link(1)] })], NOW); agendaOf("private", [listed(S2, { profile: "private", pulls: [link(2, "Home/other")] })], NOW);
  assert.deepEqual([keys().sort(), keys("private")], [all.filter((k) => k.includes("acme/")).sort(), ["pr:github:home/notes#5"]], "now each profile has its part");
  writeFileSync(answer, "fail"); await new Promise((r) => setTimeout(r, 5_100)); await lookAgenda("acme"); // Reload counts after 5 seconds
  const { rows, sources } = agendaOf("acme", [], NOW);
  assert.deepEqual([rows.length, sources[0].problem], [3, "GitHub is down"], "the last good answer stays, with the reason");
});

test("each owner on GitHub shows in the profile that works most for it, and your choice counts first", () => {
  forgetAgenda("acme"); forgetAgenda("private");
  const work = (p: string, n: number, repo: string, at = NOW) => Array.from({ length: n }, (_, i) => listed(`00000000-0000-4000-8000-0000000001${p.length}${i}`.slice(0, 36), { profile: p, updatedAt: at, pulls: [link(1, repo)] }));
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [true, true], "an owner that no profile knows shows in all");
  agendaOf("acme", work("acme", 5, "shop/web", NOW + 1000), NOW); agendaOf("private", work("private", 2, "shop/web"), NOW);
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [true, false], "5 sessions beat 2");
  agendaOf("private", [...work("private", 5, "shop/web", NOW + 1000), listed(S3, { profile: "private", pulls: [], prs: [1] })], NOW);
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [true, true], "two that are equal both show it; a number alone counts for nothing");
  agendaOf("private", work("private", 9, "shop/web", NOW - 20 * DAY), NOW);
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [true, false], "a session older than 14 days counts for nothing, and the count is new each time");
  agendaOf("acme", work("acme", 1, "shop/web", NOW + 5000), NOW + 5000); agendaOf("acme", [], NOW + 30 * DAY); agendaOf("private", [], NOW + 30 * DAY);
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [true, false], "with no session any more, the one that worked there last keeps it");
  pickOwner("private", "shop", true);
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [true, true], "your choice counts before the count");
  pickOwner("acme", "shop", false);
  assert.deepEqual([shows("acme", "shop"), shows("private", "shop")], [false, true]);
  pickOwner("private", "shop", null);
  assert.equal(shows("private", "shop"), true, "the one that shows it said no, so the other one shows it: a row is never lost");
  forgetAgenda("acme"); forgetAgenda("private");
});
test("your priority for a row is kept, and goes with a row you remove", () => {
  forgetAgenda("private"); const p = "private", key = addOwn(p, "Write the report")!, row = () => agendaOf(p, [], NOW).rows[0];
  setLevel(p, key, 4); assert.deepEqual([row().level, row().priority, row().from, row().group], [4, "Urgent", "you", "move"]);
  removeOwn(p, key.slice(4)); undoOwn(p); assert.equal(row().level, 4, "Undo brings it back");
  setLevel(p, key, null); assert.deepEqual([row().level, row().from], [0, ""]);
  forgetAgenda(p);
});
