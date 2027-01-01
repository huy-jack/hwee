import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { after, test } from "node:test";
import { mkdtempSync, program as script } from "../scripts/temp.ts";

/* The parts for a Mac. They run on Linux too: its ps knows the same questions. The answers of a real Mac are below as text. */
const mac = WINDOWS ? test.skip : test;
process.env.DASHBOARD_PLATFORM = "darwin";
delete process.env.XDG_RUNTIME_DIR;
// A Claude folder of its own: the notes below must never land in a real one.
const CLAUDE = mkdtempSync(join(tmpdir(), "claude-test-"));
writeFileSync(join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), JSON.stringify({ profiles: [{ id: "test", name: "Test", dir: CLAUDE }] }));
const { endHolder, holderOf, isHolder, isOver, nameHolder, parsePs, psNow } = await import("../src/holder.ts"), { HOME } = await import("../src/profile.ts");
const { CACHE } = await import("../src/paths.ts"), { socketAt } = await import("../src/socket.ts"), { groupState, isWaiting, prepareGroups, room, start } = await import("../src/contain.ts"), { unpack } = await import("../src/voice-get.ts");

const children: number[] = [];
after(() => { for (const pid of children) try { process.kill(pid, "SIGKILL"); } catch { /* ended */ } });
/** A program that ps shows as "claude". */
async function program(name = "claude"): Promise<number> {
  const child = spawn("bash", ["-c", `exec -a ${name} sleep 60`], { stdio: "ignore" });
  children.push(child.pid!);
  for (let n = 0; n < 50 && !(await psNow()).get(child.pid!)?.command.startsWith(name); n++) await new Promise((r) => setTimeout(r, 20));
  return child.pid!;
}

mac("Mac: the list of programs, also with spaces in a name and a day of one digit", () => {
  const all = parsePs(`    1     0 Ss   Sat Dec  5 08:01:02 2026     /sbin/launchd
  812     1 S    Thu Dec 24 01:02:03 2026     /Applications/Visual Studio Code.app/Contents/MacOS/Electron
 4711  4700 S+   Thu Dec 24 03:04:05 2026     claude --resume
${process.pid}     1 R    Thu Dec 24 03:04:05 2026     node
`);
  assert.deepEqual(all.get(1), { parent: 0, state: "S", start: String(Date.UTC(2026, 11, 5, 8, 1, 2)), began: Date.UTC(2026, 11, 5, 8, 1, 2), command: "/sbin/launchd" });
  assert.equal(all.get(812)!.command, "/Applications/Visual Studio Code.app/Contents/MacOS/Electron");
  assert.equal(all.get(4711)!.parent, 4700);
  assert.throws(() => parsePs(""), "an empty list must not mean that everything ended");
  assert.throws(() => parsePs("    1     0 Ss   Sat Dec  5 08:01:02 2026     /sbin/launchd\n"), "a list without this very process is not the whole list");
});
mac("Mac: the window that a session is in has a name", () => {
  const of = (...above: string[]) => nameHolder("cli", above).app;
  assert.equal(of("-zsh", "login -pf me", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"), "Terminal");
  assert.equal(of("-zsh", "/Applications/iTerm.app/Contents/MacOS/iTerm2"), "iTerm");
  assert.equal(of("/bin/zsh -il", "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper"), "VS Code");
  assert.equal(of("/bin/zsh -il", "/Applications/Cursor.app/Contents/MacOS/Cursor"), "Cursor");
  assert.equal(of("vim /Applications/Cursor.app/x"), "");
});
mac("Mac: only a process that is really gone is over", async () => {
  const pid = await program();
  assert.equal(await isOver(pid), false);
  assert.equal(await isOver(pid, "1"), true, "the same number with another start");
  process.kill(pid, "SIGKILL"); await new Promise((r) => setTimeout(r, 200));
  assert.equal(await isOver(pid), true);
});
mac("Mac: a session in a terminal is closed only when the process is Claude and older than its note", async () => {
  const profile = "test", dir = join(CLAUDE, "sessions"), id = "11111111-1111-4111-8111-111111111111";
  mkdirSync(dir, { recursive: true });
  const note = (pid: number, more = {}) => writeFileSync(join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId: id, kind: "interactive", entrypoint: "cli", startedAt: Date.now() + 1000, procStart: "in a form that nobody told us", ...more }));
  const reused = await program(); note(reused, { startedAt: Date.now() - 60_000 });
  await assert.rejects(endHolder(profile, reused, id), { status: 409 }, "a new process with an old number");
  const other = await program("vim"); note(other);
  await assert.rejects(endHolder(profile, other, id), { status: 409 }, "not Claude");
  const right = await program(); note(right);
  await assert.rejects(endHolder(profile, right, id.replace("1", "2")), { status: 409 }, "another session");
  assert.deepEqual([await isOver(reused), await isOver(other), await isOver(right)], [false, false, false]);
  assert.equal((await holderOf(profile, right)).terminal, true);
  await endHolder(profile, right, id);
  assert.equal(await isOver(right), true);
  assert.equal(isHolder({ sessionId: id, kind: "interactive" }, (await psNow()).get(reused)!, id), false, "a note without its time");
});
mac("Mac: no groups, no wait when macOS does not answer, and the places of a Mac", async () => {
  await prepareGroups(); await room();
  const { child, limitGb } = start("true", [], { env: process.env, stdio: "ignore" });
  assert.equal(limitGb, 0); assert.equal(child.spawnfile, "true"); assert.equal(groupState(child.pid), null);
  assert.equal(CACHE, `${HOME}/Library/Caches`);
  assert.deepEqual(unpack("a.tar.bz2", "b"), ["/usr/bin/tar", ["-xjf", "a.tar.bz2", "-C", "b"]]);
  assert.equal(socketAt("/Users/a/.config/hwee", 5197), "/Users/a/.config/hwee/host-5197.sock");
  const short = socketAt(`/Users/${"a".repeat(100)}/.config/hwee`, 5197);
  assert.ok(short.startsWith(tmpdir()) && Buffer.byteLength(short) < 104, short);
});

