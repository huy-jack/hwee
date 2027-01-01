import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync, DISK } from "../scripts/temp.ts";
import { claudeEnv, gitTop, HOME, sessionEnv, wrongFolder } from "../src/profile.ts";
import { endHolder, isHolder, isOver, nameHolder, parseStat } from "../src/holder.ts";
import { describe, runningToSession } from "../src/sessions.ts";
import { earlier, promptAt } from "../src/earlier.ts";
import { tokenUse } from "../src/tokens.ts";
import { readDoc } from "../src/extras.ts";
import { toMcpServer } from "../src/live.ts";
import { hashPassword, isPassword, TryLimit } from "../src/login.ts";
import { sessionRules, whatStops, workStep, type Work, listAsk } from "../src/live.ts";
import { nearLimit, news, parseDevice, wants, type Known } from "../src/push.ts";
import { chosenAfter, chosenFor, rememberChosen, renewChosen, typedEffort } from "../src/chosen.ts";
import { isLoop } from "../src/reopen.ts";
import { DIR } from "../src/state.ts";
import type { Session } from "../src/sessions.ts";
import { earlierPrompts, fileName, pasted, rankFiles, searchConversation } from "../src/extras.ts";
import { findImage, imagesBeside, searchAll } from "../src/extras.ts";
import { foldersIn, parseChanges, readChanges, readDiff, readPrFile, toPr, toPrFile, trace, type FileDiff } from "../src/work.ts";
import { prLink } from "../src/prlinks.ts";
import { askedIn, openQuestion } from "../src/asking.ts";
import { RUNS_ON, readFrom, readTail, statusLine, toItems, toolDiff } from "../src/transcript.ts";

test("a folder rule sends a project to one profile", () => {
  assert.deepEqual([`${HOME}/dev/acme`, `${HOME}/dev/acme/shop`, `${HOME}/dev/acme-other`, HOME].map((f) => wrongFolder("private", f) !== ""), [true, true, false, false]);
  assert.equal(wrongFolder("acme", `${HOME}/dev/acme`), "");
});

test("no inherited key or profile reaches a session", () => {
  const base = { PATH: "/bin", ANTHROPIC_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", CLAUDECODE: "1", CLAUDE_CONFIG_DIR: "/wrong", CLAUDE_CODE_USE_BEDROCK: "1" };
  assert.deepEqual(claudeEnv("private", base), { PATH: "/bin" });
  assert.deepEqual(claudeEnv("acme", base), { PATH: "/bin", CLAUDE_CONFIG_DIR: `${HOME}/.claude-acme` });
});

test("a session has the artifact tools, and a command that you run does not get their switch", () => {
  const base = { PATH: "/bin", CLAUDE_CODE_ARTIFACT: "0" };
  assert.deepEqual(sessionEnv("private", base), { PATH: "/bin", CLAUDE_CODE_ARTIFACT: "1" });
  assert.deepEqual(claudeEnv("private", base), { PATH: "/bin" });
});

test("history hides injected text and keeps what the person typed", () => {
  const user = (content: unknown, extra = {}) => toItems({ type: "user", message: { content }, ...extra });
  assert.deepEqual(user("<system-reminder>rules</system-reminder>\nhello"), [{ kind: "user", text: "hello" }]);
  assert.deepEqual(user('<system-reminder id="a1">x</system-reminder id="a1">'), []);
  assert.deepEqual(user("<task-notification>done</task-notification>"), []);
  assert.deepEqual(user("secret", { isMeta: true }), []);
  assert.deepEqual(user("sub", { isSidechain: true }), []);
  assert.deepEqual(user("<command-name>/review</command-name><command-args>12</command-args>"), [{ kind: "user", text: "/review 12" }]);
  assert.deepEqual(user([{ type: "text", text: "[Request interrupted by user]" }]), [{ kind: "note", text: "Stopped." }]);
  assert.deepEqual(user([{ type: "tool_result", tool_use_id: "t", content: "out", is_error: true }]), [{ kind: "result", id: "t", text: "out", error: true }]);
});

test("a message that Claude read in the middle of its work is in the history, the search and your earlier prompts", async () => {
  const line = (attachment: object, more = {}) => ({ type: "attachment", timestamp: "2026-12-24T10:00:00.000Z", attachment: { type: "queued_command", commandMode: "prompt", ...attachment }, ...more }), at = Date.parse("2026-12-24T10:00:00Z");
  const mine = [{ kind: "user", text: "Also the footer", mid: true, at }];
  assert.deepEqual(toItems(line({ prompt: "Also the footer" })), mine); // sent from this app
  assert.deepEqual(toItems(line({ prompt: "Also the footer", origin: { kind: "human" } })), mine); // typed in a terminal
  assert.deepEqual(toItems(line({ prompt: [{ type: "text", text: "Like this" }, { type: "image", source: {} }] })), [{ kind: "user", text: "Like this\n[image]", mid: true, at }]);
  const hidden = [line({ prompt: "Hidden footer", isMeta: true, origin: { kind: "peer" } }), line({ prompt: "Hidden footer", origin: { kind: "peer" } }), line({ prompt: "<task-notification>footer</task-notification>", commandMode: "task-notification" }), line({ prompt: "Hidden footer" }, { isSidechain: true }), { type: "attachment", attachment: { type: "hook_success", content: "footer" } }];
  assert.deepEqual(hidden.flatMap(toItems), []);
  const path = join(mkdtempSync(join(tmpdir(), "dash-")), "s.jsonl");
  writeFileSync(path, [line({ prompt: "Also the footer" }), ...hidden].map((l) => `${JSON.stringify(l)}\n`).join(""));
  assert.deepEqual((await searchConversation(path, "footer")).map((m) => [m.who, m.text]), [["you", "Also the footer"]]);
  assert.equal((await earlierPrompts("private", "/nowhere", path))[0], "Also the footer");
});

test("a half-written line is not lost and not read twice", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dash-")), "s.jsonl");
  const line = (t: string) => JSON.stringify({ type: "user", message: { content: t } });
  writeFileSync(path, `${line("one")}\n${line("two").slice(0, 10)}`);
  const first = await readTail(path);
  assert.deepEqual(first.items, [{ kind: "user", text: "one" }]);
  appendFileSync(path, `${line("two").slice(10)}\n`);
  const more = await readFrom(path, first.next);
  assert.equal(more.text, `${line("two")}\n`);
  assert.equal((await readFrom(path, more.next)).text, "");
});

test("tokens: each answer counts once, for the session it began in, and only new lines are read", async () => {
  const root = mkdtempSync(join(tmpdir(), "dash-")), now = Date.now(), at = (file: string) => join(root, "-p", file), sum = async (from = 0) => { const u = await tokenUse("acme", from, root); return { total: u.total, helpers: u.helpers, by: u.sessions.map((s) => [s.id, s.title, s.fresh + s.output]) }; };
  const line = (id: string, input: number, output: number, more = {}, time = now) => `${JSON.stringify({ type: "assistant", timestamp: new Date(time).toISOString(), message: { id, usage: { input_tokens: input, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: output, ...more } } })}\n`;
  mkdirSync(at("one/subagents/workflows/w"), { recursive: true }); mkdirSync(join(root, "-x-claude-mem-observer-sessions")); symlinkSync(join(root, "-p"), join(root, "-linked"));
  const advisor = { iterations: [{ type: "message", input_tokens: 10, output_tokens: 1 }, { type: "advisor_message", input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0 }] };
  writeFileSync(at("one.jsonl"), `{"type":"ai-title","aiTitle":"First"}\n${line("a", 10, 1).repeat(3)}${line("b", 10, 2, advisor)}${line("old", 10, 1, {}, now - 40 * 86_400_000)}${JSON.stringify({ type: "user", message: { content: line("quoted", 1, 1) } })}\n${line("half", 10, 1).slice(0, -9)}`);
  await new Promise((r) => setTimeout(r, 20)); // the copy is the younger file
  writeFileSync(at("two.jsonl"), line("a", 10, 1) + line("c", 20, 3)); writeFileSync(at("one/subagents/workflows/w/agent-1.jsonl"), line("d", 30, 4)); writeFileSync(join(root, "-x-claude-mem-observer-sessions", "n.jsonl"), line("n", 1, 0));
  assert.deepEqual(await sum(), { total: { fresh: 15 + 1015 + 25 + 35 + 6, output: 1 + 202 + 3 + 4, cached: 500 }, helpers: { fresh: 35, output: 4, cached: 100 }, by: [["one", "First", 16 + 1217 + 39], ["two", "", 28], ["", "", 6]] });
  appendFileSync(at("one.jsonl"), `${line("half", 10, 1).slice(-9)}${line("e", 0, 7, {}, now + 1000)}`);
  assert.equal((await sum()).by[0][2], 16 + 1217 + 39 + 16 + 12); // the half line is whole now
  assert.deepEqual((await sum(now + 500)).by, [["one", "First", 12]]);
});

