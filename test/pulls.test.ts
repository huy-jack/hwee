import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, tmpdir } from "../src/path.ts";
import { after, beforeEach, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { bucket, claude, type Ask } from "../scripts/made-up-tickets.ts";
import type { Listed } from "../src/asking.ts";
import type { Helper, Server } from "../src/connect.ts";

const dir = mkdtempSync(join(tmpdir(), "pulls-")), home = join(dir, "profile"), talks = join(home, "projects", "-shop"), state = process.env.DASHBOARD_STATE_DIR!;
mkdirSync(talks, { recursive: true });
writeFileSync(join(state, "profiles.json"), JSON.stringify({ profiles: [{ id: "acme", name: "Acme", dir: home, folders: [], colour: "pink" }, { id: "private", name: "Private", dir: join(dir, "other"), colour: "teal" }] }));

/** A made-up Claude Code, as in the tests of the tickets. */
const asked: (Ask & { p: string })[] = [];
let servers: Record<string, Server[]> = {}, starts = 0;
const ATLASSIAN: Server = { name: "claude.ai Atlassian", host: "mcp.atlassian.com", status: "connected", account: true, tools: null }, OTHER: Server = { ...ATLASSIAN, name: "claude.ai Mail", host: "mail.example.com" };
const { ask, endHelpers, startWith } = await import("../src/connect.ts");
startWith(async (p): Promise<Helper> => {
  starts++; let end = () => {}; const over = new Promise<void>((r) => { end = r; });
  return { over, close: end, servers: async () => [...(servers[p] ?? []), OTHER], call: async (tool, args: any) => { const [, on, name] = /^mcp__(.+)__(\w+)$/.exec(tool)!, a: Ask = { on, tool: name, args }; asked.push({ ...a, p }); return claude(a); } };
});
after(() => endHelpers());

const { addressesIn, linksIn, prLink } = await import("../src/prlinks.ts");
const { toFiles } = await import("../src/bitbucket.ts");
const { readPullFiles, readPulls, scansDone, withPulls } = await import("../src/pulls.ts");
const { connectTickets, forgetTickets, linksOf, lookAgain } = await import("../src/tickets.ts");

const web = (n: number | string, repo = "acme/shop") => `https://bitbucket.org/${repo}/pull-requests/${n}`, newOne = (branch: string, repo = "acme/shop") => `remote: Create pull request for ${branch}:\nremote:   https://bitbucket.org/${repo}/pull-requests/new?source=${encodeURIComponent(branch)}&t=1\n`;
let id = 0;
const line = (l: object) => `${JSON.stringify(l)}\n`;
/** A command and its answer. */
const ran = (command: string, output: unknown, name = "Bash", input: object = { command }) => { const t = `toolu_${++id}`; return line({ type: "assistant", message: { content: [{ type: "tool_use", id: t, name, input }] } }) + line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: t, content: output }] } }); };
const talk = (...parts: string[]) => { const path = join(dir, `${++id}.jsonl`); writeFileSync(path, parts.join("")); return path; };
const pushed = (n: number, repo?: string) => talk(ran("git push", `remote: View pull request for fix\nremote:   ${web(n, repo)}?t=1\n`));
const show = async (path: string, p = "acme", fresh = false) => (await readPulls(p, "s", path, fresh)).prs;
const names = async (path: string) => { const { links, pushed } = await linksIn(path); return [links.map((l) => l.number), pushed.map((b) => b.branch)]; };
async function later<T>(ms: number, then: () => Promise<T>): Promise<T> { const real = Date.now, at = real() + ms; Date.now = () => at; try { return await then(); } finally { Date.now = real; } }
const ops = (from: number) => asked.slice(from).map((a) => a.args.name ?? a.tool);
const clean = structuredClone(bucket);
beforeEach(async () => { Object.assign(bucket, structuredClone(clean)); forgetTickets("acme"); forgetTickets("private"); servers = { acme: [ATLASSIAN] }; await lookAgain("acme"); });

