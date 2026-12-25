import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Hwee's folder is behind a link, as with settings that are kept in a repository. A program names its folder without links.
const dir = mkdtempSync(join(tmpdir(), "running-")), config = join(dir, "claude"), real = process.env.DASHBOARD_STATE_DIR!, own = join(dir, "hwee");
symlinkSync(real, own); process.env.DASHBOARD_STATE_DIR = own;
writeFileSync(join(real, "profiles.json"), JSON.stringify({ profiles: [{ id: "test", name: "Test", dir: config }] }));
// A made-up Claude Code: it answers with this list, and it wrote a note about each process.
mkdirSync(join(config, "sessions"), { recursive: true });
const SAVED = "11111111-1111-4111-8111-111111111111";
const list = [
  { sessionId: "helper", cwd: realpathSync(real), entrypoint: "sdk-ts" }, { sessionId: "helper by the link", cwd: own, entrypoint: "sdk-ts" },
  { sessionId: SAVED, cwd: own, entrypoint: "sdk-ts" }, { sessionId: "your terminal in the same folder", cwd: own, entrypoint: "cli" }, { sessionId: "another program", cwd: "/tmp", entrypoint: "sdk-ts" },
  { sessionId: "a folder inside", cwd: join(own, "x"), entrypoint: "sdk-ts" }, { sessionId: "notes", cwd: "/home/me/.claude-mem/x", entrypoint: "sdk-ts" },
].map((s, i) => ({ ...s, pid: 4_194_400 + i, kind: "interactive", status: "idle", startedAt: 1 })); // no process has such a number
for (const s of list) writeFileSync(join(config, "sessions", `${s.pid}.json`), JSON.stringify({ sessionId: s.sessionId, entrypoint: s.entrypoint }));
mkdirSync(join(config, "projects", "-hwee"), { recursive: true }); writeFileSync(join(config, "projects", "-hwee", `${SAVED}.jsonl`), "{}\n");
writeFileSync(join(dir, "list.json"), JSON.stringify([...list, { sessionId: "background", cwd: own, kind: "background", startedAt: 1 }]));
writeFileSync(join(dir, "bin"), `#!/bin/sh\ncat "${join(dir, "list.json")}"\n`); chmodSync(join(dir, "bin"), 0o755);
process.env.DASHBOARD_CLAUDE_BIN = join(dir, "bin");
const { listRunning } = await import("../src/sessions.ts");

test("the Claude Code that Hwee runs for itself is no session of yours, and all that you opened is", async () => {
  assert.deepEqual((await listRunning("test")).map((s) => s.sessionId), [SAVED, "your terminal in the same folder", "another program", "a folder inside", "background"]);
});
