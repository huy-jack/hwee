import "../scripts/fresh-state.ts";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Item } from "../src/transcript.ts";

const dir = mkdtempSync(join(tmpdir(), "codex-")), log = join(dir, "log"), day = join(dir, "sessions", "2026", "12", "28");
mkdirSync(day, { recursive: true }); writeFileSync(log, "");
writeFileSync(join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), JSON.stringify({ profiles: [{ id: "main", name: "Main", dir: join(dir, "claude"), sendsTo: ["codex", "other"] }, { id: "other", name: "Other", dir: join(dir, "other") }, { id: "codex", name: "Codex", agent: "codex", dir, sendsTo: ["main"] }, { id: "bad", agent: "codex", dir: null }] }));
Object.assign(process.env, { HOME: dir, DASHBOARD_CODEX_BIN: join(import.meta.dirname, "../scripts/fake-codex.ts"), DASHBOARD_NO_GROUPS: "1", FAKE_LOG: log });
const { linesOf, plainCommand } = await import("../src/codex-lines.ts");
const { LiveSession, catalog, live } = await import("../src/live.ts"), { DENIED } = await import("../src/codex.ts"), { claudeEnv, maySend, parseProfiles, profileIds, sessionEnv } = await import("../src/profile.ts");
const { listAll } = await import("../src/list.ts"), { claude } = await import("../src/sessions.ts"), { codexCopy, findTranscript, readTail, toItems } = await import("../src/transcript.ts"), { earlierPrompts, searchConversation } = await import("../src/extras.ts"), { earlier } = await import("../src/earlier.ts"), { findServers } = await import("../src/connect.ts"), { checkProfile, loginCommand, removeProfile, saveProfile, shown } = await import("../src/profiles.ts");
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
  const { items, lines } = await readTail(file);
  assert.deepEqual(short(items), ["! echo hi", "user Fix the test\n[image]", "Bash npm test", "= Exit code 1\n1 failed", "Edit /p/a.ts, /p/n.ts", "=", "mcp__docs__find x", "= no login", "text It passes now.", "note Stopped.", "note Older messages were summarized here."]);
  assert.equal(items.find((i) => i.kind === "tool" && i.name === "Edit" ? i.diff : undefined) && (items[4] as { diff: string }).diff, " /p/a.ts\n-a\n+b\n …\n c\n /p/n.ts\n+new");
  assert.equal((items[1] as { uuid: string }).uuid, "u1"); assert.equal(codexCopy(lines, "msg_1")?.turn, "t1");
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
  const home = `${homedir()}/.codex`;
  assert.equal(loginCommand({ dir: home, agent: "codex" }), process.platform === "win32" ? `$env:CODEX_HOME = '${home.replaceAll("'", "''")}'; codex login; Remove-Item Env:CODEX_HOME` : "CODEX_HOME=~/.codex codex login");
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
  for (const home of [join(tmpdir(), ".codex"), join(tmpdir(), ".codex-work"), dir]) {
    for (const path of ["auth.json", "config.toml", "config.toml.bak", "work.config.toml", "a.b.config.toml.bak", "hooks.json.1.bak", "history.jsonl", "session_index.jsonl", "state_5.sqlite", "logs_2.sqlite-wal", "sqlite/a.sqlite", "sessions/2026/12/28/a.jsonl", "archived_sessions/a.jsonl", "shell_snapshots/a.sh", "browser-profiles/x/Cookies"]) assert.equal(canHoldKeys(join(home, path)), true, join(home, path));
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
  assert.deepEqual(s.meter.sevenDay, { used: 45, resets: "2027-01-15T08:00:00.000Z" }); assert.equal(s.meter.fiveHour?.used, 12);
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
  await turn(s, "verify"); assert.equal(replies().at(-1).action, "decline");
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
  s.say("die", []); await until(() => s.halted && told("thread/resume").length); assert.equal(live.get(s.id), s); s.close();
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

test("saving a new Codex profile makes its private login folder", () => {
  const id = saveProfile({ agent: "codex", name: "New", dir: "~/.codex-new" });
  try { assert.equal(statSync(join(dir, ".codex-new")).mode & 0o777, 0o700); } finally { removeProfile(id, []); }
});

test("no quick Allow for a sandbox retry or additional permissions", async () => {
  const s = await open();
  try {
    for (const [text, note] of [["retry", /without sandbox/], ["callback", /additional approval/], ["more", /\/more/]] as const) {
      s.say(text, []); await until(() => s.pending.length);
      assert.equal(s.summary().ask!.whole, false); assert.match(String(s.pending[0].input.description), note);
      s.answer(s.pending[0].requestId, { behavior: "deny", message: DENIED }); await until(() => s.status === "idle");
    }
  } finally { s.close(); }
});
test("only decisions offered by Codex are available", async () => {
  const s = await open();
  try {
    s.say("once", []); await until(() => s.pending.length);
    assert.equal(s.allowAlways(s.pending[0].requestId), false);
    s.answer(s.pending[0].requestId, { behavior: "allow", updatedInput: {} }); await until(() => s.status === "idle");
    await turn(s, "cancel"); assert.equal(replies().at(-1).decision, "cancel");
    assert.ok(short(s.items).some((i) => /cancel the turn/.test(i)));
  } finally { s.close(); }
});
test("a helper edit shows its own diff or keeps the warning beside the reason", async () => {
  const s = await open();
  try {
    for (const text of ["helper", "missing", "closed"]) {
      s.say(text, []); await until(() => s.pending.length); const p = s.pending[0];
      if (text === "helper") assert.deepEqual([p.input.file_path, p.diff], ["/p/a.txt", "-a\n+b"]);
      else { assert.match(String(p.input.description), /does not say which files.*Please check/); assert.deepEqual(p.always, []); }
      s.answer(p.requestId, { behavior: "deny", message: DENIED }); await until(() => s.status === "idle");
    }
  } finally { s.close(); }
});
test("a reason for denying an MCP request reaches Codex", async () => {
  const s = await open();
  try {
    s.say("mcp", []); await until(() => s.pending.length);
    s.answer(s.pending[0].requestId, { behavior: "deny", message: "Stay offline." }); await until(() => s.status === "idle");
    assert.equal(replies().at(-1).action, "decline"); assert.equal(told("turn/steer")[0]?.input[0].text, "Stay offline.");
  } finally { s.close(); }
});
test("the default model is independent of the one chosen at startup", async () => {
  const s = await open({ model: "gpt-b" });
  try {
    await s.setModel("default"); await turn(s, "hello"); assert.equal(told("turn/start")[0].model, "gpt-a");
    await turn(s, "/model gpt-a"); await turn(s, "/model gpt-b"); assert.equal(s.model, "gpt-b");
    await turn(s, "/model default"); await turn(s, "hello"); assert.equal(told("turn/start").at(-1).model, "gpt-a"); assert.equal(s.model, "default");
  } finally { s.close(); }
});
test("a mistyped effort does not reset the level", async () => {
  const s = await open({ effort: "low" });
  try {
    await turn(s, "/effort hihg"); await turn(s, "hello"); assert.equal(told("turn/start")[0].effort, "low"); assert.equal(s.effort, "low");
    await turn(s, "/effort auto"); await turn(s, "hello"); assert.equal(s.effort, ""); assert.equal(told("turn/start")[1].effort, "high");
  } finally { s.close(); }
});
test("a partial header can finish later, even with a long header and a long last turn", async () => {
  const id = ID.slice(0, -2) + "ef", path = file.replace(ID, id);
  const header = JSON.stringify({ type: "session_meta", payload: { source: "cli", cwd: "/long", base_instructions: "x".repeat(70_000) } });
  const listed = async () => (await listAll("codex", [])).sessions.find((s) => s.id === id);
  writeFileSync(path, header.slice(0, 55)); assert.equal(await listed(), undefined);
  appendFileSync(path, header.slice(55) + "\n" + JSON.stringify(item({ type: "UserMessage", id: "u", content: [{ type: "text", text: "x".repeat(210_000) }] })) + "\n");
  assert.equal((await listed())?.cwd, "/long");
});
test("a failed turn still says why after reopening", () => {
  assert.deepEqual(short(linesOf({ type: "event_msg", payload: { type: "task_complete", error: { message: "Usage limit reached." } } }).flatMap(toItems)), ["note Usage limit reached."]);
});

test("the page of a copy includes the rest of that turn and no answers of the next one", async () => {
  const id = ID.replace("-7000-", "-4000-"), path = file.replace(ID, id);
  write(path, [{ type: "session_meta", payload: { source: "cli", cwd: "/p" } },
    item({ type: "AgentMessage", id: "first", text: "Checking" }),
    item({ type: "AgentMessage", id: "last", text: "Done" }),
    item({ type: "AgentMessage", id: "later", text: "Not copied" }, "t2")]);
  await listAll("codex", []);
  assert.equal(await findTranscript("codex", id), path);
  const { lines } = await readTail(path), copy = codexCopy(lines, "first")!;
  assert.equal(copy.turn, "t1"); assert.deepEqual(short(copy.history), ["text Checking", "text Done"]);
  assert.ok(copy.history.every((i) => !("uuid" in i)), "these answers can only be copied from the original");
  assert.equal(codexCopy(lines, "absent"), undefined);
});
test("saving a profile cannot create a folder through a link out of home", () => {
  const far = mkdtempSync(join(tmpdir(), "outside-"));
  symlinkSync(far, join(dir, "away"));
  assert.throws(() => saveProfile({ name: "Outside", agent: "codex", dir: "~/away/new" }), /inside your home/);
});

test("the profile default wins over the catalog and the model used to resume", async () => {
  process.env.FAKE_DEFAULT = "configured"; process.env.FAKE_ID = ID;
  const s = await open({ resume: ID });
  try {
    await turn(s, "/model default"); await turn(s, "hello");
    assert.equal(told("turn/start")[0].model, "configured");
  } finally { s.close(); delete process.env.FAKE_DEFAULT; delete process.env.FAKE_ID; }
});

test("an old profile on an unavailable drive can still be renamed without making its folder", async () => {
  const path = join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), before = readFileSync(path, "utf8");
  const external = join(mkdtempSync(join(tmpdir(), "drive-")), ".codex");
  try {
    writeFileSync(path, JSON.stringify({ profiles: [{ id: "disk", name: "Disk", agent: "codex", dir: external }] }));
    saveProfile({ id: "disk", name: "Away" });
    assert.equal(shown()[0].name, "Away"); assert.equal(existsSync(external), false);
    assert.doesNotMatch((await checkProfile("disk")).text, /save this profile/);
  } finally { writeFileSync(path, before); }
});
test("an MCP request without a turn keeps the denial reason for the user", async () => {
  const s = await open();
  try {
    s.say("standalone", []); await until(() => s.pending.length);
    s.answer(s.pending[0].requestId, { behavior: "deny", message: "Offline only." }); await until(() => s.status === "idle");
    assert.equal(replies().at(-1).action, "decline"); assert.equal(told("turn/steer").length, 0);
    assert.ok(short(s.items).some((i) => i.includes("Offline only.") && !i.includes("turn had ended")));
  } finally { s.close(); }
});

