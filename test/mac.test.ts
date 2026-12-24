import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

/* The parts for a Mac. They run here on Linux: its ps knows the same questions. The answers of a real Mac are below as text. */
process.env.DASHBOARD_PLATFORM = "darwin";
delete process.env.XDG_RUNTIME_DIR;
// A Claude folder of its own: the notes below must never land in a real one.
const CLAUDE = mkdtempSync(join(tmpdir(), "claude-test-"));
writeFileSync(join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), JSON.stringify({ profiles: [{ id: "test", name: "Test", dir: CLAUDE }] }));
const { endHolder, holderOf, isHolder, isOver, nameHolder, parsePs, psNow } = await import("../src/holder.ts"), { HOME } = await import("../src/profile.ts");
const { CACHE } = await import("../src/paths.ts"), { socketAt } = await import("../src/socket.ts"), { groupState, prepareGroups, room, start } = await import("../src/contain.ts"), { unpack } = await import("../src/voice-get.ts");

const children: number[] = [];
after(() => { for (const pid of children) try { process.kill(pid, "SIGKILL"); } catch { /* ended */ } });
/** A program that ps shows as "claude". */
async function program(name = "claude"): Promise<number> {
  const child = spawn("bash", ["-c", `exec -a ${name} sleep 60`], { stdio: "ignore" });
  children.push(child.pid!);
  for (let n = 0; n < 50 && !(await psNow()).get(child.pid!)?.command.startsWith(name); n++) await new Promise((r) => setTimeout(r, 20));
  return child.pid!;
}

test("Mac: the list of programs, also with spaces in a name and a day of one digit", () => {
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
test("Mac: the window that a session is in has a name", () => {
  const of = (...above: string[]) => nameHolder("cli", above).app;
  assert.equal(of("-zsh", "login -pf me", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"), "Terminal");
  assert.equal(of("-zsh", "/Applications/iTerm.app/Contents/MacOS/iTerm2"), "iTerm");
  assert.equal(of("/bin/zsh -il", "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper"), "VS Code");
  assert.equal(of("/bin/zsh -il", "/Applications/Cursor.app/Contents/MacOS/Cursor"), "Cursor");
  assert.equal(of("vim /Applications/Cursor.app/x"), "");
});
test("Mac: only a process that is really gone is over", async () => {
  const pid = await program();
  assert.equal(await isOver(pid), false);
  assert.equal(await isOver(pid, "1"), true, "the same number with another start");
  process.kill(pid, "SIGKILL"); await new Promise((r) => setTimeout(r, 200));
  assert.equal(await isOver(pid), true);
});
test("Mac: a session in a terminal is closed only when the process is Claude and older than its note", async () => {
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
test("Mac: no groups, no wait for memory, and the places of a Mac", async () => {
  await prepareGroups(); await room();
  const { child, limitGb } = start("true", [], { env: process.env, stdio: "ignore" });
  assert.equal(limitGb, 0); assert.equal(child.spawnfile, "true"); assert.equal(groupState(child.pid), null);
  assert.equal(CACHE, `${HOME}/Library/Caches`);
  assert.deepEqual(unpack("a.tar.bz2", "b"), ["/usr/bin/tar", ["-xjf", "a.tar.bz2", "-C", "b"]]);
  assert.equal(socketAt("/Users/a/.config/hwee", 5197), "/Users/a/.config/hwee/host-5197.sock");
  const short = socketAt(`/Users/${"a".repeat(100)}/.config/hwee`, 5197);
  assert.ok(short.startsWith(tmpdir()) && Buffer.byteLength(short) < 104, short);
});
