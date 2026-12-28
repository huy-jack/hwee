import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Item } from "../src/transcript.ts";

const dir = mkdtempSync(join(tmpdir(), "codex-")), log = join(dir, "log"), day = join(dir, "sessions", "2026", "12", "28");
mkdirSync(day, { recursive: true }); writeFileSync(log, "");
writeFileSync(join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), JSON.stringify({ profiles: [{ id: "main", name: "Main", dir: join(dir, "claude"), sendsTo: ["codex", "other"] }, { id: "other", name: "Other", dir: join(dir, "other") }, { id: "codex", name: "Codex", agent: "codex", dir, sendsTo: ["main"] }, { id: "bad", agent: "codex", dir: null }] }));
Object.assign(process.env, { DASHBOARD_CODEX_BIN: join(import.meta.dirname, "../scripts/fake-codex.ts"), DASHBOARD_NO_GROUPS: "1", FAKE_LOG: log });
const { linesOf, plainCommand } = await import("../src/codex-lines.ts"), { codexTurn } = await import("../src/codex-files.ts");
const { LiveSession, catalog, live } = await import("../src/live.ts"), { DENIED } = await import("../src/codex.ts"), { claudeEnv, maySend, parseProfiles, profileIds, sessionEnv } = await import("../src/profile.ts");
const { listAll } = await import("../src/list.ts"), { claude } = await import("../src/sessions.ts"), { findTranscript, readTail, toItems } = await import("../src/transcript.ts"), { earlierPrompts, searchConversation } = await import("../src/extras.ts"), { earlier } = await import("../src/earlier.ts"), { findServers } = await import("../src/connect.ts"), { loginCommand, removeProfile, saveProfile, shown } = await import("../src/profiles.ts");
const { bookOf } = await import("../src/results.ts"), { mentionsOf } = await import("../src/clean.ts"), { filesOf } = await import("../src/files.ts"), { recall } = await import("../src/recall.ts"), { canHoldKeys } = await import("../src/secrets.ts");
after(() => { for (const s of live.values()) s.close(); });

const until = async (is: () => unknown) => { for (const end = Date.now() + 5_000; !is(); await new Promise((r) => setTimeout(r, 5))) if (Date.now() > end) throw new Error(`Waited too long: ${is}`); };
const told = (method: string) => readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.method === method).map((m) => m.params);
const replies = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => !m.method).map((m) => m.result ?? m.error);
const short = (items: Item[]) => items.map((i) => (i.kind === "tool" ? `${i.name} ${i.summary}` : i.kind === "result" ? `= ${i.text}`.trim() : i.kind === "shell" ? `! ${i.command}` : `${i.kind} ${i.text}`));
async function open(more: object = {}) {
  writeFileSync(log, "");
  const s = new LiveSession({ profile: "codex", cwd: process.cwd(), title: "T", mode: "default", ...more });
  await s.ready();
  return s;
}
/** Sends it, and waits for the end of that turn. */
const turn = async (s: Awaited<ReturnType<typeof open>>, text: string) => { s.say(text, []); await until(() => s.status === "idle"); };

test("the card shows the command that runs, and all of it when that is not sure", () => {
  assert.equal(plainCommand("/bin/zsh -lc 'npm test'"), "npm test"); assert.equal(plainCommand(["/bin/bash", "-lc", "a && b"]), "a && b");
  assert.equal(plainCommand(`/bin/zsh -lc "echo 'a' \\"b\\""`), `echo 'a' "b"`); assert.equal(plainCommand(`/bin/zsh -lc 'it'\\''s'`), "it's"); assert.equal(plainCommand("/bin/zsh -lc ls"), "ls");
  for (const all of ["/bin/zsh -lc 'a' 'b'", "/bin/zsh -lc 'a", "rm -rf x", "/bin/zsh -c", "/bin/sh -c echo|cat", "/bin/sh -c echo>out", "/bin/sh -c echo&&date", "/bin/sh -c 'a';b", "/bin/sh -c $X", '/bin/sh -c "a $(b)"', "date;/bin/sh -c ls", "/tmp/x/sh -lc ls", "/bin/sh -c a\\\nb"]) assert.equal(plainCommand(all), all);
  assert.equal(plainCommand(["rm", "a b"]), 'rm "a b"'); assert.equal(plainCommand(["/tmp/x/sh", "-lc", "ls"]), "/tmp/x/sh -lc ls");
});