test("earlier messages come in pages, each once and in order", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dash-")), "s.jsonl"), lines: object[] = [];
  for (let n = 0; n < 60; n++) lines.push({ type: "user", message: { content: `question ${n}` } }, { type: "assistant", uuid: `skip-${n}`, message: { content: [] } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: `tool-${n}`, name: "Bash", input: { command: "ls" } }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `tool-${n}`, content: `out ${n}` }] } },
    { type: "assistant", uuid: `text-${n}`, message: { content: [{ type: "text", text: `${"ư".repeat(n === 30 ? 2_500_000 : 5)} ${n}` }] } });
  writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n{"half`);
  const whole = lines.flatMap(toItems), at = whole.findIndex((i) => i.kind === "text" && i.uuid === "text-50"), got = [];
  let pages = 0;
  for (let before: string | null = "text-50"; before; pages++) {
    const page = await earlier(path, before, 20);
    assert.equal(page!.items[0].kind, "user"); // each page starts with a question
    got.unshift(...page!.items); before = page!.before;
  }
  assert.ok(pages > 5); assert.deepEqual(got, whole.slice(0, at));
  // A page that ends between a call and its result: the result goes with the call.
  const cut = await earlier(path, "text-10", 2), from = whole.findIndex((i) => i.kind === "result" && i.id === "tool-10");
  assert.deepEqual(cut!.items.at(-1), whole[from]);
  const start = await earlier(path, "tool-0", 5);
  assert.deepEqual(start, { items: [whole[0]], before: null });
  assert.equal(await earlier(path, "not-there"), null);
  assert.equal(await earlier(path, "at:7"), null); // not the start of a line
  assert.equal(await earlier(path, "at:999999999"), null);
});

test("a message of yours: what it follows, its photos, and what comes before it", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dash-")), "s.jsonl"), image = (data: string, media_type = "image/png") => ({ type: "image", source: { type: "base64", media_type, data } });
  const lines = [
    { type: "attachment", uuid: "hook", parentUuid: null, attachment: { type: "hook_success" } },
    { type: "user", uuid: "u1", parentUuid: "hook", message: { content: "One" } },
    { type: "assistant", uuid: "a1", parentUuid: "u1", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "echo u2" } }] } },
    { type: "user", uuid: "r1", parentUuid: "a1", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "u2" }] } },
    { type: "attachment", uuid: "q1", parentUuid: "r1", attachment: { type: "queued_command", commandMode: "prompt", source_uuid: "m1", prompt: [{ type: "text", text: "Also this" }, image("AAAA", "image/jpeg")] } },
    { type: "assistant", uuid: "a2", parentUuid: "q1", message: { content: [{ type: "text", text: "Done, see u2." }] } },
    { type: "user", uuid: "u2", parentUuid: "a2", message: { content: [{ type: "text", text: "Two" }, image("BBBB"), image("PHN2Zz4=", "image/svg+xml")] } },
    { type: "assistant", uuid: "a3", parentUuid: "u2", message: { content: [{ type: "text", text: "Yes." }] } },
  ];
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const two = await promptAt(path, "u2", 400);
  assert.deepEqual(two, { mid: false, parent: "a2", photos: [{ type: "image/png", data: "BBBB" }], before: lines.slice(0, 6).flatMap(toItems) });
  assert.deepEqual((await promptAt(path, "u2", 2))!.before.map((i) => i.kind), ["user", "text"]);
  assert.deepEqual(await promptAt(path, "u2"), { ...two, before: [] }); // only its photos are asked
  assert.equal((await promptAt(path, "u1", 400))!.parent, null); // only a hook ran before it: this is the start
  const mid = await promptAt(path, "m1", 400);
  assert.equal(mid!.mid, true); assert.deepEqual(mid!.photos, [{ type: "image/jpeg", data: "AAAA" }]);
  assert.deepEqual(toItems(lines[4]), [{ kind: "user", text: "Also this\n[image]", uuid: "m1", mid: true }]);
  for (const no of ["r1", "a2", "q1", "nothing"]) assert.equal(await promptAt(path, no, 400), null); // not a message of yours
});

test("an edit shows only the changed lines as changed", () => {
  assert.equal(toolDiff("Edit", { old_string: "a\nb\nc", new_string: "a\nB\nc\nd" }), " a\n-b\n+B\n c\n+d");
  assert.equal(toolDiff("Write", { content: "x\ny" }), "+x\n+y");
  assert.equal(toolDiff("Bash", { command: "ls" }), undefined);
});

test("Always allow never leaves this session and never turns prompts off", () => {
  const { updates, labels } = sessionRules([
    { type: "addRules", behavior: "allow", destination: "userSettings", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }] },
    { type: "setMode", mode: "bypassPermissions", destination: "session" },
    { type: "removeRules", behavior: "deny", destination: "userSettings", rules: [{ toolName: "Read" }] },
  ]);
  assert.deepEqual(labels, ["Bash(npm test:*)"]);
  assert.deepEqual(updates.map((u) => [u.type, u.destination]), [["addRules", "session"]]);
});

test("a shell command shows the same from this app and from the terminal's two lines", () => {
  const user = (content: unknown) => toItems({ type: "user", message: { content } });
  assert.deepEqual(user("<bash-input>ls</bash-input>\n<bash-stdout>a\nb</bash-stdout><bash-stderr>bad</bash-stderr>"), [{ kind: "shell", id: "", command: "ls", output: "a\nb\nbad" }]);
  assert.deepEqual(user("<bash-input>ls</bash-input>"), [{ kind: "shell", id: "", command: "ls", output: "" }]);
  assert.deepEqual(user("<bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>"), [{ kind: "shell", id: "", command: "", output: "a" }]);
  assert.equal(user("explain <bash-input>x</bash-input>")[0].kind, "user");
  assert.deepEqual(user(`<bash-input>ls</bash-input>\n<bash-stdout>a</bash-stdout><bash-stderr>${RUNS_ON}</bash-stderr>`), [], "the first part, which Claude got while the command ran");
  const long = user(`<bash-input>ls</bash-input>\n<bash-stdout>first${"x".repeat(20_000)}last</bash-stdout><bash-stderr>Exit code 2</bash-stderr>`)[0] as { output: string; failed?: boolean };
  assert.match(long.output, /^firstx/); assert.match(long.output, /last\nExit code 2$/); assert.ok(long.output.length < 4_100); assert.equal(long.failed, true);
});

