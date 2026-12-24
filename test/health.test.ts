import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { endedText, inGroup, isTight } from "../src/contain.ts";
import { admission, alerts, diskFree, FIRST_WATCH, judgeDisk, judgeMemory, parseRows, step, toHealth, toPoints, type Row, type Watch } from "../src/health.ts";
import { change, settings } from "../src/settings.ts";

const at = (s: number) => new Date(1_800_000_000_000 + s * 1000).toISOString(), GB = 1024;
const row = (s: number, more: Partial<Row> = {}): Row => ({ t: at(s), avail_mb: 15_000, total_mb: 24_000, swap_used_mb: 4_000, swap_total_mb: 8_000, psi_full: 0, host_free_mb: 2_000, host_commit_mb: 30_000, host_commit_limit_mb: 34_000, disk_free_mb: 700 * GB, disk_total_mb: 1000 * GB, host_disk_free_mb: 450 * GB, ...more });
const run = (...rows: Row[]): Watch => rows.reduce(step, FIRST_WATCH);

test("memory is judged by what is free, by waiting programs, and by a full swap with a full Windows", () => {
  assert.equal(judgeMemory(row(0)), "ok");
  assert.equal(judgeMemory(row(0, { avail_mb: 5_999 })), "warn");
  assert.equal(judgeMemory(row(0, { avail_mb: 3_599 })), "critical");
  assert.equal(judgeMemory(row(0, { psi_full: 11 })), "critical");
  assert.equal(judgeMemory(row(0, { swap_used_mb: 7_900 })), "ok"); // a full swap alone is normal here
  assert.equal(judgeMemory(row(0, { swap_used_mb: 7_900, host_commit_mb: 31_000 })), "warn");
});

test("the disk is the smaller one of Ubuntu and the Windows drive", () => {
  assert.equal(diskFree(row(0)), 450 * GB);
  assert.equal(judgeDisk(row(0, { host_disk_free_mb: 99 * GB })), "warn");
  assert.equal(judgeDisk(row(0, { disk_free_mb: 39 * GB })), "critical");
  assert.equal(judgeDisk({ ...row(0), disk_free_mb: undefined }), "ok"); // not measured yet
});

test("one bad moment changes nothing, two in a row do, and the disk numbers stay between two measurements", () => {
  const low = { avail_mb: 3_000 };
  assert.equal(run(row(0), row(15, low)).memory, "ok");
  assert.equal(run(row(0), row(15, low), row(30)).memory, "ok");
  assert.equal(run(row(0), row(15, low), row(30, low)).memory, "critical");
  assert.equal(run(row(0), row(15, low), row(30, low), row(45)).memory, "critical");
  assert.equal(run(row(0), row(15, low), row(30, low), row(45), row(60)).memory, "ok");
  assert.equal(toHealth(run(row(0), { t: at(15), avail_mb: 15_000, swap_used_mb: 1, psi_full: 0 }), Date.parse(at(16)))!.drive!.free, 450 * GB);
});

test("you are told once, and again only after it was really over", () => {
  const low = { avail_mb: 3_000 }, none = { memory: false, disk: false }, time = (s: number) => Date.parse(at(s));
  const bad = run(row(0, low), row(15, low)), first = alerts(bad, none, time(15));
  assert.deepEqual(first, { told: { memory: true, disk: false }, tell: ["memory"] });
  assert.deepEqual(alerts(bad, first.told, time(30)).tell, []);
  const better = run(row(0, low), row(15, low), row(30), row(45));
  assert.equal(alerts(better, first.told, time(300)).told.memory, true); // it can come back in a minute
  assert.equal(alerts(better, first.told, time(700)).told.memory, false);
  const full = run(row(0, { disk_free_mb: 39 * GB })), said = alerts(full, none, time(0));
  assert.deepEqual(said.tell, ["disk"]);
  assert.equal(alerts(run(row(0, { disk_free_mb: 42 * GB })), said.told, time(0)).told.disk, true);
  assert.equal(alerts(run(row(0, { disk_free_mb: 45 * GB })), said.told, time(0)).told.disk, false);
});

test("a new session is asked about, refused, or let through", () => {
  const of = (more: Partial<Row>, age = 1) => toHealth(run(row(0, more), row(15, more)), Date.parse(at(15 + age)));
  const answer = (h: ReturnType<typeof of>, guard = true, anyway = false) => admission(h, guard, anyway).answer;
  assert.equal(answer(of({})), "yes");
  assert.equal(answer(of({ avail_mb: 5_000 })), "ask");
  assert.equal(answer(of({ avail_mb: 5_000 }), true, true), "yes");
  assert.equal(answer(of({ avail_mb: 3_000 }), true, true), "no");
  assert.equal(answer(of({ avail_mb: 3_000 }), false), "yes");
  assert.equal(answer(of({ disk_free_mb: 30 * GB })), "ask"); // closing a session gives no disk back, so this never refuses
  assert.equal(answer(of({ avail_mb: 3_000 }, 90)), "yes"); // old numbers stop nobody
  assert.equal(answer(null), "yes");
  assert.equal(of({}, 90)!.stale, 90);
  assert.match(admission(of({ avail_mb: 3_000 }), true, false).text, /2\.9 GB of 23 GB/);
});

test("half lines are left out, and a point keeps the worst moment", () => {
  assert.equal(parseRows(`"avail_mb": 1}\n${JSON.stringify(row(0))}\n{"t": "2026`).length, 1);
  const p = (t: number, ram: number, swap: number, disk: number | null) => ({ t, ram, swap, windows: null, disk });
  assert.deepEqual(toPoints([p(10, 5, 1, null), p(20, 3, 9, 7), p(110, 4, 2, null)], 100), [p(0, 3, 9, 7), p(100, 4, 2, null)]);
});

test("a session starts in its own group with a hard limit, and its arguments stay as they are", () => {
  const [command, args] = inGroup("claude", ["--x", "$HOME a"], 6, "one");
  assert.equal(command, "systemd-run");
  assert.deepEqual(args.slice(args.indexOf("choom")), ["choom", "-n", "300", "--", "claude", "--x", "$HOME a"]);
  assert.ok(args.includes("MemoryMax=6G") && args.includes("--expand-environment=no") && !args.some((a) => a.startsWith("MemoryHigh")));
  assert.ok(isTight("MemTotal: 1000 kB\nMemAvailable: 149 kB") && !isTight("MemTotal: 1000 kB\nMemAvailable: 150 kB") && !isTight(""));
});

test("the conversation says whose limit ended a command", () => {
  assert.match(endedText(true, 6), /used all of its 6 GB/);
  assert.match(endedText(false, 6), /all sessions together .* not over its own limit/);
});

test("the memory of a session is one of a few sizes", () => {
  assert.deepEqual([settings().sessionMemory, settings().guard], [6, true]);
  assert.equal(change("sessionMemory", 1), null);
  assert.equal(change("sessionMemory", 8)!.sessionMemory, 8);
});

test("devmem gives the report that the dashboard reads", () => {
  const r = JSON.parse(execFileSync(join(import.meta.dirname, "../scripts/devmem"), ["--json"], { encoding: "utf8" }));
  assert.deepEqual(Object.keys(r).sort(), ["orphans", "sessions", "stacks"]);
});