test("Codex lists effort by model, resets incompatible choices and rejects unsupported ones", async () => {
  const s = await open();
  try {
    const { models } = await catalog("codex", process.cwd());
    assert.deepEqual(models.map((m: any) => m.codexEfforts), [["low", "high", "ultra"], ["low", "high", "ultra"], ["high"]]);
    await turn(s, "/effort ultra"); await turn(s, "hello"); assert.equal(told("turn/start")[0].effort, "ultra");
    await s.setModel("gpt-b"); assert.equal(s.effort, "");
    await assert.rejects(s.setEffort("low"), { status: 400, message: /does not support/ });
    await turn(s, "hello"); assert.equal(told("turn/start")[1].effort, "high");
  } finally { s.close(); }
});

test("profile limits need no conversation and follow the length of each window", async () => {
  writeFileSync(log, "");
  const { roomOf } = await import("../src/room.ts"), room = await roomOf("codex", true);
  assert.equal(room.known, true);
  assert.deepEqual(room.windows.map((w) => [w.name, w.used, w.resets]), [["5-hour", 12, "2027-01-15T08:00:00.000Z"], ["Weekly", 45, "2027-01-15T08:00:00.000Z"]]);
  assert.equal(told("thread/start").length + told("turn/start").length, 0);
});

test("context, helper status and result, and all pages of MCP tools without credentials", async () => {
  const s = await open();
  try {
    await turn(s, "context"); assert.equal(s.meter.context, 30);
    assert.deepEqual(await s.context(), { totalTokens: 2400, maxTokens: 8000, percentage: 30, parts: [] });
    await turn(s, "agents"); assert.equal(s.workNow[0]?.id, "helper"); assert.equal(await s.stopWork("helper"), false);
    await turn(s, "agentdone"); assert.equal(s.workNow.length, 0); assert.ok(short(s.items).some((i) => i.includes("Build passed.")));
    const servers = await s.mcp();
    assert.deepEqual(servers.map((v) => v.status), ["connected", "needs-auth", "pending", "failed", "disabled"]);
    assert.deepEqual(servers[0].names, ["find", "lookup"]); assert.equal(servers[3].error, "See https://example.com/api");
  } finally { s.close(); }
});