test("the list of running work follows real recorded events and ends empty", () => {
  const events = readFileSync(join(import.meta.dirname, "tasks.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  let work: Work[] = [];
  const sizes = events.map((e) => (work = workStep(work, e)).length);
  assert.equal(Math.max(...sizes), 2);
  assert.deepEqual(work, []);
  const front = { subtype: "task_started", task_id: "f", task_type: "local_agent", description: "d" };
  work = workStep(workStep([], front), { subtype: "background_tasks_changed", tasks: [] });
  assert.equal(work.length, 1, "a foreground subagent stays");
});

test("file search puts the best name first", () => {
  const files = ["src/", "src/app.ts", "docs/app/readme.md", "app.ts", "src/apple.ts", "x/a_p_p.txt"];
  assert.deepEqual(rankFiles(files, "app."), ["app.ts", "src/app.ts", "x/a_p_p.txt", "src/apple.ts", "docs/app/readme.md"]);
  assert.deepEqual(rankFiles(files, ""), ["app.ts", "src/"]);
  assert.deepEqual(rankFiles(files, "src/apple"), ["src/apple.ts"]);
});

test("search finds text with quotes and new lines, newest first", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dash-")), "s.jsonl");
  const lines = [{ type: "user", timestamp: "1", message: { content: 'say "Hi"\nthere' } }, { type: "assistant", timestamp: "2", message: { content: [{ type: "text", text: 'He said "hi"' }] } }, { type: "user", timestamp: "3", message: { content: [{ type: "tool_result", tool_use_id: "t", content: '"hi"' }] } }];
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n"));
  assert.deepEqual((await searchConversation(path, '"hi"')).map((m) => m.who), ["claude", "you"]);
});

test("pasted text in an earlier prompt comes back in full", () => {
  assert.equal(pasted("fix [Pasted text #1 +9 lines] [Image #2]", { 1: { content: "LONG" } }), "fix LONG ");
});

test("the list offers Allow only when it shows the whole command", () => {
  const ask = (tool: string, input: Record<string, unknown>) => listAsk([{ requestId: "r", tool, input, always: [] }])!;
  assert.equal(listAsk([]), undefined);
  assert.deepEqual(ask("Bash", { command: "git push", description: "Push" }), { requestId: "r", tool: "Bash", text: "git push", whole: true, more: 0 });
  assert.equal(ask("Bash", { command: "x".repeat(301) }).whole, false);
  assert.equal(ask("Bash", { command: "a\n".repeat(9) }).whole, false);
  assert.equal(ask("Bash", { command: "ls", dangerouslyDisableSandbox: true }).whole, false);
  assert.equal(ask("Bash", { command: "ls \u202e fr- mr" }).whole, false);
  assert.equal(ask("Edit", { file_path: `${DISK}/a`, old_string: "a", new_string: "b" }).whole, false);
  assert.deepEqual(ask("AskUserQuestion", { questions: [{ question: "Red or blue?" }] }), { requestId: "r", tool: "AskUserQuestion", text: "Red or blue?", whole: false, more: 0 });
});

test("the list offers the options only when the card can show the whole question", () => {
  const two = [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cold" }], question = { question: "Red or blue?", header: "Colour", multiSelect: false, options: two };
  const options = (...questions: unknown[]) => listAsk([{ requestId: "r", tool: "AskUserQuestion", input: { questions }, always: [] }])!.options;
  const withOne = (one: object) => options({ ...question, options: [two[0], one] });
  assert.deepEqual(options(question), two);
  assert.deepEqual(withOne({ label: "Blue" }), [two[0], { label: "Blue", description: "" }]);
  assert.equal(options(question, question), undefined, "two questions");
  assert.equal(options({ ...question, multiSelect: true }), undefined, "more than one answer");
  assert.equal(options({ ...question, question: "x".repeat(301) }), undefined, "the answer goes with the full text of the question");
  assert.equal(options({ ...question, options: [two[0]] }), undefined, "nothing to choose");
  assert.equal(options({ ...question, options: undefined }), undefined);
  assert.equal(options({ ...question, options: "Red" }), undefined);
  assert.equal(options(null), undefined);
  assert.equal(options({ ...question, options: [two[0], null] }), undefined);
  assert.equal(withOne({ label: "Red", description: "Again" }), undefined, "two with the same name");
  assert.equal(withOne({ label: "Blue", description: "x".repeat(600) }), undefined, "too long for a card");
  assert.equal(withOne({ label: "Blue", description: "Cold", preview: "<b>" }), undefined, "it has more to show");
  assert.equal(withOne({ label: "Blue \u202e deR", description: "" }), undefined, "a hidden character");
  assert.equal(listAsk([{ requestId: "r", tool: "Bash", input: { command: "ls", questions: [question] }, always: [] }])!.options, undefined);
});

test("a notification comes once, only for a request that still waits at the second look", () => {
  const base: Session = { id: "a", profile: "acme", title: "Fix login", cwd: `${DISK}/x`, control: "full", status: "busy", updatedAt: 0, answeredAt: 0, line: "", prs: [] };
  const need = (requestId: string, more: Partial<Session> = {}): Session => ({ ...base, status: "needs-you", ask: { requestId, tool: "Bash", text: "rm secret", whole: true, more: 0 }, ...more });
  const run = (...looks: Session[][]) => {
    let known: Known | null = null;
    return looks.map((sessions) => { const r = news(known, sessions); known = r.known; return r.news.map((n) => `${n.kind}: ${n.note.body}`); });
  };
  const ring = ["need: Asks to run a command · Acme"];
  assert.deepEqual(run([base], [need("1")], [need("1")], [need("1")]), [[], [], ring, []]);
  assert.deepEqual(run([need("1")], [need("1")], [need("1")]), [[], [], []], "what waits at the start is not news");
  assert.deepEqual(run([base], [need("1")], [base], [need("2")], [need("2")]), [[], [], [], [], ring], "answered at once");
  assert.deepEqual(run([need("1")], [need("2")], [need("2")]), [[], [], ring], "the next request");
  assert.deepEqual(run([], [need("1", { control: "background", ask: undefined })], [need("1", { control: "background", ask: undefined })])[2], ["need: Waits for your answer · Acme"]);
  const idle: Session = { ...base, status: "idle" };
  assert.deepEqual(run([base], [idle], [idle], [idle]), [[], [], ["done: Claude finished · Acme"], []]);
  assert.deepEqual(run([], [idle], [idle]), [[], [], []], "a new idle session did not finish anything");
  assert.deepEqual(run([{ ...base, control: "view" }], [{ ...idle, control: "view" }], [{ ...idle, control: "view" }]), [[], [], []], "not for a terminal");
  assert.ok(!JSON.stringify(news(news(news(null, [base]).known, [need("1")]).known, [need("1")]).news).includes("secret"), "the command stays private");
});

test("a device hears only the profiles that are on", () => {
  const d = { done: true, mute: ["private" as const] };
  for (const kind of ["need", "done", "usage"] as const) { assert.equal(wants(d, kind, "acme"), true, kind); assert.equal(wants(d, kind, "private"), false, kind); assert.equal(wants({ done: true }, kind, "private"), true, `${kind}, a device from before this choice`); }
  assert.equal(wants(d, "done", "private", true), true, "a session you asked about tells you in any profile");
  assert.equal(wants(d, "need", "private", true), false, "but only when it finishes");
  assert.equal(wants({ done: false }, "done", "acme"), false); assert.equal(wants({ done: false, usage: false }, "usage", "acme"), false);
});
test("only a real browser subscription is saved", () => {
  const keys = { p256dh: Buffer.alloc(65, 4).toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") };
  assert.deepEqual(parseDevice({ subscription: { endpoint: "https://push.example/a", keys, extra: 1 }, done: true }), { endpoint: "https://push.example/a", keys, done: true, usage: true, server: true });
  assert.equal(parseDevice({ subscription: { endpoint: "https://push.example/a", keys }, usage: false })!.usage, false);
  assert.deepEqual(parseDevice({ subscription: { endpoint: "https://push.example/a", keys }, mute: ["private", "other", 1] })!.mute, ["private"], "only profiles that exist");
  for (const subscription of [undefined, { endpoint: "http://push.example/a", keys }, { endpoint: "x", keys }, { endpoint: "https://push.example/a" }, { endpoint: "https://push.example/a", keys: { ...keys, auth: "AA" } }]) assert.equal(parseDevice({ subscription }), null);
});

test("the status line is the session's own result line, else the start of its answer", () => {
  assert.equal(statusLine("Built it.\n\n**result:** The `list` is [live](http://x)."), "The list is live.");
  assert.equal(statusLine("## Done\n- more"), "Done");
  assert.equal(statusLine("needs input: your word on #12"), "your word on #12");
  assert.equal(statusLine("```\nresult: not this\n```\nAfter"), "After");
  assert.equal(statusLine(""), "");
});

test("a terminal session that waits for you counts as needs you", () => {
  const r = { sessionId: "x", kind: "interactive", cwd: "/", startedAt: 1 };
  assert.deepEqual([{ status: "waiting", waitingFor: "input needed" }, { status: "busy" }, { status: "idle" }, { status: "busy", state: "blocked" }].map((o) => runningToSession("acme", { ...r, ...o }).status), ["needs-you", "busy", "idle", "needs-you"]);
});

test("an attached file cannot leave its folder or break the message", () => {
  assert.deepEqual(['../../etc/passwd', 'a "b".pdf', "..", "", "x/", "báo cáo 1.xlsx", "a\nb.txt"].map(fileName), ["passwd", "a b.pdf", "file", "file", "x", "báo cáo 1.xlsx", "ab.txt"]);
});

test("a session with a very long first request still has its folder", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dash-test-")), "a.jsonl");
  writeFileSync(path, [{ type: "user", cwd: `${DISK}/work` }, { type: "api-request-blob", text: "x".repeat(300_000) }, { type: "custom-title", customTitle: "Long" }].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const { cwd, title } = await describe(path);
  assert.deepEqual([cwd, title], [`${DISK}/work`, "Long"]);
});

test("a name from /rename is kept apart from one that Claude made", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dash-test-")), "a.jsonl"), add = (l: object) => appendFileSync(path, `${JSON.stringify(l)}\n`);
  add({ type: "user", cwd: `${DISK}/work` }); add({ type: "ai-title", aiTitle: "Made by Claude" });
  const names = async () => { const { title, name, made } = await describe(path); return [title, name, made]; };
  assert.deepEqual(await names(), ["Made by Claude", "", "Made by Claude"]);
  add({ type: "custom-title", customTitle: "mine" }); add({ type: "ai-title", aiTitle: "Made by Claude" });
  assert.deepEqual(await names(), ["mine", "mine", "Made by Claude"]);
});

test("a session asks when Claude's last message ends with a question and you did not answer", async () => {
  for (const yes of ["Done.\n\nShall I merge it?", "**Shall I merge it?**", "Shall I merge it? It takes an hour.", "Shall I run this?\n\n```bash\nnpm test\n```", "Two ways.\n\nWhich one?\n- A\n- B", "Look.\n\nneeds input: your word on #12"]) assert.notEqual(askedIn(yes), "", yes);
  for (const no of ["", "Done.", "Why did it fail?\n\nThe path was wrong. I fixed it.", "See https://x.io/a?b=1 for more.", "Done.\n\n```ts\nconst a = b ? c : d;\n```"]) assert.equal(askedIn(no), "", no);
  for (const [text, question] of [
    ["All done.\n\n**Shall I merge it?** It takes `an hour`.", "Shall I merge it? It takes an hour."], ["I pushed it. The tests pass. Shall I merge it?", "Shall I merge it?"], ["Two ways.\n\nWhich one?\n- A\n- B", "Which one? A B"],
    ["Look.\n\n**needs input:** your word on [#12](https://x.io).\n\nMore text.", "your word on #12. More text."], ["Is it right?\n\nneeds input:\n\n1. Is it \"review\"?\n2. Shall I post it?", '1. Is it "review"? 2. Shall I post it?'], ["needs input:", "Needs your input"],
  ]) assert.equal(askedIn(text), question);
  const path = join(mkdtempSync(join(tmpdir(), "dash-")), "s.jsonl"), add = (l: object) => appendFileSync(path, `${JSON.stringify(l)}\n`), says = (text: string) => add({ type: "assistant", message: { content: [{ type: "text", text }] } });
  add({ type: "user", cwd: `${DISK}/work`, message: { content: "Go" } }); says("Shall I merge it?"); assert.equal(await openQuestion(path), "Shall I merge it?");
  add({ type: "user", isMeta: true, message: { content: "hidden" } }); add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "out" }] } }); assert.equal(await openQuestion(path), "Shall I merge it?", "not an answer of yours");
  add({ type: "user", message: { content: "Yes" } }); assert.equal(await openQuestion(path), "", "you answered");
  says("Merged."); assert.equal(await openQuestion(path), "");
});