/* ---------- which pull requests a session has ---------- */
test("an address of a pull request, on both platforms", () => {
  assert.deepEqual(prLink("https://github.com/Me/Shop/pull/7"), { on: "github", repo: "Me/Shop", number: 7 });
  for (const end of ["", "/", "/diff", "?t=1", "#comment-5", "/a-title/diff#x"]) assert.deepEqual(prLink(web(7, "Acme/Shop") + end), { on: "bitbucket", repo: "acme/shop", number: 7 }, end);
  for (const no of [web("7x"), web("new"), web(7, "acme"), web(7, "../shop"), "http://bitbucket.org/acme/shop/pull-requests/7", "https://bitbucket.org.example.com/acme/shop/pull-requests/7", "https://github.com/me/shop/pull/7/files", null, 7, {}]) assert.equal(prLink(no), null, String(no));
});
test("the answer of a push has the pull requests, or the branch for a new one", () => {
  assert.deepEqual(addressesIn(`${web(7)}?t=1 ${web(7)}\n${newOne("me/new-total")}`), { links: [{ on: "bitbucket", repo: "acme/shop", number: 7 }], pushed: [{ repo: "acme/shop", branch: "me/new-total" }] });
  assert.deepEqual(addressesIn(newOne('a" OR state="OPEN')).pushed, [], "nothing that can change the question");
});
test("a session: what it pushed or made counts, and not what it only read", async () => {
  assert.deepEqual(await names(talk(ran("git push -u origin fix", newOne("fix")), ran("cd shop && git -C . push", `${web(3)} ${web(4)}`))), [[4, 3], ["fix"]], "the latest goes first");
  assert.deepEqual(await names(talk(ran("./create-pr.sh fix", `Made ${web(5)}`), ran("bkt pr create", web(6)), ran("curl https://api.bitbucket.org/2.0/x", web(8)), ran("", web(9), "mcp__claude_ai_Atlassian__executeWrite", { name: "createBitbucketRepoPullRequest" }))), [[9, 8, 6, 5], []]);
  assert.deepEqual(await names(talk(ran("curl https://api.bitbucket.org/2.0/x", `${web(5)} ${web(6)}`))), [[], []], "a list is not its own work");
  assert.deepEqual(await names(talk(ran("cat notes.md", web(5)), ran("", web(6), "mcp__slack__read", {}), ran("git log", web(7)), line({ type: "user", message: { content: `See ${web(8)}` } }), line({ type: "assistant", message: { content: [{ type: "text", text: web(9) }] } }))), [[], []]);
  assert.deepEqual(await names(talk(line({ type: "pr-link", prUrl: web(2) }), line({ type: "pr-link", prUrl: "https://github.com/me/shop/pull/1" }), "{ broken bitbucket.org/ \"type\":\"pr-link\"\n")), [[1, 2], []], "Claude Code writes down those of GitHub");
});
test("a session that goes on: the answer can come later, also in parts", async () => {
  const [call, answer] = ran("git push", [{ type: "text", text: web(7) }]).split("\n"), path = talk(`${call}\n`);
  assert.deepEqual(await names(path), [[], []]);
  appendFileSync(path, answer.slice(0, 60)); assert.deepEqual(await names(path), [[], []]);
  appendFileSync(path, `${answer.slice(60)}\n`); assert.deepEqual(await names(path), [[7], []]);
});