test("Steer targets only the active turn and a rejection adds no message", async () => {
  const s = await open();
  try {
    await assert.rejects(s.steer("early", []), /no active/);
    s.say("slow", []); await until(() => told("turn/start").length);
    await s.steer("instead", []); const [p] = told("turn/steer");
    assert.equal(p.expectedTurnId, "turn-1"); assert.equal(p.threadId, s.id); assert.equal(p.input[0].text, "instead");
    assert.ok(s.items.some((i) => i.kind === "user" && i.mid && i.uuid === p.clientUserMessageId));
    await assert.rejects(s.steer("Too late.", []), { name: "Error", status: 409, message: /no active/ }); assert.deepEqual(short(s.items), ["user slow", "user instead"]);
    assert.equal(told("turn/start").length, 1); assert.equal(told("turn/interrupt").length, 0);
  } finally { s.close(); }
});

test("a crash keeps partial output and unsent text, without retrying any action", async () => {
  const s = await open();
  try {
    s.say("slowdie", []); await until(() => s.partial); s.say("not yet", []);
    await until(() => short(s.items).some((i) => i.includes("reconnected")));
    assert.deepEqual(s.halted?.unsent, ["not yet"]); assert.ok(short(s.items).includes("text partial")); assert.equal(s.status, "needs-you");
    assert.deepEqual(told("thread/resume").map((p) => p.threadId), [s.id]);
    s.leaveIt(); await turn(s, "new request");
    assert.deepEqual(told("turn/start").map((p) => p.input[0].text), ["slowdie", "new request"]);
  } finally { s.close(); }
});