test("a password is saved as a hash, and wrong tries are limited", () => {
  const saved = hashPassword("test-only-1");
  assert.ok(!saved.includes("test-only-1") && isPassword("test-only-1", saved) && !isPassword("test-only-2", saved));
  assert.throws(() => hashPassword("short"));
  const tries = new TryLimit();
  for (let i = 0; i < 5; i++) { assert.equal(tries.wait("a", i), 0); tries.fail("a", i); }
  assert.equal(tries.wait("a", 5), 15); assert.equal(tries.wait("b", 5), 0, "another device is not stopped by it");
  assert.equal(tries.wait("a", TryLimit.WINDOW), 0);
  const many = new TryLimit();
  for (let i = 0; i < 20; i++) { assert.equal(many.wait(`d${i}`, i), 0, `device ${i}`); many.fail(`d${i}`, i); }
  assert.equal(many.wait("new", 20), 15, "20 wrong tries of all devices together stop everybody"); assert.equal(many.wait("new", TryLimit.WINDOW), 0); assert.equal(many.wait("new", TryLimit.WINDOW + 18), 0);
});

test("the MCP status never carries a key", () => {
  const s = toMcpServer({ name: "a", status: "failed", scope: "user", error: "GET https://me:pw@x.io/mcp?key=SECRET1#SECRET2 failed\n 401", config: { type: "http", url: "https://x.io?key=SECRET3", headers: { Authorization: "SECRET4" } } } as any);
  assert.deepEqual(s, { name: "a", status: "failed", error: "GET https://x.io/mcp failed 401", from: "user", tools: 0 });
});

test("only Markdown files can be read, also through a link", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dash-test-"));
  writeFileSync(join(dir, "a.md"), "# A"); writeFileSync(join(dir, "key.txt"), "KEY"); writeFileSync(join(dir, "big.md"), "x".repeat(1_000_001));
  symlinkSync(join(dir, "key.txt"), join(dir, "trick.md"));
  const doc = await readDoc(dir, "a.md");
  assert.ok(typeof doc === "object" && doc.text === "# A" && doc.path === join(dir, "a.md"));
  assert.deepEqual(await Promise.all(["key.txt", "trick.md", "big.md", "none.md", "."].map((f) => readDoc(dir, f))), ["not-markdown", "not-markdown", "too-large", "missing", "missing"]);
});

test("the line Claude Code writes when there is no answer is not shown", () => {
  const line = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
  assert.deepEqual(toItems(line("No response requested.")), []);
  assert.equal(toItems(line("No response requested. Done."))[0].kind, "text");
});

test("a pull request comes from its whole address only", () => {
  assert.deepEqual(prLink("https://github.com/Some-Org/app/pull/12"), { on: "github", repo: "Some-Org/app", number: 12 });
  for (const bad of ["https://github.com/a/b/pull/12/files", "https://evil.com/a/b/pull/1", "https://github.com/-x/b/pull/1", "https://github.com/a/--b/pull/1", 12, undefined]) assert.equal(prLink(bad), null);
});