/* ---------- from Bitbucket to the page ---------- */
test("an open pull request", async () => {
  const [pr] = await show(pushed(7));
  assert.deepEqual([pr.on, pr.repo, pr.number, pr.url, pr.title, pr.state, pr.author, pr.base, pr.head], ["bitbucket", "acme/shop", 7, web(7), "Number 7", "open", "Ann", "main", "fix-7"]);
  assert.equal(pr.text, "Fixes it. Ask @Bob, see [a page](https://example.com)", "a name, not a number, and no mark of Bitbucket");
  assert.deepEqual([pr.review, pr.reviewers, pr.conflict, pr.tasks, pr.ended, pr.endedBy], ["approved", [{ who: "Bob", kind: "approved" }], "no", 2, 0, ""]);
  assert.deepEqual(pr.commits.map((c) => [c.title, c.who, c.id]), [["First", "Build Robot", "ddddddd"], ["Second", "Ann", "aaaaaaa"]], "the oldest goes first"); assert.equal(pr.commits[1].url, `https://bitbucket.org/acme/shop/commits/${"a".repeat(40)}`);
  assert.deepEqual(pr.checks.map((c) => [c.name, c.state, c.seconds]), [["Pipeline for the pull request", "good", 60], ["Pipeline for the branch", "wait", 60], ["Pipeline nightly", "bad", 60]], "one that ran again counts once"); assert.equal(pr.checks[0].url, "https://bitbucket.org/acme/shop/pipelines/results/5");
  assert.deepEqual(pr.talk.map((t) => [t.who, t.kind, t.text]), [["Bob", "comment", "`src/total.ts:12`\n\nIs this right, @Ann and @someone?"], ["Bob", "approved", ""], ["someone", "comment", "Yes"]], "without the deleted one and the one that is not sent");
  assert.deepEqual([pr.files, pr.plus, pr.minus, pr.unread, pr.error, pr.old], [2, 2, 1, undefined, undefined, undefined]);
  assert.ok(!/example\.com>|@example\.com/.test(JSON.stringify(pr)), "no mail address of anybody");
});
test("a pull request that ended, and a draft from a fork", async () => {
  bucket.gone = true;
  const [draft, no, merged] = [(await show(pushed(10)))[0], (await show(pushed(9)))[0], (await show(pushed(8)))[0]];
  assert.deepEqual([merged.state, merged.endedBy, merged.commits.map((c) => c.title), merged.conflict], ["merged", "Bob", ["All in one"], "unknown"], "the branch is gone, so its merge is what is left"); assert.ok(merged.ended);
  assert.deepEqual([no.state, no.review, no.endedBy], ["closed", "changes", ""]); assert.deepEqual([draft.state, draft.head], ["draft", "someone/shop:main"]); assert.equal((await show(pushed(11)))[0].state, "closed");
});
test("a conflict, and reports about the commit", async () => {
  bucket.clean = "FAILED"; bucket.reports = [{ title: "Coverage", result: "PASSED", link: "javascript:alert(1)", reporter: "x" }, { title: "Rules", result: "FAILED", link: "https://example.com/1", reporter: "x" }, { title: "Nothing", reporter: "x" }];
  const [pr] = await show(pushed(7)); assert.equal(pr.conflict, "yes"); assert.deepEqual(pr.checks.slice(3).map((c) => [c.name, c.state, c.url]), [["Coverage", "good", ""], ["Rules", "bad", "https://example.com/1"]], "only a web address is a link");
});
test("the files of a pull request", async () => {
  const at = await readPullFiles("acme", { on: "bitbucket", repo: "acme/shop", number: 7 }); assert.ok(Array.isArray(at)); assert.deepEqual(at.map((f) => [f.path, f.kind, f.plus, f.minus]), [["src/total.ts", "changed", 1, 1], ["docs/new.md", "added", 1, 0]]);
  assert.match(at[0].text!, /^@@ -1,2 \+1,2 @@\n const a = 1;\n-old\n\+new/); assert.deepEqual(await readPullFiles("acme", { on: "bitbucket", repo: "acme/shop", number: 99 }), { error: "Bitbucket has no such pull request, or you cannot see it." });
});
test("a diff with every kind of file", () => {
  const files = toFiles(["diff --git a/my file.txt b/my file.txt", "deleted file mode 100644", "--- a/my file.txt\t", "+++ /dev/null", "@@ -1,2 +0,0 @@", "--- not a name", "-diff --git a/x b/x", "diff --git a/a.ts b/b.ts", "similarity index 100%", "rename from a.ts", "rename to b.ts", 'diff --git "a/caf\\303\\251.md" "b/caf\\303\\251.md"', '--- "a/caf\\303\\251.md"', '+++ "b/caf\\303\\251.md"', "@@ -1 +1 @@", "-a", "+++ b", "diff --git a/red.png b/red.png", "new file mode 100644", "Binary files /dev/null and b/red.png differ", "diff --git a/run me b/run me", "old mode 100644", "new mode 100755", ""].join("\n"));
  assert.deepEqual(files.map((f) => [f.path, f.old, f.kind, f.plus, f.minus, f.binary]), [["my file.txt", undefined, "deleted", 0, 2, false], ["b.ts", "a.ts", "renamed", 0, 0, false], ["café.md", undefined, "changed", 1, 1, false], ["red.png", undefined, "added", 0, 0, true], ["run me", undefined, "changed", 0, 0, false]]);
  assert.deepEqual(toFiles(""), []);
});

