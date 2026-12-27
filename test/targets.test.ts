import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, slash, tmpdir, WINDOWS } from "../src/path.ts";
import { after, beforeEach, test } from "node:test";
import { mkdtempSync, realpathSync, setHome, program } from "../scripts/temp.ts";

// Its own home folder with two profiles, before anything reads where home is.
const root = realpathSync(mkdtempSync(join(tmpdir(), "targets-"))), state = join(root, "state"), work = join(root, "work"), A = join(root, "a"), B = join(root, "b"), ID = "11111111-1111-4111-8111-111111111111", NEW = "22222222-2222-4222-8222-222222222222";
setHome(root); process.env.DASHBOARD_STATE_DIR = state; process.env.DASHBOARD_PORT = "1";
const enc = work.replace(/[^a-zA-Z0-9]/g, "-"), at = (dir: string, ...p: string[]) => join(dir, "projects", enc, ...p), LIST = join(root, "agents.json");
for (const d of [state, work, at(A), B]) mkdirSync(d, { recursive: true });
program(join(root, "claude"), `#!/bin/sh\n[ "$CLAUDE_CONFIG_DIR" = "${B}" ] && cat ${LIST} || echo '[]'\n`); process.env.DASHBOARD_CLAUDE_BIN = join(root, "claude");
const profiles = (sends: string[] = ["b"], folders: string[] = []) => writeFileSync(join(state, "profiles.json"), JSON.stringify({ profiles: [{ id: "a", name: "Aurora", dir: A, folders, sendsTo: sends }, { id: "b", name: "Boreal", dir: B, folders: [] }, { id: "c", name: "Cirrus", dir: join(root, "c"), folders: [] }, { id: "x", name: "Codex", agent: "codex", dir: join(root, "x"), folders: [] }] }));
const line = (o: object) => `${JSON.stringify(o)}\n`, said = (role: string, text: string, more: object = {}, time = "2026-12-20T10:00:00Z") => line({ type: role, uuid: `${role}-${text}`, timestamp: time, cwd: work, message: { role, content: role === "user" ? text : [{ type: "text", text }], ...more } });
profiles(); after(() => rmSync(root, { recursive: true, force: true }));
const { toRoom } = await import("../src/room.ts"), { targetsOf } = await import("../src/targets.ts"), { separate } = await import("../src/separate.ts"), { makeBrief, MAX_BRIEF } = await import("../src/brief.ts");
const { pins, setPin, setTell, setTicket, takeAlong, tells, ticketOf } = await import("../src/marks.ts"), { tokenUse } = await import("../src/tokens.ts"), { noteMove } = await import("../src/moved.ts");
beforeEach(() => { profiles(); writeFileSync(LIST, "[]"); writeFileSync(at(A, `${ID}.jsonl`), line({ type: "ai-title", aiTitle: "Fix the export" }) + said("user", "Fix the export") + said("assistant", "Done.", { id: "m1", model: "claude-opus-5-6", usage: { input_tokens: 5, cache_read_input_tokens: 149_000, cache_creation_input_tokens: 900, output_tokens: 95 } })); });

const MODELS = [{ value: "default", displayName: "Default", description: "" }, { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "" }, { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku", description: "" }];
const windows = (five: number, week: number, more: object = {}) => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: five, resets_at: "2026-12-28T14:00:00Z" }, seven_day: { utilization: week, resets_at: "2026-12-30T00:00:00Z" }, ...more } });
const look = (usage: object, ok = true) => ({ room: async () => toRoom(usage as any, MODELS), login: async () => ({ ok, text: ok ? "Logged in" : "Not logged in." }) });
const target = async (usage: object, ok = true, model?: string) => { const r = await targetsOf("a", ID, { model }, look(usage, ok)); return { ...r, b: r.targets.find((t) => t.profile === "b")! }; };

