import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { endedText, inGroup, isTight } from "../src/contain.ts";
import { admission, alerts, diskOf, FIRST_WATCH, judgeDisk, judgeMemory, parseRows, step, systemOf, toHealth, toPoints, type Row, type Watch } from "../src/health.ts";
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

test("the disk is the smaller one of Linux and the Windows drive", () => {
  assert.equal(diskOf(row(0))!.free, 450 * GB);
  assert.equal(judgeDisk(row(0, { host_disk_free_mb: 99 * GB })), "warn");
  assert.equal(judgeDisk(row(0, { disk_free_mb: 39 * GB })), "critical");
  assert.equal(judgeDisk({ ...row(0), disk_free_mb: undefined }), "ok"); // not measured yet
});

test("the limits of the disk follow its size", () => {
  const disk = (free: number, total: number) => judgeDisk({ ...row(0), host_disk_free_mb: undefined, disk_free_mb: free * GB, disk_total_mb: total * GB });
  assert.deepEqual([disk(21, 40), disk(3.9, 40), disk(1.5, 40)], ["ok", "warn", "critical"]); // a small server
  assert.deepEqual([disk(60, 256), disk(25, 256), disk(10, 256)], ["ok", "warn", "critical"]);
  assert.deepEqual([disk(101, 4000), disk(99, 4000), disk(39, 4000)], ["ok", "warn", "critical"]); // a big one keeps the GB
  assert.equal(judgeDisk(row(0, { host_disk_free_mb: 60 * GB, host_disk_total_mb: 256 * GB })), "ok"); // the size of the drive counts, not that of the virtual disk
  const bad = run({ ...row(0, { disk_free_mb: 1.5 * GB, disk_total_mb: 40 * GB }), host_disk_free_mb: undefined }), told = { memory: false, disk: true };
  assert.equal(alerts(bad, told, 0).told.disk, true);
  assert.equal(alerts(run({ ...bad.row!, disk_free_mb: 2 * GB }), told, 0).told.disk, false);
});

test("each computer shows only what it has, by its own name", () => {
  const debian = systemOf("6.12.0-amd64", 'PRETTY_NAME="Debian GNU/Linux 13"\nNAME="Debian GNU/Linux"\n'), wsl = systemOf("6.18.58.1-microsoft-standard-WSL2", 'NAME="Ubuntu"'), bare: Row = { t: at(0), avail_mb: 900, total_mb: 4_000, swap_used_mb: 0, swap_total_mb: 0, psi_full: 0, disk_free_mb: 3 * GB, disk_total_mb: 40 * GB };
  assert.deepEqual([debian, wsl, systemOf("6.9", "NAME=Fedora Linux\n"), systemOf("6.9", "")], [{ wsl: false, name: "Debian GNU/Linux" }, { wsl: true, name: "Ubuntu" }, { wsl: false, name: "Fedora Linux" }, { wsl: false, name: "Linux" }]);
  const twice = (r: Row, system: typeof wsl) => toHealth(run(r, { ...r, t: at(15) }), Date.parse(at(16)), system)!, h = twice(bare, debian);
  assert.deepEqual([h.swap, h.windows, h.drive!.name, h.drive!.file], [null, null, "Disk", null]);
  assert.deepEqual(h.why, ["0.9 GB of 3.9 GB memory is free.", "The disk has 3.0 GB free."]);
  const w = twice(row(0, { avail_mb: 5_000, host_drive: "D:", host_disk_free_mb: 20 * GB, host_disk_total_mb: 500 * GB }), wsl);
  assert.deepEqual([w.drive!.name, w.why], ["Windows drive D:", ["Ubuntu has 4.9 GB of 23 GB memory free.", "Windows drive D: has 20 GB free."]]);
  assert.equal(twice(row(0), wsl).drive!.name, "Windows drive"); // a line of an older recorder does not know which one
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

test("devmem gives the report that the dashboard reads", { skip: WINDOWS && "it measures Linux" }, () => {
  const r = JSON.parse(execFileSync(join(import.meta.dirname, "../scripts/devmem"), ["--json"], { encoding: "utf8" }));
  assert.deepEqual(Object.keys(r).sort(), ["orphans", "sessions", "stacks"]);
});

test("of two recorders only one writes", { skip: WINDOWS && "it measures Linux" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "devmem-test-")), devmem = join(import.meta.dirname, "../scripts/devmem"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const shell = spawn("sh", ["-c", '"$0" record --with-parent & "$0" record --with-parent & wait', devmem], { env: { ...process.env, DASHBOARD_DEVMEM_DIR: dir }, stdio: "ignore", detached: true });
  try {
    const lines = () => readdirSync(dir).filter((n) => n.endsWith(".jsonl")).flatMap((n) => parseRows(readFileSync(join(dir, n), "utf8")));
    for (let n = 0; n < 200 && !lines().length; n++) await wait(100);
    await wait(1_000);
    assert.equal(lines().length, 1);
    assert.ok(lines()[0].disk_total_mb! > 0);
  } finally { process.kill(-shell.pid!, "SIGKILL"); }
});