/* ---------- when something is not there ---------- */
test("Bitbucket fails: the last answer stays, with its time and the reason", async () => {
  const path = pushed(7); await show(path); bucket.fails.getBitbucketRepoPullRequest = new Error("fetch failed");
  const [pr] = await later(120_000, () => show(path)); assert.equal(pr.title, "Number 7"); assert.ok(pr.old!.at > 0); assert.match(pr.old!.why, /Bitbucket/); assert.equal(pr.connect, undefined);
  const [never] = await show(pushed(9)); assert.ok(never.error); assert.deepEqual([never.on, never.repo, never.number], ["bitbucket", "acme/shop", 9]);
});
test("the login may not read the pipelines, or there are none: the rest is there, and the page does not say that all is good", async () => {
  bucket.fails.listBitbucketRepoPipelines = new Error(JSON.stringify({ error: true, message: "No scope", statusCode: 403 }));
  const [pr] = await show(pushed(7)); assert.deepEqual([pr.title, pr.unread, pr.checks], ["Number 7", true, []]);
  delete bucket.fails.listBitbucketRepoPipelines; bucket.runs = []; const [none] = await later(120_000, () => show(pushed(7))); assert.deepEqual([none.unread, none.checks], [undefined, []]);
});
test("why Hwee cannot read it, and if a new connection helps", async () => {
  const path = pushed(7), why = async (fresh = false) => { const [pr] = await show(path, "acme", fresh); return [pr.error ?? "", Boolean(pr.connect)]; };
  servers.acme = []; await lookAgain("acme"); assert.deepEqual(await why(), ["Claude is not connected to Bitbucket in this profile.", true]);
  servers.acme = [ATLASSIAN]; assert.deepEqual(await why(true), ["", false], "Reload sees a new connection");
  forgetTickets("acme"); servers.acme = [{ ...ATLASSIAN, status: "needs-auth" }]; assert.deepEqual(await why(), ["Claude is not connected to Bitbucket any more. Connect it again.", true]);
  servers.acme = [ATLASSIAN]; bucket.workspaces = []; await lookAgain("acme"); assert.match(String((await why())[0]), /may not read Bitbucket\. Log in again and allow it/);
  bucket.workspaces = ["other"]; await lookAgain("acme"); assert.deepEqual(await why(), ["This pull request is in the workspace acme. Claude can read other.", true]);
  await connectTickets("acme", "Bitbucket", false); const n = asked.length; assert.deepEqual(await why(true), ["Bitbucket is disconnected in this profile. Connect it again in Settings, Connections.", true]); assert.equal(asked.length, n);
});
test("the login ends while Hwee asks: the next one sees it too", async () => {
  const path = pushed(7); await show(path); bucket.fails.getBitbucketRepoPullRequest = new Error(JSON.stringify({ error: true, message: "Unauthorized", statusCode: 401 }));
  const [pr] = await later(120_000, () => show(path)); assert.equal(pr.title, "Number 7"); assert.equal(pr.connect, true); assert.equal(linksOf("acme")!.find((l) => l.service === "Bitbucket")!.state, "login");
});

/* ---------- the rules of the connection ---------- */
test("Hwee can only read there", async () => {
  for (const name of ["approveBitbucketRepoPullRequest", "mergeBitbucketRepoPullRequest", "createBitbucketRepoPullRequestComment", "constructor", ""]) await assert.rejects(ask("acme", "Bitbucket", ATLASSIAN.name, "executeRead", { name, inputs: {} }));
  for (const tool of ["executeWrite", "executeDestructive", "transitionJiraIssue"]) await assert.rejects(ask("acme", "Bitbucket", ATLASSIAN.name, tool, { name: "getBitbucketRepoPullRequest", inputs: {} }));
  await assert.rejects(ask("acme", "Jira", ATLASSIAN.name, "executeRead", { name: "getBitbucketRepoPullRequest", inputs: {} })); assert.ok(asked.every((a) => a.tool !== "executeWrite" && a.tool !== "executeDestructive"));
});
test("each profile has its own login, and what one could read goes when you disconnect it", async () => {
  const path = pushed(7); await show(path); assert.match((await show(path, "private"))[0].error!, /not connected to Bitbucket in this profile/);
  await connectTickets("acme", "Bitbucket", false); const [pr] = await show(path); assert.deepEqual([pr.title, Boolean(pr.old)], [(await show(path, "private"))[0].title, false]);
  await connectTickets("acme", "Bitbucket", true); assert.equal((await show(path))[0].title, "Number 7");
});
test("a session of GitHub starts no Claude Code", async () => { forgetTickets("acme"); const n = starts; assert.deepEqual(await show(talk(ran("git push", "done"))), []); assert.equal(starts, n); });
test("a file of an older Hwee has no Bitbucket: it looks once, and the tickets stay", async () => {
  const file = join(state, "tickets.json"), all = JSON.parse(readFileSync(file, "utf8")); assert.deepEqual(Object.keys(all.acme.places), ["Linear", "Jira", "Bitbucket"]);
  delete all.acme.places.Bitbucket; writeFileSync(file, JSON.stringify(all));
  const { ageOf, isKnown, look, placeOf } = await import(`../src/places.ts?${"again"}`) as typeof import("../src/places.ts");
  assert.deepEqual([ageOf("acme"), isKnown("acme", "Bitbucket"), placeOf("acme", "Jira").state], ["old", false, "on"]); await look("acme"); assert.deepEqual([ageOf("acme"), placeOf("acme", "Bitbucket").sites.map((s) => s.space)], ["good", ["acme"]]);
});