test("a pull request from GitHub: each check once, reviews and comments in order, no email", () => {
  const run = (name: string, conclusion: string, startedAt: string, status = "COMPLETED") => ({ workflowName: "CI", name, status, conclusion, startedAt: `2026-01-01T00:00:0${startedAt}Z`, completedAt: "2026-01-01T00:01:05Z", detailsUrl: `https://github.com/${name}` });
  const raw = { title: "T", url: "https://github.com/a/b/pull/1", state: "OPEN", isDraft: false, author: { login: "ann" }, reviewDecision: "", mergeable: "UNKNOWN", latestReviews: [{ author: { login: "bob" }, state: "APPROVED" }],
    reviews: [{ author: { login: "bob" }, state: "APPROVED", submittedAt: "2026-01-03T00:00:00Z", body: "" }, { author: { login: "cy" }, state: "PENDING" }], comments: [{ author: { login: "ann" }, createdAt: "2026-01-02T00:00:00Z", body: "hi" }, { isMinimized: true }],
    commits: [{ oid: "0123456789", messageHeadline: "first", authors: [{ login: "ann", email: "ann@x.io" }], committedDate: "2026-01-01T00:00:00Z" }],
    statusCheckRollup: [run("unit", "FAILURE", "1"), run("unit", "SUCCESS", "5"), run("e2e", "TIMED_OUT", "5"), run("lint", "SKIPPED", "5"), run("build", "", "5", "IN_PROGRESS"), { context: "vercel", state: "ERROR", targetUrl: "javascript:alert(1)" }] };
  const pr = toPr({ on: "github", repo: "a/b", number: 1 }, raw);
  assert.deepEqual(pr.checks.map((c) => [c.name, c.state, c.seconds, c.url]), [["CI / unit", "good", 60, "https://github.com/unit"], ["CI / e2e", "bad", 60, "https://github.com/e2e"], ["CI / lint", "skip", 60, "https://github.com/lint"], ["CI / build", "wait", 60, "https://github.com/build"], ["vercel", "bad", 0, ""]]);
  assert.deepEqual([pr.state, pr.review, pr.conflict, pr.reviewers], ["open", "approved", "unknown", [{ who: "bob", kind: "approved" }]]);
  assert.deepEqual(pr.talk.map((t) => [t.who, t.kind, t.text]), [["ann", "comment", "hi"], ["bob", "approved", ""]]);
  assert.deepEqual([pr.commits[0].id, JSON.stringify(pr).includes("@")], ["0123456", false]);
  assert.equal(toPr({ on: "github", repo: "a/b", number: 1 }, { ...raw, reviewDecision: "REVIEW_REQUIRED" }).review, "none");
});

test("a changed file of a pull request keeps its lines, and says when there are none", async () => {
  const file = (x: object) => toPrFile({ filename: "a.ts", status: "modified", additions: 1, deletions: 0, changes: 1, patch: "@@ -1 +1 @@\n+x", ...x });
  assert.deepEqual([file({}).kind, file({}).text], ["changed", "@@ -1 +1 @@\n+x"]);
  assert.deepEqual([file({ status: "renamed", previous_filename: "b.ts", patch: undefined, changes: 0 })].map((f) => [f.kind, f.old, f.binary, f.text]), [["renamed", "b.ts", false, null]]);
  assert.equal(file({ filename: "a.png", patch: undefined, changes: 0 }).binary, true);
  // The name of the whole file, for its colours: not of a deleted one, and not without lines.
  const sha = "a".repeat(40); assert.deepEqual([file({ sha }), file({ sha, status: "removed" }), file({ sha, patch: undefined })].map((f) => f.blob), [sha, undefined, undefined]);
  assert.equal(await readPrFile({ repo: "a/b" }, sha), null, "a file that was not in a list is not asked for");
});

test("the two lists of Git become one, with a moved file", () => {
  const z = (text: string) => text.replaceAll("|", "\0");
  assert.deepEqual(parseChanges(z("3\t1\ta b.ts|-\t-\tx.png|2\t0\t|old.ts|new.ts|"), z("M|a b.ts|A|x.png|R090|old.ts|new.ts|")).map((c) => [c.path, c.old, c.kind, c.plus, c.minus, c.binary]),
    [["a b.ts", undefined, "changed", 3, 1, false], ["x.png", undefined, "added", 0, 0, true], ["new.ts", "old.ts", "renamed", 2, 0, false]]);
  assert.deepEqual(parseChanges("", ""), []);
});

test("changes of a branch: every kind of file, and never the text of a whole folder", async (t) => {
  const dir = mkdtempSync(join(HOME, ".cache", "dash-test-")), g = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
  t.after(() => rmSync(dir, { recursive: true }));
  const put = (name: string, text: string | Buffer) => writeFileSync(join(dir, name), text);
  g("init", "-q", "-b", "main"); mkdirSync(join(dir, "one")); put("one/only.ts", "x\n"); put("keep.ts", "one\ntwo\n"); put("gone.ts", "x\n"); put("old.ts", "1\n2\n3\n4\n5\n"); g("add", "-A"); g("commit", "-qm", "first");
  g("switch", "-qc", "work"); put("one/only.ts", "y\n"); put("keep.ts", "one\nTWO\n"); renameSync(join(dir, "old.ts"), join(dir, "new.ts")); rmSync(join(dir, "gone.ts")); g("add", "-A"); g("commit", "-qm", "second");
  mkdirSync(join(dir, "a")); put("a/fresh file.ts", "p\nq"); put("a/pic.png", Buffer.from([1, 0, 2])); put("keep.ts", "one\nTWO\nthree\n");
  const [f, ...rest] = await readChanges([join(dir, "a"), dir, "/etc", join(dir, "not-there")]);
  assert.deepEqual([rest.length, f.path, f.branch, f.base, f.commits], [0, dir, "work", "main", 1]);
  const line = (c: (typeof f.branchFiles)[number]) => [c.path, c.kind, c.plus, c.minus, c.binary];
  assert.deepEqual(f.branchFiles.map(line), [["gone.ts", "deleted", 0, 1, false], ["keep.ts", "changed", 2, 1, false], ["new.ts", "renamed", 0, 0, false], ["one/only.ts", "changed", 1, 1, false], ["a/fresh file.ts", "untracked", 2, 0, false], ["a/pic.png", "untracked", 0, 0, true]]);
  assert.deepEqual(f.openFiles.map((c) => c.path), ["keep.ts", "a/fresh file.ts", "a/pic.png"]);
  assert.deepEqual(await readDiff(dir, "branch", "keep.ts"), { text: "@@ -1,2 +1,3 @@\n one\n-two\n+TWO\n+three", cut: false, files: [{ lines: 5, file: "one\nTWO\nthree\n" }] });
  assert.deepEqual(await readDiff(dir, "open", "keep.ts"), { text: "@@ -1,2 +1,3 @@\n one\n TWO\n+three", cut: false, files: [{ lines: 4, file: "one\nTWO\nthree\n" }] });
  assert.deepEqual(await readDiff(dir, "branch", "gone.ts"), { text: "@@ -1 +0,0 @@\n-x", cut: false, files: [{ lines: 2, file: null }] });
  assert.match((await readDiff(dir, "open", "a/fresh file.ts") as { text: string }).text, /^@@ .*\n\+p\n\+q\n\\ No newline/);
  assert.deepEqual(await readDiff(dir, "branch", "new.ts", "old.ts"), { text: "", cut: false, files: [] });
  for (const other of [".", "", "one", "one/", "./keep.ts", "/etc/hostname", "../x", "*.ts", ":/"]) assert.equal(await readDiff(dir, "branch", other).catch(() => "missing"), WINDOWS && other === ":/" ? "hidden" : "missing", other);
  // A link can lead to any file of the computer. Git shows its address, and the page never gets what is behind it.
  symlinkSync("keep.ts", join(dir, "link.txt")); symlinkSync("keep.ts", join(dir, "was.txt")); g("add", "was.txt"); g("commit", "-qm", "third");
  for (const [scope, name] of [["open", "link.txt"], ["branch", "was.txt"]] as const) { const d = await readDiff(dir, scope, name) as FileDiff; assert.match(d.text, /\+keep\.ts/); assert.equal(d.files[0].file, null, name); }
  // Too long for colours: the lines are there, the file is not.
  put("keep.ts", `one\nTWO\n${"x".repeat(400_001)}\n`); const long = await readDiff(dir, "open", "keep.ts") as FileDiff; assert.deepEqual([long.cut, long.files[0].file], [true, null]);
  assert.equal(gitTop(join(dir, "not-there")), null);
});