test("edit forks before a complete turn, never before a steer inside it", async () => {
  const { promptAt } = await import("../src/earlier.ts"), path = join(dir, "edit.jsonl");
  const user = (id: string, turn: string) => item({ type: "UserMessage", client_id: id, id, content: [{ type: "text", text: id }] }, turn);
  write(path, [user("first", "t1"), user("second", "t2"), item({ type: "AgentMessage", id: "work", text: "working" }, "t2"), user("steer", "t2")]);
  const at = await promptAt(path, "second", 400);
  assert.equal(at?.beforeTurn, "t2"); assert.deepEqual(short(at!.before), ["user first"]); assert.ok(!("uuid" in at!.before[0]));
  assert.equal((await promptAt(path, "steer", 1))?.mid, true, "even when the start of the turn is beyond the history shown");
  assert.ok((await readTail(path)).items.some((i) => i.kind === "user" && i.text === "steer" && i.mid));
  const s = await open({ copy: { of: ID, before: at!.beforeTurn } });
  try { const [fork] = told("thread/fork"); assert.deepEqual([fork.threadId, fork.beforeTurnId, fork.lastTurnId], [ID, "t2", undefined]); } finally { s.close(); }
});

test("old events show the conversation and commands, never the injected instructions", async () => {
  const id = ID.slice(0, -2) + "ea", path = file.replace(ID, id);
  write(path, [{ type: "session_meta", payload: { source: "cli", cwd: "/p", id, history_mode: "legacy" } },
    { type: "response_item", payload: { role: "developer", type: "message", content: [{ type: "input_text", text: "private" }] } },
    { type: "event_msg", payload: { type: "user_message", message: "Old request" } },
    { type: "event_msg", payload: { type: "exec_command_end", command: ["/bin/bash", "-lc", "pwd"], call_id: "e", aggregated_output: "/p", exit_code: 0 } },
    { type: "event_msg", payload: { type: "agent_message", message: "Old answer" } }]);
  assert.deepEqual(short((await readTail(path)).items), ["user Old request", "Bash pwd", "= /p", "text Old answer"]);
  assert.equal((await listAll("codex", [])).sessions.find((v) => v.id === id)?.title, "Old request");
});