const ID = "01a00000-0000-7000-8000-0000000000aa", file = join(day, `rollout-2026-12-28T01-02-03-${ID}.jsonl`), item = (item: object, turn_id = "t1") => ({ timestamp: "2026-12-28T01:02:03.000Z", type: "event_msg", payload: { type: "item_completed", turn_id, item } });
const write = (path: string, lines: object[]) => writeFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
write(file, [
  { type: "session_meta", payload: { id: ID, source: "cli", cwd: "/p", base_instructions: "x".repeat(70_000) } },
  { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions" }] } },
  { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<bash-input>echo hi</bash-input>\n<bash-stdout>hi</bash-stdout><bash-stderr></bash-stderr>" }] } },
  item({ type: "UserMessage", id: "u-item", client_id: "u1", content: [{ type: "text", text: "Fix the test" }, { type: "image", image_url: "data:image/png;base64,AAAA" }] }),
  item({ type: "Reasoning", id: "r1", summary_text: [] }),
  item({ type: "CommandExecution", id: "e1", command: ["/bin/zsh", "-lc", "npm test"], status: "failed", exit_code: 1, aggregated_output: "1 failed" }),
  item({ type: "FileChange", id: "e2", changes: { "/p/a.ts": { type: "update", unified_diff: "@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n c\n", move_path: null }, "/p/n.ts": { type: "add", content: "new\n" } }, status: "completed" }),
  item({ type: "McpToolCall", id: "e3", server: "docs", tool: "find", arguments: { query: "x" }, status: "failed", error: { message: "no login" } }),
  item({ type: "AgentMessage", id: "msg_1", content: [{ type: "Text", text: "It passes now." }] }),
  { type: "event_msg", payload: { type: "turn_aborted" } }, { type: "compacted", payload: { message: "" } },
  item({ type: "AgentMessage", id: "odd", text: { a: 1 } }), item({ type: "UserMessage", id: "odd", content: [{ type: "text", text: 7 }] }), { type: "event_msg", payload: { type: "item_completed", item: null } }, { type: "session_meta", payload: { cwd: 5 } }, { type: "new", payload: 1 },
]);

test("a saved conversation of Codex reads like one of Claude Code", async () => {
  assert.equal(await findTranscript("codex", ID), file); assert.equal(await findTranscript("codex", "11111111-1111-4111-8111-111111111111"), null);
  const { items } = await readTail(file);
  assert.deepEqual(short(items), ["! echo hi", "user Fix the test\n[image]", "Bash npm test", "= Exit code 1\n1 failed", "Edit /p/a.ts, /p/n.ts", "=", "mcp__docs__find x", "= no login", "text It passes now.", "note Stopped.", "note Older messages were summarized here."]);
  assert.equal(items.find((i) => i.kind === "tool" && i.name === "Edit" ? i.diff : undefined) && (items[4] as { diff: string }).diff, " /p/a.ts\n-a\n+b\n …\n c\n /p/n.ts\n+new");
  assert.equal((items[1] as { uuid: string }).uuid, "u1"); assert.equal(await codexTurn(file, "msg_1"), "t1");
  assert.deepEqual((await searchConversation(file, "passes")).map((m) => m.who), ["claude"]);
  assert.deepEqual(short((await earlier(file, "msg_1"))!.items).slice(-2), ["mcp__docs__find x", "= no login"]);
  assert.match(short(linesOf({ type: "session_meta", payload: { history_base: {} } }).flatMap(toItems))[0], /goes on from a copy/);
});
test("the list has what you started, with the name you gave it, and no program that asked Codex", async () => {
  for (const [n, source] of [["bb", "exec"], ["cc", { subagent: {} }]] as const) write(join(day, `rollout-2026-12-28T01-02-04-01a00000-0000-7000-8000-0000000000${n}.jsonl`), [{ type: "session_meta", payload: { source, cwd: "/p" } }, item({ type: "UserMessage", id: "u", content: [{ type: "text", text: "x" }] })]);
  const list = async () => (await listAll("codex", [])).sessions.map((s) => [s.id, s.title, s.cwd, s.line, s.control]);
  assert.deepEqual(await list(), [[ID, "Fix the test", "/p", "It passes now.", "resume"]]);
  appendFileSync(join(dir, "session_index.jsonl"), `${JSON.stringify({ id: ID, thread_name: "Old" })}\n${JSON.stringify({ id: ID, thread_name: "My name" })}\n`);
  assert.equal((await list())[0][1], "My name", "a new name, and the conversation itself did not change");
});
test("a profile of Codex never starts Claude Code with the normal login", async () => {
  assert.deepEqual(profileIds(), ["main", "other", "codex"], "one without a folder is left out");
  assert.deepEqual(claudeEnv("codex", { PATH: "/bin", CLAUDE_CONFIG_DIR: "/x", ANTHROPIC_API_KEY: "k", CODEX_HOME: "/wrong", OPENAI_API_KEY: "k" }), { PATH: "/bin", CODEX_HOME: dir });
  assert.throws(() => sessionEnv("codex"), /uses Codex/); await assert.rejects(claude("codex", ["agents"]), /uses Codex/);
  assert.equal((await findServers("codex")).Linear.state, "none");
  assert.equal(loginCommand({ dir: `${homedir()}/.codex`, agent: "codex" }), "CODEX_HOME=~/.codex codex login");
  assert.deepEqual(parseProfiles('{"profiles":[{"id":"a","dir":"~/.codex"},{"id":"c","dir":"~/.codex/."},{"id":"b","dir":"~/.claude-b"}]}').map((p) => p.agent), ["codex", "codex", undefined], "the folder of Codex is never one of Claude Code");
  const added = saveProfile({ name: "Added", dir: "~/.codex" }); assert.equal(JSON.parse(readFileSync(join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), "utf8")).profiles.at(-1).agent, "codex"); removeProfile(added, []);
  assert.throws(() => saveProfile({ name: "New", agent: "codex", dir: "~/.claude" }), /~\/\.codex/);
});

test("no conversation goes to Codex or comes from it, also when the file of the profiles says so", () => {
  assert.equal(maySend("main", "other"), true); assert.equal(maySend("main", "codex"), false); assert.equal(maySend("codex", "main"), false);
  assert.deepEqual(shown().map((p) => p.agent), [undefined, undefined, "codex"], "the page hides the choice by this");
});
test("the card about a session has your first message to Codex", async () => { assert.equal((await recall("codex", ID, file)).first, "Fix the test"); });
test("the files and pictures of a conversation of Codex: the panel has them, and the clean-up knows that an answer shows them", async () => {
  const home = realpathSync(dir), path = join(day, "rollout-2026-12-28T01-02-05-01a00000-0000-7000-8000-0000000000dd.jsonl");
  for (const name of ["proof.png", "report.pdf", "note.md"]) writeFileSync(join(home, name), "x");
  write(path, [{ type: "session_meta", payload: { source: "cli", cwd: home } }, item({ type: "UserMessage", id: "u", client_id: "u", content: [{ type: "text", text: "Make a report" }] }),
    item({ type: "FileChange", id: "e", changes: { [join(home, "note.md")]: { type: "add", content: "x" } }, status: "completed" }),
    item({ type: "AgentMessage", id: "msg_2", content: [{ type: "Text", text: `See [report.pdf](<${home}/report.pdf>).\n\n![proof](${home}/proof.png) and proof.png` }] })]);
  const { seen, told } = await bookOf(path);
  assert.ok((await mentionsOf(seen)).has(join(home, "proof.png"))); assert.deepEqual(seen.says.map((x) => [x.uuid, x.cwd, x.ends]), [["msg_2", home, true]], "a short name starts from the folder of the session");
  assert.deepEqual((await filesOf(path)).files.map((f) => f.name).sort(), ["note.md", "report.pdf"]); assert.equal(told.turns.length, 1);
  assert.deepEqual(await earlierPrompts("codex", home, path), ["Make a report"], "the arrow up brings it back");
});
test("the settings and the conversations of Codex stay closed, in any folder, and its pictures open", () => {
  for (const home of [join(homedir(), ".codex"), join(homedir(), ".codex-work"), dir]) {
    for (const path of ["auth.json", "config.toml", "config.toml.bak", "hooks.json.1.bak", "history.jsonl", "session_index.jsonl", "state_5.sqlite", "logs_2.sqlite-wal", "sqlite/a.sqlite", "sessions/2026/12/28/a.jsonl", "archived_sessions/a.jsonl", "shell_snapshots/a.sh", "browser-profiles/x/Cookies"]) assert.equal(canHoldKeys(join(home, path)), true, join(home, path));
    for (const path of ["generated_images/a.png", "AGENTS.md", "skills/a/SKILL.md", "plans/a.md"]) assert.equal(canHoldKeys(join(home, path)), false, join(home, path));
  }
  for (const path of ["app/config.toml", "app/sessions/a.md", "app/hooks.json"]) assert.equal(canHoldKeys(join(homedir(), path)), false, path);
});
test("the Hwee Chrome extension is only available to Claude sessions", async () => {
  const s = await open();
  try {
    await assert.rejects(s.useChrome({ id: "0123456789abcdef", key: "11111111-1111-4111-8111-111111111111", name: "Mac" }), /Chrome.*Claude Code/);
    assert.equal(s.chrome, null);
  } finally { s.close(); }
});

test("a new session: the id of Codex, the rules of the mode, and your own settings", async () => {
  const s = await open({ effort: "low" });
  assert.equal(s.id, "01a00000-0000-7000-8000-000000000001"); assert.equal(live.get(s.id), s);
  await turn(s, "hello");
  const [began] = told("thread/start"), [sent] = told("turn/start");
  assert.equal(began.approvalPolicy, "untrusted"); assert.equal(began.approvalsReviewer, "user"); assert.match(began.developerInstructions, /^Yours\.\n\n.*Run button/s); assert.doesNotMatch(began.developerInstructions, /Playwright/);
  assert.deepEqual([sent.model, sent.effort, sent.approvalPolicy, sent.sandboxPolicy], ["gpt-a", "low", "untrusted", { type: "workspaceWrite", writableRoots: ["/more"], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false }]);
  assert.deepEqual(short(s.items), ["user hello", "text done"], "nothing of a helper"); assert.equal((s.items[0] as { queued: boolean }).queued, false);
  assert.deepEqual(s.meter.sevenDay, { used: 45, resets: "2027-01-15T08:00:00.000Z" }); assert.equal(s.meter.fiveHour, null);
  await s.setMode("plan"); await s.setModel("gpt-b"); await turn(s, "again");
  assert.deepEqual([told("turn/start")[1].approvalPolicy, told("turn/start")[1].sandboxPolicy.type, told("turn/start")[1].model], ["never", "readOnly", "gpt-b"]);
  await s.setMode("auto"); await turn(s, "again"); assert.equal(told("turn/start")[2].approvalsReviewer, "auto_review");
  s.close(); assert.equal(await until(() => !live.has(s.id)), undefined);
});
test("allow, always and deny, and a reason goes to Codex as a message", async () => {
  const s = await open(), next = async (text: string) => { s.say(text, []); await until(() => s.pending.length); return s.pending[0]; };
  let p = await next("run");
  assert.deepEqual([p.tool, p.input, p.always], ["Bash", { command: "npm test" }, ["Bash(npm test)"]]); assert.equal(s.summary().ask!.whole, true);
  s.answer(p.requestId, { behavior: "allow", updatedInput: p.input }); await until(() => s.status === "idle");
  p = await next("run"); s.allowAlways(p.requestId); await until(() => s.status === "idle");
  p = await next("run"); s.answer(p.requestId, { behavior: "deny", message: DENIED }); await until(() => s.status === "idle"); assert.equal(told("turn/steer").length, 0);
  p = await next("run"); s.answer(p.requestId, { behavior: "deny", message: "Use pnpm." }); await until(() => s.status === "idle");
  assert.deepEqual(replies().map((r) => r.decision), ["accept", "acceptForSession", "decline", "decline"]); assert.equal(told("turn/steer")[0].input[0].text, "Use pnpm.");
  assert.deepEqual(short(s.items).slice(-3), ["Bash npm test", "= It did not run.\nok", "text done"]);
  p = await next("net");
  assert.deepEqual(p.always, ["Bash(https://a.b)"]); assert.match(String(p.input.description), /^It needs the web\. It wants to reach https:\/\/a\.b\. It runs in \/elsewhere\.$/); assert.equal(s.summary().ask!.whole, false, "the short card of the list has no place for the note");
  s.answer(p.requestId, { behavior: "allow", updatedInput: {} }); await until(() => s.status === "idle");
  p = await next("edit"); assert.deepEqual([p.tool, p.diff, p.input.file_path], ["Edit", "-a\n+b", "/p/a.txt"]);
  s.answer(p.requestId, { behavior: "allow", updatedInput: {} }); await until(() => s.status === "idle");
  p = await next("question"); s.answer(p.requestId, { behavior: "allow", updatedInput: { ...p.input, answers: { "Which colour?": "Blue" } } }); await until(() => s.status === "idle");
  assert.deepEqual(replies().at(-1), { answers: { c: { answers: ["Blue"] } } });
  await turn(s, "secret"); assert.deepEqual(replies().at(-1), { answers: {} }); assert.ok(short(s.items).some((i) => /asked for a secret/.test(i)));
  await turn(s, "unknown"); assert.equal(replies().at(-1).code, -32601);
  const n = replies().length; p = await next("gone"); await until(() => s.status === "idle"); assert.equal(s.pending.length, 0); assert.equal(replies().length, n, "answered elsewhere: nothing more goes out");
  s.close();
});
test("one message after the other: what waits can come back, and Stop ends the turn", async () => {
  const s = await open();
  s.say("wait", []); await until(() => told("turn/start").length); s.say("mine", []); s.say("next", []);
  const [mine] = s.items.filter((i) => i.kind === "user" && i.text === "mine") as { uuid: string }[];
  assert.ok(await s.takeBack(mine.uuid)); await until(() => s.busy); await s.interrupt(); await until(() => s.status === "idle");
  assert.deepEqual(told("turn/start").map((t) => t.input[0].text), ["wait", "next"]); assert.deepEqual(short(s.items), ["user wait", "user next", "note Stopped.", "text done"]);
  await turn(s, "fail"); assert.equal(short(s.items).at(-1), "note Usage limit reached.");
  await turn(s, "!echo hi"); await turn(s, "hello"); assert.match(told("thread/inject_items")[0].items[0].content[0].text, /^<bash-input>echo hi<\/bash-input>\n<bash-stdout>hi/);
  s.rename("New name"); await until(() => told("thread/name/set").length); assert.equal(told("thread/name/set")[0].name, "New name");
  await turn(s, "/model gpt-b"); await until(() => s.model === "gpt-b");
  s.say("die", []); await until(() => !live.has(s.id)); assert.match(short(s.items).at(-1)!, /^note Codex ended with an error: exit code 3/);
});
test("Stop also ends a turn that has no id yet, and you see what did not get to Codex", async () => {
  const s = await open();
  s.say("slow", []); await until(() => told("turn/start").length); await s.interrupt(); await until(() => s.status === "idle"); assert.equal(told("turn/interrupt")[0].turnId, "turn-1");
  await turn(s, "refuse"); assert.deepEqual(short(s.items).slice(-2), ["user refuse", 'note Codex did not take your message "refuse", so it is not in the conversation. Send it again. It said: not now']); await turn(s, "refuse"); assert.equal(short(s.items).at(-1), "text done");
  await turn(s, "bad"); assert.match(replies().at(-1).message, /^Hwee could not ask/);
  s.say("late", []); await until(() => s.pending.length); s.answer(s.pending[0].requestId, { behavior: "deny", message: "Too late." }); await until(() => short(s.items).some((i) => /did not get your reason.*Too late\.$/.test(i))); await until(() => s.status === "idle");
  s.say("patch", []); await until(() => s.pending.length); const [p] = s.pending; assert.match(p.diff!, /^ \/p\/a\.txt\n-a\n\+b\n \/p\/b\.txt\n\+x{5000}\n\+last$/); assert.equal(p.input.file_path, "/p/a.txt, /p/b.txt"); s.answer(p.requestId, { behavior: "allow", updatedInput: {} }); await until(() => s.status === "idle");
  await s.setMode("plan"); await turn(s, "/clear"); const [, fresh] = told("thread/start"); assert.equal(fresh.sandbox, "read-only"); assert.match(fresh.developerInstructions, /^Yours\.\n\n.*Run button/s);
  s.close();
});
test("one that another program has open is refused, and a copy ends with a turn", async () => {
  process.env.FAKE_HELD = "1";
  await assert.rejects(open({ resume: ID }), /active writer/); await until(() => !live.has(ID)); delete process.env.FAKE_HELD;
  const s = await open({ copy: { of: ID, upTo: "t1" }, title: "Copy: x" });
  assert.deepEqual([told("thread/fork")[0].threadId, told("thread/fork")[0].lastTurnId, told("thread/name/set")[0].name], [ID, "t1", "Copy: x"]); s.close();
  assert.deepEqual((await catalog("codex", process.cwd())).models.map((m) => m.value), ["default", "gpt-a", "gpt-b"]);
});