test("the list has all pull requests of GitHub, also from the start of a long conversation, and each one once", async () => {
  const id = "33333333-1111-4111-8111-111111111111", hub = (n: number, repo = "me/shop") => line({ type: "pr-link", prNumber: n, prUrl: `https://github.com/${repo}/pull/${n}` });
  writeFileSync(join(talks, `${id}.jsonl`), hub(1) + hub(2) + ran("cat x", "x".repeat(300_000)) + hub(3) + hub(3) + hub(3, "me/other"));
  const s = { profile: "acme", id, prs: [3, 9] } as unknown as Listed, now = async () => (await withPulls([s]))[0]; assert.deepEqual((await now()).prs, [3, 9]); await scansDone();
  const { prs, pulls } = await now(); assert.deepEqual([prs, pulls!.map((l) => `${l.repo} ${l.number}`)], [[9], ["me/other 3", "me/shop 3", "me/shop 2", "me/shop 1"]], "9 comes from a job, and its repository is not known");
});

/* ---------- asking less ---------- */
test("a branch without a number: Bitbucket knows its pull request", async () => {
  bucket.pulls[12] = { ...bucket.pulls[9], id: 12, source: bucket.pulls[7].source }; const [pr, ...rest] = await show(talk(ran("git push", newOne("fix-7")))); assert.deepEqual([pr.number, rest.length], [7, 0], "the open one goes first");
  assert.deepEqual(await show(talk(ran("git push", newOne("no-such")))), []); assert.deepEqual(await show(talk(ran("git push", newOne("fix-7", "elsewhere/shop")))), [], "nothing complains about a branch");
});
test("many pull requests: the newest 10, and how many more", async () => {
  const { prs, more } = await readPulls("acme", "s", talk(ran("git push", Array.from({ length: 14 }, (_, i) => web(i + 1)).join("\n")))); assert.deepEqual([prs.map((p) => p.number), more], [[14, 13, 12, 11, 10, 9, 8, 7, 6, 5], 4]);
});
test("one that ended is not asked again for an hour, only when you press Reload", async () => {
  const path = pushed(8); await show(path); let n = asked.length; await later(30 * 60_000, () => show(path)); assert.equal(asked.length, n);
  await later(30 * 60_000, () => show(path, "acme", true)); assert.ok(ops(n).includes("getBitbucketRepoPullRequest")); n = asked.length; await later(100 * 60_000, () => show(path)); assert.ok(asked.length > n);
});
test("the list of sessions: it does not wait, and the next one has the numbers", async () => {
  const one = "11111111-1111-4111-8111-111111111111", two = one.replaceAll("1", "2"), path = join(talks, `${one}.jsonl`); writeFileSync(path, ran("git push", web(7)) + ran("git push", newOne("fix-9"))); writeFileSync(join(talks, `${two}.jsonl`), ran("git push", "done"));
  const sessions = [one, two].map((id) => ({ profile: "acme", id, prs: [] }) as unknown as Listed), pulls = async () => (await withPulls(sessions)).map((s) => s.pulls?.map((l) => l.number));
  assert.deepEqual(await pulls(), [undefined, undefined]); await scansDone(); assert.deepEqual(await pulls(), [[7], undefined]);
  await show(path); assert.deepEqual((await pulls())[0], [7, 9], "one that was found by its branch counts too");
  const n = asked.length; appendFileSync(path, ran("git push", web(8))); assert.deepEqual((await pulls())[0], [7, 9], "the old ones stay while it reads"); await scansDone(); assert.deepEqual((await pulls())[0], [8, 7, 9]); assert.equal(asked.length, n, "the list asks nobody");
});
