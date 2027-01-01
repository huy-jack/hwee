import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { linkFolder, mkdtempSync } from "../scripts/temp.ts";
import { FIRST_WATCH, judgeMemory, step, toHealth } from "../src/health.ts";
import { claudeTrees } from "../src/mac.ts";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { measureWindows, plain, pressureOf, sizeOf, usageWindows } from "../src/windows-health.ts";

/* The measures of Windows. Node.js gives the same numbers on each system, so most of it runs on Linux too. */
test("Windows: memory is judged by the free GB, and the page says how many", async () => {
  const m = await measureWindows(); assert.ok(m.total_mb! > 0 && m.avail_mb > 0 && m.avail_mb <= m.total_mb! && m.disk_total_mb! > 0 && m.disk_free_mb! <= m.disk_total_mb!);
  const row = (free: number, t = 0) => ({ ...m, avail_mb: free, total_mb: 32_768, pressure: pressureOf(free), t: new Date(1_800_000_000_000 + t * 1000).toISOString() });
  assert.deepEqual([3_000, 2_000, 1_000].map((n) => judgeMemory(row(n))), ["ok", "warn", "critical"], "3 GB of 32 GB is enough");
  const h = toHealth([row(1_000), row(1_000, 15)].reduce(step, FIRST_WATCH), 1_800_000_016_000, { wsl: false, name: "Windows" })!;
  assert.deepEqual(h.why.slice(0, 1), ["1.0 GB of 32 GB memory is free."]); assert.deepEqual([h.ram.limits, h.swap, h.windows], [{ warn: 2_048, critical: 1_024 }, null, null]);
});
test("Windows: the command of a program reads like that of a Mac", () => {
  assert.equal(plain('"C:\\Program Files\\x\\claude.exe" --resume a b.exe'), "C:/Program_Files/x/claude --resume a b.exe");
  assert.equal(plain("C:\\Users\\me\\.local\\bin\\claude.exe"), "C:/Users/me/.local/bin/claude"); assert.equal(plain("claude -c"), "claude -c"); assert.equal(plain('"C:\\x\\node.exe" claude.exe'), "C:/x/node claude.exe");
  const p = (parent: number, command: string) => ({ parent, command: plain(command), began: 0 });
  const all = new Map([[1, p(0, "explorer.exe")], [2, p(1, '"C:\\Program Files\\x\\claude.exe"')], [3, p(2, "node mcp.js")], [4, p(1, "notepad.exe claude.md")]]);
  assert.deepEqual(claudeTrees(all, new Map([[2, 2_048], [3, 1_024], [4, 9_999]])).map((s) => [s.pid, s.mb]), [[2, 3]]);
});
test("the size of a folder counts each file once, and goes through no link", async () => {
  const dir = mkdtempSync(join(tmpdir(), "size-")), other = mkdtempSync(join(tmpdir(), "size-")), big = Buffer.alloc(1_048_576);
  for (let i = 0; i < 6; i++) { mkdirSync(join(dir, `a${i}/b`), { recursive: true }); writeFileSync(join(dir, `a${i}/b/c`), big); writeFileSync(join(dir, `a${i}/d`), big); }
  writeFileSync(join(other, "x"), big); linkFolder(other, join(dir, "link"));
  assert.equal(await sizeOf([dir]), 12); assert.equal(await sizeOf([dir, other]), 13); assert.equal(await sizeOf([join(dir, "nothing")]), 0); assert.equal(await sizeOf([dir], 0), null, "no time: not known");
});
test("Windows: a program with the name of Claude Code is in the list with its memory", { skip: !WINDOWS && "only on Windows" }, async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], { argv0: "claude" });
  try { const { sessions } = await usageWindows(), mine = sessions.find((s) => s.pid === child.pid); assert.ok(mine && mine.mb > 5, JSON.stringify(sessions)); } finally { child.kill(); }
});
