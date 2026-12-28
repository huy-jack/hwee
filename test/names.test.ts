import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "names-")), config = join(dir, "claude"), ID = "22222222-2222-4222-8222-222222222222", BACK = "33333333-3333-4333-8333-333333333333";
writeFileSync(join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), JSON.stringify({ profiles: [{ id: "test", name: "Test", dir: config }] }));
mkdirSync(join(config, "projects", "-work"), { recursive: true });
const save = (id: string, ...lines: object[]) => writeFileSync(join(config, "projects", "-work", `${id}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
// A made-up Claude Code: it only waits, as before your first message.
writeFileSync(join(dir, "bin"), "#!/bin/sh\nexec sleep 30\n"); chmodSync(join(dir, "bin"), 0o755);
process.env.DASHBOARD_CLAUDE_BIN = join(dir, "bin");
const { runningToSession, savedNames, savedOf } = await import("../src/sessions.ts"), { LiveSession } = await import("../src/live.ts");
const open: InstanceType<typeof LiveSession>[] = [], start = (more: object = {}) => { const s = new LiveSession({ profile: "test", cwd: dir, title: "please look at the", mode: "default", ...more }); open.push(s); return s; };
after(() => open.forEach((s) => s.close()));

test("an open session takes the name that Claude made, and a name of yours wins", async () => {
  const s = start(), look = async () => { s.takeName(await savedNames("test", ID)); return s.title; };
  save(ID, { type: "user", cwd: "/work" }, { type: "last-prompt", lastPrompt: "please look" }); assert.equal(await look(), "please look at the", "no name yet, and a message is no name");
  save(ID, { type: "user", cwd: "/work" }, { type: "ai-title", aiTitle: "Slow login page" }); assert.equal(await look(), "Slow login page");
  save(ID, { type: "ai-title", aiTitle: "Slow login page" }, { type: "custom-title", customTitle: "login" }); assert.equal(await look(), "login", "from /rename in a terminal");
  save(ID, { type: "custom-title", customTitle: "login" }, { type: "ai-title", aiTitle: "Another name by Claude" }); assert.equal(await look(), "login");
});
test("a name you gave here stays until the file has it, and a copy keeps its own name", () => {
  const s = start(); s.rename("mine"); s.takeName({ name: "", made: "Made by Claude" }); assert.equal(s.title, "mine");
  s.takeName({ name: "mine", made: "Made by Claude" }); s.takeName({ name: "from a terminal", made: "Made by Claude" }); assert.equal(s.title, "from a terminal");
  const copy = start({ title: "Copy: login", copy: { of: ID, upTo: "x" } }); copy.takeName({ name: "", made: "Made by Claude" }); assert.equal(copy.title, "Copy: login");
});
test("a session in another program: the name in its conversation counts more than the one its process still has", async () => {
  const r = { sessionId: ID, kind: "interactive", name: "old name", cwd: "/work", startedAt: 1 };
  save(ID, { type: "custom-title", customTitle: "new name" }); assert.equal(runningToSession("test", r, await savedOf("test", ID)).title, "new name");
  save(ID, { type: "ai-title", aiTitle: "Made by Claude" }); assert.equal(runningToSession("test", r, await savedOf("test", ID)).title, "Made by Claude");
  save(ID, { type: "last-prompt", lastPrompt: "please look" }); assert.equal(runningToSession("test", r, await savedOf("test", ID)).title, "old name", "a message is no name");
  assert.equal(runningToSession("test", { ...r, sessionId: BACK }, await savedOf("test", BACK)).title, "old name", "nothing is saved yet");
});