test("a room is what an account has left, and says when that is not known", () => {
  const r = toRoom(windows(12, 40, { model_scoped: [{ display_name: "Opus", utilization: 100, resets_at: null }], seven_day_opus: { utilization: 100, resets_at: null }, extra_usage: { is_enabled: true } }) as any, MODELS);
  assert.deepEqual(r.windows.map((w) => [w.name, w.used, w.model]), [["5-hour", 12, undefined], ["Weekly", 40, undefined], ["Weekly Opus", 100, "Opus"]]); assert.equal(r.extra, true); assert.equal(r.known, true);
  for (const usage of [{ rate_limits_available: false, rate_limits: null }, windows(null as any, null as any), {}]) assert.equal(toRoom(usage as any, MODELS).known, false);
});
test("a target that can take the work: its limits, and the tokens of both ways", async () => {
  const { b, tokens, cwd, title, targets } = await target(windows(12, 40)); assert.equal(b.block, ""); assert.equal(b.warn, ""); assert.equal(b.model, "opus");
  assert.equal(tokens.whole, 150_000); assert.ok(tokens.brief > 50 && tokens.brief < 3_100); assert.equal(cwd, work); assert.equal(title, "Fix the export");
  assert.deepEqual(targets.map((t) => t.profile), ["b", "c"]); assert.equal(targets[1].block, "off");
});
test("each reason that blocks a target, and what only warns", async () => {
  const block = async (usage: object, ok?: boolean) => { const { b } = await target(usage, ok); return [b.block, b.why]; }, warn = async (usage: object) => { const { b } = await target(usage); assert.equal(b.block, ""); return b.warn; };
  assert.deepEqual(await block(windows(100, 40)).then((x) => x[0]), "limit"); assert.match((await block(windows(12, 100)))[1], /weekly limit is used up/i); assert.equal((await block(windows(1, 1), false))[0], "login");
  assert.match(await warn(windows(100, 40, { extra_usage: { is_enabled: true } })), /paid extra usage/); assert.match(await warn(windows(92, 40)), /92% of the 5-hour limit/); assert.match(await warn({ rate_limits_available: false }), /not known/);
  profiles([]); assert.equal((await block(windows(1, 1)))[0], "off");
  profiles(["b"], [work]); assert.match((await block(windows(1, 1)))[1], /belongs to the profile Aurora/);
  profiles(); mkdirSync(join(B, "projects"), { recursive: true }); symlinkSync(at(A), at(B)); const { b } = await target(windows(1, 1)); assert.equal(b.block, "link"); assert.equal(b.link, at(A));
});
test("the model of the first session: not there, or its own limit is used up", async () => {
  await separate("b", work);
  assert.equal((await target(windows(1, 1), true, "haiku")).b.model, "haiku", "what you chose counts more than the last answer"); assert.equal((await target(windows(1, 1), true, "claude-mythos-1")).b.model, "");
  const full = await target(windows(1, 1, { seven_day_opus: { utilization: 100, resets_at: null } })); assert.equal(full.b.model, ""); assert.match(full.b.warn, /Opus/); assert.equal(full.b.block, "");
  assert.deepEqual(full.b.models.map((m) => m.value), ["default", "opus", "haiku"]);
});
test("separate folders: only the memory stays shared, nothing changes in the other profile, and not while a session runs there", async () => {
  const path = at(B); rmSync(path, { recursive: true, force: true }); mkdirSync(join(B, "projects"), { recursive: true }); mkdirSync(at(A, "memory"), { recursive: true }); writeFileSync(at(A, "memory", "MEMORY.md"), "notes"); symlinkSync(at(A), path);
  writeFileSync(LIST, JSON.stringify([{ sessionId: ID, kind: "interactive", cwd: work, startedAt: 1, status: "idle" }])); await new Promise((r) => setTimeout(r, 5));
  const before = readdirSync(at(A)).sort(); await assert.rejects(separate("b", work), /runs in this project/); assert.ok(lstatSync(path).isSymbolicLink());
  writeFileSync(LIST, "[]"); const { back } = await separate("b", work); assert.ok(!lstatSync(path).isSymbolicLink()); assert.deepEqual(readdirSync(path), ["memory"]); assert.equal(slash(readlinkSync(join(path, "memory"))).replace(/\/$/, ""), at(A, "memory")); assert.equal(readFileSync(join(path, "memory", "MEMORY.md"), "utf8"), "notes");
  assert.deepEqual(readdirSync(at(A)).sort(), before); assert.deepEqual(readdirSync(join(B, "projects")), [enc], "nothing else is left there"); assert.match(back, WINDOWS ? /^cmd \/c 'rmdir .*memory.* && rmdir .* && mklink \/J / : /^rm .*memory.* && rmdir .* && ln -s /); await assert.rejects(separate("b", work), /own folder already/);
  if (WINDOWS) execFileSync("powershell.exe", ["-NoProfile", "-Command", back], { stdio: "pipe" }); else execFileSync("sh", ["-c", back]); assert.equal(slash(readlinkSync(path)).replace(/\/$/, ""), at(A), "the command goes back"); assert.ok(existsSync(at(A, "memory", "MEMORY.md")));
});
test("the short text has the work in it, names the one file, and keeps its limit", async () => {
  const task = join(A, "tasks", ID); mkdirSync(task, { recursive: true }); writeFileSync(join(task, "1.json"), JSON.stringify({ id: 1, subject: "Write the test", status: "pending" })); writeFileSync(join(task, "2.json"), JSON.stringify({ id: 2, subject: "Old step", status: "completed" }));
  const path = at(A, `${ID}.jsonl`), text = await makeBrief("a", ID, path);
  for (const has of ["Fix the export", work, "Write the test", "Done.", path]) assert.ok(text.includes(has), has); assert.ok(!text.includes("Old step"));
  writeFileSync(path, Array.from({ length: 12 }, (_, i) => said("user", `Question ${i} ${"long ".repeat(3_000)}`) + said("assistant", `Answer ${i} ${"long ".repeat(3_000)}`, { model: "claude-opus-5-6" })).join(""));
  const long = await makeBrief("a", ID, path); assert.ok(long.length <= MAX_BRIEF, `${long.length}`); assert.ok(long.includes("Question 11") && long.includes("Question 7") && !long.includes("Question 6 ") && long.includes("Answer 9") && !long.includes("Answer 8 "));
});
test("your marks go along, once", () => {
  setPin("a", ID, true); setTell(ID, true); setTicket(ID, { id: "AB-1", space: "x" });
  takeAlong({ profile: "a", id: ID }, { profile: "b", id: NEW }); assert.deepEqual([pins("a"), pins("b"), tells()], [[], [NEW], [NEW]]); assert.equal(ticketOf(NEW)?.id, "AB-1");
});
test("what came along does not count as use of the new account", async () => {
  const time = Date.parse("2026-12-28T10:00:00Z"), usage = (n: number) => ({ usage: { input_tokens: n, output_tokens: 1 } }), dir = join(B, "projects", "-moved"); mkdirSync(join(dir, NEW, "subagents"), { recursive: true });
  writeFileSync(join(dir, `${NEW}.jsonl`), said("assistant", "old", { id: "o1", ...usage(1_000) }, "2026-12-27T10:00:00Z") + said("assistant", "new", { id: "n1", ...usage(7) }, "2026-12-28T10:00:05Z")); writeFileSync(join(dir, NEW, "subagents", "agent-1.jsonl"), said("assistant", "helper", { id: "o2", ...usage(500) }, "2026-12-27T10:00:00Z"));
  noteMove({ from: { profile: "a", id: ID }, to: { profile: "b", id: NEW }, kind: "whole", state: "done", at: time, text: "", photos: 0, why: "", folder: dir, made: true, temp: "", reads: [], file: "", told: true });
  assert.deepEqual((await tokenUse("b", 0)).total, { fresh: 7, output: 1, cached: 0 });
});
test("a conversation that came from a profile that may not send there", async () => {
  const c = async () => (await targetsOf("b", NEW, {}, look(windows(1, 1)))).targets.find((t) => t.profile === "c")!, all = (a: string[]) => writeFileSync(join(state, "profiles.json"), JSON.stringify({ profiles: [{ id: "a", name: "Aurora", dir: A, folders: [], sendsTo: a }, { id: "b", name: "Boreal", dir: B, folders: [], sendsTo: ["a", "c"] }, { id: "c", name: "Cinder", dir: join(root, "c"), folders: [] }] }));
  mkdirSync(join(root, "c"), { recursive: true }); mkdirSync(at(B), { recursive: true }); writeFileSync(at(B, `${NEW}.jsonl`), said("user", "Hello"));
  noteMove({ from: { profile: "a", id: ID }, to: { profile: "b", id: NEW }, kind: "whole", state: "done", at: 1, text: "", photos: 0, why: "", folder: at(B), made: true, temp: "", reads: [], file: "", told: true });
  all(["b"]); const no = await c(); assert.equal(no.block, "off"); assert.match(no.why, /for Aurora, where this conversation came from/); assert.equal((await targetsOf("b", NEW, {}, look(windows(1, 1)))).targets.find((t) => t.profile === "a")!.block, "", "home again");
  all(["b", "c"]); assert.equal((await c()).block, "");
});