/* The forms below are those of Apple's source (system_cmds: sysctl.c and vm_stat.c), with made-up numbers. */
const { claudeTrees, parseFolders, parseMemory, parseSizes } = await import("../src/mac.ts"), { judgeMemory, toHealth, FIRST_WATCH, step } = await import("../src/health.ts");
const SYSCTL = (level: number | string, swap = "total = 2048.00M  used = 1022.75M  free = 1025.25M  (encrypted)") => `hw.memsize: 17179869184\nvm.swapusage: ${swap}\nkern.memorystatus_vm_pressure_level: ${level}\n`;
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                 4096.
Pages active:                             300000.
Pages speculative:                          2000.
Pages wired down:                         128000.
Pages purgeable:                            6400.
"Translation faults":                  123456789.
File-backed pages:                        160000.
Anonymous pages:                          518400.
Pages stored in compressor:               400000.
Pages occupied by compressor:             192000.
`;
mac("Mac: memory is counted as Activity Monitor does, and macOS says how bad it is", () => {
  const m = parseMemory(SYSCTL(1), VM_STAT); // (518400 - 6400 + 128000 + 192000) pages of 16 KB are 13000 MB
  assert.deepEqual(m, { avail_mb: 3_384, total_mb: 16_384, swap_used_mb: 1_023, swap_total_mb: 2_048, psi_full: 0, pressure: 1 });
  const row = (level: number, avail_mb = 300, t = 0) => ({ ...m, avail_mb, pressure: level, t: new Date(1_800_000_000_000 + t * 1000).toISOString() });
  assert.deepEqual([1, 2, 4].map((n) => judgeMemory(row(n))), ["ok", "warn", "critical"], "300 MB free is no problem while macOS says so");
  const of = (level: number) => toHealth([row(level), row(level, 300, 15)].reduce(step, FIRST_WATCH), 1_800_000_016_000)!;
  assert.deepEqual([of(1).why, of(2).why, of(4).why], [[], ["macOS says that memory is low."], ["macOS says that memory is almost used up."]]);
  assert.deepEqual([of(1).ram.limits, of(1).windows, of(1).system.name], [null, null, "macOS"]);
  assert.equal(toHealth(step(FIRST_WATCH, { ...m, ...row(1), swap_total_mb: 0 }), 1_800_000_016_000)!.swap, null, "a Mac that never needed swap has none");
});
mac("Mac: without the word of macOS there are no numbers, and not a guess", () => {
  for (const [sysctl, vm] of [[SYSCTL(""), VM_STAT], [SYSCTL(3), VM_STAT], ["", VM_STAT], [SYSCTL(1), ""], [SYSCTL(1), VM_STAT.replace("Anonymous", "Other")]]) assert.throws(() => parseMemory(sysctl, vm), /does not know/);
});
mac("Mac: a session counts with what it started, and the background service with nothing", () => {
  const p = (parent: number, command: string) => ({ parent, command, began: 0 });
  const all = new Map([[1, p(0, "/sbin/launchd")], [10, p(1, "-zsh")], [11, p(10, "claude --resume")], [12, p(11, "npm exec mcp")], [13, p(12, "node mcp.js")], [14, p(11, "claude -p help")],
    [20, p(11, "/Users/me/.local/share/claude/versions/2.1.0 daemon run")], [21, p(20, "claude bg-pty-host")], [22, p(21, "claude --bg-spare")], [30, p(1, "node server.js")], [31, p(30, "/opt/x/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude --print")],
    [40, p(1, "/Applications/Claude.app/Contents/MacOS/Claude")], [41, p(10, "vim claude.md")]]);
  const sizes = new Map([...all.keys()].map((pid) => [pid, 1024]));
  assert.deepEqual(claudeTrees(all, sizes).map((s) => [s.pid, s.mb, s.spare]), [[11, 4, false], [22, 1, true], [31, 1, false]]);
  assert.deepEqual([...parseSizes("    1  20480\n 4711 312000\n")], [[1, 20_480], [4711, 312_000]]);
  assert.throws(() => parseSizes("    1\n 4711\n"), /did not tell/, "no sizes is not the same as 0 MB");
  assert.deepEqual([...parseFolders("p11\nfcwd\nn/Users/me/dev/shop\np22\nfcwd\nn/Users/me/a b\n")], [[11, "/Users/me/dev/shop"], [22, "/Users/me/a b"]]);
});
mac("Mac: after a restart the sessions wait while macOS says critical, and not at a warning", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sysctl-test-")), path = process.env.PATH, level = (n: number) => { script(join(dir, "sysctl"), `#!/bin/sh\n[ "$2" = kern.memorystatus_vm_pressure_level ] && echo ${n}\n`); };
  process.env.PATH = `${dir}:${path}`;
  try {
    level(2); await room(); assert.equal(isWaiting(), false);
    level(4); let done = false; const wait = room().then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 500)); assert.deepEqual([isWaiting(), done], [true, false]);
    level(1); await wait; assert.equal(isWaiting(), false);
  } finally { process.env.PATH = path; }
});