test("a conversation tells the folders it worked in, the latest first", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "trace-")), "s.jsonl"), use = (name: string, input: object) => JSON.stringify({ cwd: `${DISK}/start`, message: { content: [{ type: "tool_use", name, input }] } });
  const pr = (n: number) => JSON.stringify({ type: "pr-link", prUrl: `https://github.com/a/b/pull/${n}` });
  writeFileSync(path, [use("Edit", { file_path: `${DISK}/w1/a.ts` }), pr(1), pr(2), pr(1), use("Write", { file_path: `${DISK}/w2/b.ts` }), use("Read", { file_path: `${DISK}/w3/c.ts` }), use("Bash", { command: `cd ${DISK}/w4/x && git status` }), '{"half'].join("\n"));
  assert.deepEqual(await trace(path), { edited: [`${DISK}/w2`, `${DISK}/w1`], visited: [`${DISK}/w4/x`, `${DISK}/start`], prs: [{ on: "github", repo: "a/b", number: 1 }, { on: "github", repo: "a/b", number: 2 }], commits: [] });
});

test("the folders of a command, also behind a name", () => {
  assert.deepEqual(foldersIn("W=$HOME/dev/x; [ -e $W ] || exit; git worktree add $W && cd $W && ls"), [`${HOME}/dev/x`]);
  assert.deepEqual(foldersIn(`A=${DISK}/a\ncd "$A/b c" && cd \${A}-icons; (cd ~/y)`), [`${DISK}/a/b c`, `${DISK}/a-icons`, `${HOME}/y`]);
  assert.deepEqual(foldersIn(`D=$(mktemp -d); cd $D; cd $OTHER/x; cd web; echo cd ${DISK}/no`), []);
});