test("Codex history links a PR and a commit from commands, not arbitrary output", async () => {
  const { linksIn } = await import("../src/prlinks.ts"), { trace } = await import("../src/work.ts"), path = join(dir, "repo.jsonl");
  const run = (cmd: string, output: string) => item({ type: "CommandExecution", id: cmd, command: ["/bin/zsh", "-lc", cmd], cwd: "/project", status: "completed", aggregated_output: output });
  write(path, [run("git commit -m fix", "[main abcd123] fix"), run("gh pr create", "https://github.com/org/repo/pull/11"), run("cat README.md", "https://github.com/org/repo/pull/12"),
    item({ type: "CommandExecution", command: ["git", "commit"], status: "failed", exit_code: 1 }),
    item({ type: "CommandExecution", command: ["gh", "pr", "create"], exit_code: 1, aggregated_output: "https://github.com/org/repo/pull/13" })]);
  const t = await trace(path); assert.deepEqual(t.prs.map((pr) => pr.number), [11]); assert.deepEqual((await linksIn(path)).links, t.prs);
  assert.equal(t.commits.length, 1); assert.match(t.commits[0].said, /abcd123/); assert.ok(t.visited.includes("/project"));
});

test("a Codex worktree has its own branch from HEAD and leaves the original folder alone", async () => {
  const { codexWorktree } = await import("../src/codex-files.ts"), repo = join(dir, "repo");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  mkdirSync(repo); git(repo, "init", "-q", "-b", "main");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "initial");
  writeFileSync(join(repo, "draft"), "mine");
  await assert.rejects(codexWorktree("codex", repo, "../outside", async (path) => path), /Git project/);
  const path = await codexWorktree("codex", repo, "check-one", async (path) => path);
  let failed = "";
  await assert.rejects(codexWorktree("codex", repo, "no-start", async (path) => { failed = path; throw new Error("No Codex"); }), /No Codex/);
  assert.ok(failed && !existsSync(failed)); assert.equal(git(repo, "branch", "--list", "hwee/no-start"), "");
  await assert.rejects(codexWorktree("codex", repo, "keep-files", async (path) => { failed = path; writeFileSync(join(path, "mine"), "keep"); throw new Error("No Codex"); }), /could not clean/);
  assert.equal(readFileSync(join(failed, "mine"), "utf8"), "keep");
  assert.equal(git(path, "branch", "--show-current"), "hwee/check-one"); assert.equal(git(repo, "branch", "--show-current"), "main");
  assert.equal(git(path, "rev-parse", "HEAD"), git(repo, "rev-parse", "HEAD")); assert.equal(existsSync(join(path, "draft")), false);
  assert.equal(readFileSync(join(repo, "draft"), "utf8"), "mine");
});

test("when turn/start dies before acknowledgement, the message is never marked delivered", async () => {
  const s = await open();
  try {
    s.say("before-ack", []); await until(() => short(s.items).some((i) => i.includes("reconnected")));
    assert.ok(s.halted?.unsent.some((text) => text.includes("before-ack")));
    assert.ok(!short(s.items).includes("user before-ack")); assert.equal(told("turn/start").length, 1);
    s.goOn(); await until(() => s.status === "idle"); assert.match(told("turn/start")[1].input[0].text, /before-ack/);
  } finally { s.close(); }
});

test("mixed legacy and item events keep just one copy of each message or command", async () => {
  const path = join(dir, "mixed.jsonl"), old = (payload: object) => ({ type: "event_msg", payload });
  write(path, [old({ type: "user_message", message: "Earlier" }), old({ type: "user_message", message: "New" }),
    item({ type: "UserMessage", id: "one", content: [{ type: "text", text: "New" }] }),
    old({ type: "exec_command_end", call_id: "e", command: ["pwd"], aggregated_output: "/p" }),
    item({ type: "CommandExecution", id: "e", command: ["pwd"], aggregated_output: "/p" }),
    item({ type: "AgentMessage", id: "a", text: "OK" }), old({ type: "agent_message", message: "OK" })]);
  assert.deepEqual(short((await readTail(path)).items), ["user Earlier", "user New", "Bash pwd", "= /p", "text OK"]);
});