test("what a session committed stays after the merge, without the commits of others", async (t) => {
  const dir = mkdtempSync(join(HOME, ".cache", "dash-test-")), tree = `${dir}-tree`; t.after(() => { rmSync(dir, { recursive: true }); rmSync(tree, { recursive: true, force: true }); });
  const at = (cwd: string, when: number, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `${when} +0000`, GIT_AUTHOR_DATE: `${when} +0000` } });
  const T = 1_790_000_000, put = (cwd: string, name: string, text: string) => writeFileSync(join(cwd, name), text), commit = (cwd: string, when: number, title: string) => { at(cwd, when, "add", "-A"); at(cwd, when, "commit", "-qm", title); };
  at(dir, T, "init", "-q", "-b", "main"); put(dir, "a.ts", "1\n2\n3\n4\n5\n6\n7\n8\n9\n"); commit(dir, T, "first");
  at(dir, T, "worktree", "add", "-q", "-b", "work", tree);
  put(tree, "a.ts", "ONE\n2\n3\n4\n5\n6\n7\n8\n9\n"); put(tree, "new.ts", "x\n"); commit(tree, T + 100, "mine one");
  put(tree, "a.ts", "ONE\n2\n3\n4\nother\n6\n7\n8\n9\n"); put(tree, "theirs.ts", "x\n"); commit(tree, T + 200, "of another session");
  put(tree, "a.ts", "ONE\n2\n3\n4\nother\n6\n7\n8\nNINE\n"); commit(tree, T + 300, "mine two");
  put(tree, "same-second.ts", "x\n"); commit(tree, T + 300, "of another session, in the same second");
  at(dir, T + 400, "merge", "-q", "--ff-only", "work"); at(dir, T + 400, "worktree", "remove", tree); at(dir, T + 400, "branch", "-d", "work");
  assert.deepEqual((await readChanges([dir, tree])).map((f) => [f.branchFiles.length, f.mine.length]), [[0, 0]]); // Git alone has nothing to compare

  const log = join(mkdtempSync(join(tmpdir(), "trace-")), "s.jsonl"), line = (when: number, block: object) => JSON.stringify({ cwd: dir, timestamp: new Date(when * 1000).toISOString(), message: { content: [block] } });
  const run = (id: string, when: number, command: string, said: string) => [line(when - 1, { type: "tool_use", id, name: "Bash", input: { command } }), line(when + 1, { type: "tool_result", tool_use_id: id, content: said })];
  writeFileSync(log, [...run("1", T + 100, "git commit -qm 'mine one'", ""), ...run("2", T + 300, "git -C x commit -qF message.txt && git log -1", `${at(dir, T, "log", "--format=%h", "--grep=mine two").trim()} it is in`), ...run("3", T + 200, "git status", "of another session"),
    ...run("1", T + 100, "git commit -qm 'mine one'", "").map((l) => l.replace(/"timestamp":"[^"]+",/, ""))].join("\n")); // Claude Code writes some lines a second time, without a time
  const { commits } = await trace(log);
  assert.equal(commits.length, 2);
  const [f, ...rest] = await readChanges([dir, tree], commits);
  assert.deepEqual([rest.length, f.branchFiles.length, f.mineCommits, f.mine.map((c) => [c.path, c.kind, c.plus, c.minus])], [0, 0, 2, [["a.ts", "changed", 2, 2], ["new.ts", "added", 1, 0]]]);
  const { text, files } = await readDiff(dir, "session", "a.ts", undefined, commits) as FileDiff;
  assert.deepEqual(files.map((x) => x.file!.replace(/\n/g, " ")), ["ONE 2 3 4 5 6 7 8 9 ", "ONE 2 3 4 other 6 7 8 NINE "], "each part has the file of its own commit"); assert.equal(files.reduce((n, x) => n + x.lines, 0), text.split("\n").length);
  assert.match(text, /\+ONE[^]*\n@@ [^]*\+NINE/); assert.doesNotMatch(text, /\+other|^diff|^index/m);
  for (const other of ["theirs.ts", "same-second.ts", ".", "", "../x"]) assert.equal(await readDiff(dir, "session", other, undefined, commits).catch(() => "missing"), "missing", other);
  assert.equal(await readDiff(dir, "session", "a.ts"), "missing");

  // The session only knows a worktree inside the repo that is gone. The repo still has its commits; what lies open there is not from this session.
  put(dir, "open.ts", "x\n");
  const inside = join(dir, ".worktrees", "gone", "src");
  assert.deepEqual((await readChanges([inside], commits)).map((x) => [x.path, x.branch, x.branchFiles.length, x.openFiles.length, x.mineCommits, x.mine.length]), [[dir, "", 0, 0, 2, 2]]);
  assert.deepEqual([await readChanges([inside]), await readChanges([inside], [{ from: T + 900, to: T + 901, said: "git commit" }])], [[], []]);
  assert.deepEqual((await readChanges([dir, inside], commits)).map((x) => [x.path, x.openFiles.length, x.mineCommits]), [[dir, 1, 2]]); // once, not twice
});

test("only real images can be opened", async () => {
  const dir = mkdtempSync(join(tmpdir(), "img-"));
  for (const n of ["2.png", "10.png", "note.txt", "x.svg"]) writeFileSync(join(dir, n), "x");
  symlinkSync(join(dir, "note.txt"), join(dir, "trick.png"));
  const kind = async (n: string) => { const r = await findImage(dir, n); return typeof r === "string" ? r : r.type; };
  assert.deepEqual(await Promise.all(["2.png", "trick.png", "note.txt", "x.svg", "none.png", "."].map(kind)), ["image/png", "not-image", "not-image", "not-image", "missing", "missing"]);
  assert.deepEqual(await imagesBeside(join(dir, "2.png")), ["2.png", "10.png", "trick.png"]);
});

test("search over all conversations gives the newest first and only text you can see", async () => {
  const dir = mkdtempSync(join(tmpdir(), "all-")), file = (name: string, mtime: number, line: object) => { writeFileSync(join(dir, name), `${JSON.stringify(line)}\n`); return { path: join(dir, name), mtime }; };
  const said = (content: string) => ({ type: "user", message: { role: "user", content } });
  const files = [file("old", 1, said("the Avatar hub")), file("new", 3, said('an "avatar hub" again')), file("hidden", 4, { type: "other", note: "avatar hub" }), file("none", 5, said("hello"))];
  const names = async (q: string, limit?: number) => { const r = await searchAll(files, q, new AbortController().signal, limit); return [...r.hits.map((h) => h.path.split("/").pop()), r.more]; };
  assert.deepEqual(await names("avatar HUB"), ["new", "old", false]);
  assert.deepEqual(await names("avatar hub", 1), ["new", true]);
  assert.deepEqual(await names('"avatar hub"'), ["new", false]);
  assert.deepEqual(await names("zzz"), [false]);
});

test("saved prompts: each profile has its own, and one is not saved twice", async () => {
  process.env.DASHBOARD_PROMPTS_FILE = join(mkdtempSync(join(tmpdir(), "prompts-")), "p.json");
  const { addPrompt, removePrompt, savedPrompts } = await import("../src/prompts.ts");
  assert.deepEqual(addPrompt("acme", "check the PR"), ["continue", "check the PR"]);
  assert.deepEqual([addPrompt("acme", "check the PR")!.length, removePrompt("acme", "continue")], [2, ["check the PR"]]);
  assert.deepEqual(savedPrompts("private"), ["continue"]);
  for (let i = 0; i < 29; i++) addPrompt("private", `p${i}`);
  assert.equal(addPrompt("private", "one too many"), null);
});

test("marks: a pin follows the session after /clear, and a changed file loses its tick", async () => {
  process.env.DASHBOARD_STATE_DIR = mkdtempSync(join(tmpdir(), "marks-"));
  const { moveMarks, pins, setPin, setTell, setViewed, tells, viewedIn } = await import(`../src/marks.ts?${Date.now()}`);
  setPin("acme", "a", true); setPin("acme", "b", true); setPin("acme", "a", false); setPin("private", "c", true); setTell("b", true);
  moveMarks("b", "b2");
  assert.deepEqual([pins("acme"), pins("private"), tells()], [["b2"], ["c"], ["b2"]]);
  const dir = mkdtempSync(join(tmpdir(), "seen-"));
  setViewed(dir, "x.ts", "1"); setViewed(dir, "y.ts", "2"); setViewed(dir, "x.ts", null);
  assert.deepEqual([[...viewedIn(dir)], [...viewedIn("/not/there")]], [[["y.ts", "2"]], []]);
});

test("marks: after /clear the list knows where the work goes on", async () => {
  process.env.DASHBOARD_STATE_DIR = mkdtempSync(join(tmpdir(), "marks-"));
  const { clearedIn, moveMarks } = await import(`../src/marks.ts?${Math.random()}`), s = (id: string) => ({ id });
  moveMarks("a", "a2");
  assert.deepEqual([clearedIn([s("a")]).a.to, clearedIn([s("a2")]).a.to, clearedIn([s("x")])], ["a2", "a2", {}]);
});

test("a session closes without a question only when nothing stops with it", () => {
  const dev: Work = { id: "1", kind: "Command", title: "npm run dev", detail: "", background: true };
  assert.equal(whatStops({ status: "idle", workNow: [] }), null);
  assert.deepEqual(whatStops({ status: "idle", workNow: [dev] }), { status: "idle", work: ["npm run dev"] });
  assert.deepEqual(whatStops({ status: "busy", workNow: [] }), { status: "busy", work: [] });
  assert.deepEqual(whatStops({ status: "needs-you", workNow: [] }), { status: "needs-you", work: [] });
});

test("the usage warning comes once for each 5-hour window", () => {
  const now = Date.parse("2026-01-01T10:00:00Z"), at = (used: number, time: string) => ({ used, resets: `2026-01-01T${time}Z` });
  assert.equal(nearLimit([null, at(79, "12:00:00")], 0, now, 80), null);
  const first = nearLimit([at(81, "12:00:00"), at(83, "12:00:00")], 0, now, 80)!;
  assert.equal(first.used, 83);
  assert.equal(nearLimit([at(90, "12:00:01")], first.until, now, 80), null, "the same window, told a moment apart");
  assert.equal(nearLimit([at(85, "17:00:00")], first.until, now, 80)?.used, 85, "the next window");
  assert.equal(nearLimit([at(99, "09:00:00")], 0, now, 80), null, "a window that ended");
});

test("three starts in two minutes open nothing by themselves", () => {
  assert.deepEqual([isLoop([1_000, 50_000, 100_000], 100_000), isLoop([1_000, 100_000], 100_000), isLoop([1_000, 200_000, 300_000], 300_000)], [true, false, false]);
});

test("work that a restart cut off is news, also at the first look", () => {
  const s: Session = { id: "a", profile: "acme", title: "Fix login", cwd: `${DISK}/x`, control: "full", status: "needs-you", updatedAt: 0, answeredAt: 0, line: "", prs: [], halted: true };
  assert.deepEqual(news(news(null, [s]).known, [s]).news.map((n) => n.note.body), ["Stopped by a restart · Acme"]);
});

test("the usage warning follows its setting, and 0 is off", () => {
  const now = Date.parse("2026-01-01T10:00:00Z"), at = [{ used: 91, resets: "2026-01-01T12:00:00Z" }];
  assert.deepEqual([70, 90, 0].map((level) => nearLimit(at, 0, now, level)?.used ?? null), [91, 91, null]);
  assert.equal(nearLimit([{ used: 75, resets: "2026-01-01T12:00:00Z" }], 0, now, 80), null);
});

test("settings: only known values are saved, one change does not undo another, a broken file gives the first ones", async () => {
  const { DIR: dir } = await import("../src/state.ts"); // the test folder of fresh-state
  const fresh = () => import(`../src/settings.ts?${Math.random()}`);
  const a = await fresh();
  assert.deepEqual(a.settings(), { ...a.FIRST, start: { acme: a.PLAIN, "private": a.PLAIN } });
  assert.deepEqual([["warnAt", 85], ["days", "7"], ["steps", "half"], ["quiet", { from: "25:00", to: "07:00", zone: "UTC" }], ["quiet", { from: "07:00", to: "07:00", zone: "UTC" }], ["quiet", { from: "22:00", to: "07:00", zone: "Nowhere" }], ["start", {}], ["__proto__", {}], ["constructor", 1], [7, 1]].map(([k, v]) => a.change(k, v)), Array(10).fill(null));
  assert.deepEqual([a.change("mode", "bypassPermissions", "acme"), a.change("effort", "huge", "acme"), a.change("model", "a b", "acme"), a.change("warnAt", 90, "acme"), a.change("worktree", true)], Array(5).fill(null));
  a.change("warnAt", 90); a.change("quiet", { from: "22:00", to: "07:00", zone: "Asia/Bangkok", more: 1 }); a.change("mode", "plan", "acme"); a.change("worktree", true, "private");
  const b = (await fresh()).settings();
  assert.deepEqual([b.warnAt, b.quiet, b.start.acme.mode, b.start.acme.worktree, b.start["private"].worktree, b.days], [90, { from: "22:00", to: "07:00", zone: "Asia/Bangkok" }, "plan", false, true, 14]);
  assert.deepEqual([a.FIRST.start, a.PLAIN.mode], [{}, ""], "the first values stay as they are");
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ warnAt: 5, days: 30, start: { acme: { mode: "root", effort: "high" } } }));
  const c = (await fresh()).settings();
  assert.deepEqual([c.warnAt, c.days, c.start.acme.mode, c.start.acme.effort], [80, 30, "", "high"]);
});

test("quiet hours go over midnight, in the time zone of the device", async () => {
  const { isQuiet } = await import("../src/settings.ts"), at = (t: string) => new Date(`2026-01-01T${t}:00Z`);
  const night = { from: "22:00", to: "07:00", zone: "Asia/Bangkok" }, lunch = { from: "12:00", to: "13:00", zone: "UTC" };
  assert.deepEqual(["14:59", "15:00", "17:00", "23:59", "00:00"].map((t) => isQuiet(night, at(t))), [false, true, true, true, false]);
  assert.deepEqual(["11:59", "12:00", "12:59", "13:00"].map((t) => isQuiet(lunch, at(t))), [false, true, true, false]);
  assert.equal(isQuiet(null), false);
});

test("in quiet hours nothing is told, and what still waits is told after them", () => {
  const s = (id: string, status: Session["status"], answeredAt = 0): Session => ({ id, profile: "acme", title: id, cwd: `${DISK}/x`, control: "full", status, updatedAt: 0, answeredAt, line: "", prs: [] });
  const known = news(null, [s("a", "busy"), s("b", "busy"), s("c", "busy")]).known;
  const night = news(known, [s("a", "needs-you"), s("b", "idle", 5), s("c", "needs-you")], true);
  assert.deepEqual(night.news, []);
  assert.deepEqual(news(night.known, [s("a", "needs-you"), s("b", "idle", 5), s("c", "idle", 6)]).news.filter((n) => n.kind === "need").map((n) => n.note.title), ["a"]);
});

test("an answer that ends with a question rings like a request, once", () => {
  const s = (status: Session["status"], more: object = {}) => ({ id: "a", profile: "acme", title: "a", cwd: `${DISK}/x`, control: "full" as const, status, updatedAt: 0, answeredAt: 0, line: "", prs: [], ...more }), asks = { asks: true as const, question: "Shall I delete the secret table?" };
  const one = news(news(null, [s("busy")]).known, [s("idle", asks)]), two = news(one.known, [s("idle", asks)]), three = news(two.known, [s("idle", asks)]);
  assert.deepEqual([one.news.length, two.news.map((n) => [n.kind, n.over, n.note.body.split(" · ")[0]]), three.news.length], [0, [["need", true, "Has a question"]], 0]); assert.ok(!JSON.stringify(two.news).includes("secret"), "the question stays off the lock screen");
  const other = { ...asks, control: "view" as const }; assert.deepEqual(news(news(news(null, [s("busy", other)]).known, [s("idle", other)]).known, [s("idle", other)]).news, [], "you sit at that other program");
});

test("a session is unused only when nothing runs or waits", async () => {
  const { isUnused } = await import("../src/live.ts"), h = 3_600_000, s = (status: string, work: unknown[], updatedAt: number) => ({ status, work, updatedAt });
  assert.deepEqual([isUnused(s("idle", [], 0), 2, 2 * h), isUnused(s("idle", [], 1), 2, 2 * h), isUnused(s("idle", [], 0), 0, 99 * h), isUnused(s("idle", [1], 0), 2, 9 * h), isUnused(s("needs-you", [], 0), 2, 9 * h), isUnused(s("busy", [], 0), 2, 9 * h)], [true, false, false, false, false, false]);
});

test("the program that has a session open is named, for a terminal the one that it is in", () => {
  assert.deepEqual(nameHolder("claude-desktop", ["/home/a/.vscode-server/node x"]), { app: "Claude Desktop", terminal: false });
  assert.deepEqual(nameHolder("cli", ["/bin/bash", "/home/a/.local/bin/herdr server", "/init"]), { app: "herdr", terminal: true });
  assert.deepEqual(["tmux new -s a", "SCREEN -S a", "/home/a/.vscode-server/bin/node x", "sshd: a@pts/1", "vim herdr.md"].map((l) => nameHolder("cli", ["-bash", l]).app), ["tmux", "screen", "VS Code", "", ""]);
  assert.deepEqual([nameHolder("sdk-ts", []), nameHolder("", [])].map((h) => h.app), ["another program", "another program"]);
});

test("a program is closed only when it is still the one that has the session open", async () => {
  const stat = parseStat(`42 (a) S 9 (b)) S 7 ${Array.from({ length: 17 }, (_, i) => i).join(" ")} 5555 1 2`);
  assert.deepEqual(stat, { state: "S", parent: 7, start: "5555" });
  const note = { sessionId: "x", procStart: "5555", kind: "interactive", entrypoint: "cli" };
  assert.equal(isHolder(note, stat, "x"), true);
  assert.deepEqual([isHolder(note, { ...stat, start: "6666" }, "x"), isHolder(note, stat, "y"), isHolder({ ...note, kind: "bg" }, stat, "x"), isHolder(null, stat, "x"), isHolder(note, null, "x"), isHolder({}, stat, "x")], [false, false, false, false, false, false], "a reused number, another session, a background session, nothing known");
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"]);
  try {
    await assert.rejects(endHolder("private", child.pid!, "x"), WINDOWS ? /without force/ : /has changed. Nothing was closed/);
    assert.equal(await isOver(child.pid!), false, "a process that Claude Code did not write down goes on");
    assert.equal(await isOver(child.pid!, "1"), true, "the same number with another start is another process");
  } finally { child.kill(); }
});

test("a session keeps the model and effort that you chose after it closes", () => {
  const DAY = 86_400_000;
  assert.deepEqual([chosenFor("m1"), chosenFor("constructor")], [{}, {}]);
  rememberChosen("m0", { model: "opus" }, Date.now() - 61 * DAY); rememberChosen("m1", { model: "sonnet", effort: "low" });
  assert.deepEqual([chosenFor("m0"), chosenFor("m1")], [{}, { model: "sonnet", effort: "low" }]);
  rememberChosen("m1", { effort: "high" }); rememberChosen("m1", {}); rememberChosen("m2", chosenFor("m1"));
  assert.deepEqual([chosenFor("m1"), chosenFor("m2")], [{ model: "sonnet", effort: "high" }, { model: "sonnet", effort: "high" }]);
  rememberChosen("m1", { model: "default" }); assert.deepEqual(chosenFor("m1"), { effort: "high" }, "the default is no model to start with");
  rememberChosen("m2", { effort: "" }); assert.deepEqual(chosenFor("m2"), { model: "sonnet" });
  assert.deepEqual(["/effort high", "/effort auto ", "/effort huge", "/effort", "say /effort high"].map(typedEffort), ["high", "", null, null, null]);
  const file = readdirSync(DIR).find((f) => /^chosen-\d+\.json$/.test(f))!;
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(DIR, file), "utf8")).of).sort(), ["m1", "m2"]);
});

test("an answer from another program counts more than an older choice from here", () => {
  const now = Date.now(), line = (at: number, more: object = {}) => ({ type: "assistant", timestamp: new Date(at).toISOString(), effort: "high", message: { model: "claude-haiku-5-5" }, ...more });
  const choose = (id: string) => rememberChosen(id, { model: "sonnet", effort: "low" }, now - 60_000), mine = { model: "sonnet", effort: "low" };
  choose("n1"); assert.deepEqual(chosenAfter("n1", [line(now - 90_000)]), mine, "the choice is newer");
  assert.deepEqual(chosenAfter("n1", [line(now - 30_000), { type: "user" }]), { effort: "high" }, "Claude Code goes back to the model by itself");
  renewChosen("n1"); assert.deepEqual(chosenAfter("n1", [line(now - 30_000)]), { effort: "high" }, "the old model does not come back later");
  for (const [i, more] of [{ timestamp: undefined }, { effort: undefined }, { effort: 5 }, { isSidechain: true }, { message: { model: "<synthetic>" } }, { message: undefined }].entries()) {
    choose(`n2${i}`); assert.deepEqual(chosenAfter(`n2${i}`, [line(now - 30_000, more)]), mine, JSON.stringify(more));
  }
  choose("n3"); assert.deepEqual(chosenAfter("n3", []), mine);
  choose("n4"); renewChosen("n4"); assert.deepEqual(chosenAfter("n4", [line(now - 30_000)]), mine, "answers here renew the choice");
  renewChosen("n5"); assert.deepEqual(chosenAfter("n5", [line(now)]), {}, "without a choice nothing is set");
});
