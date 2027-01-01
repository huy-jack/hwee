import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { ends, Output } from "../src/output.ts";
import { homedir, tmpdir, WINDOWS } from "../src/path.ts";
import { runShell } from "../src/shell.ts";
import { listPrograms, shellCommand } from "../src/windows.ts";

/** Runs it to its end. */
const run = (command: string, limitMs?: number, live: (text: string, stop: () => void) => void = () => {}) => new Promise<{ output: string; reason: string; parts: string[]; ms: number }>((done) => {
  const parts: string[] = [], t = Date.now();
  const s = runShell(command, { cwd: WINDOWS ? homedir() : tmpdir(), env: process.env, limitMs }, { part: (p) => { parts.push(p); live(p, () => s.stop()); }, end: (output, reason) => done({ output, reason, parts, ms: Date.now() - t }) });
});

test("output and errors come in the order in which the command wrote them", async () => {
  const { output, reason } = await run("echo one; echo two >&2; echo three; echo four >&2");
  assert.deepEqual([output, reason], ["one\ntwo\nthree\nfour", ""]);
});
test("on Windows it runs in Git Bash, not in the Linux that is there too", { skip: !WINDOWS }, async () => {
  const { output } = await run("pwd; uname -o; cmd //c ver");
  assert.match(output, /^\/[a-z]\//); assert.match(output, /\nMsys\n/); assert.match(output, /Microsoft Windows/);
});
test("on Windows a stop also ends what Windows itself has lost: the parents of these have ended", { skip: !WINDOWS }, async () => {
  const mark = String(Date.now() % 100_000 + 100), still = async () => (await listPrograms()).split("\n").filter((l) => l.includes(`-n ${mark} 127.0.0.1`) && !l.includes("powershell"));
  let seen = 0;
  const r = await run(`(ping -n ${mark} 127.0.0.1 >/dev/null &) ; (cmd //c "ping -n ${mark} 127.0.0.1 >NUL" &); echo on; sleep 30`, undefined, (_, stop) => void still().then((all) => { seen = all.length; stop(); }));
  assert.equal(r.reason, "Stopped."); assert.ok(seen >= 2, String(seen)); await new Promise((r) => setTimeout(r, 300)); assert.deepEqual(await still(), []);
});
test("on Windows without Git Bash it runs in PowerShell", { skip: !WINDOWS }, async () => {
  const all = (command: string) => new Promise<{ output: string; reason: string }>((done) => {
    const { file, args, bash } = shellCommand(command, { SystemRoot: process.env.SystemRoot }); assert.equal(bash, null);
    execFile(file, args, { encoding: "utf8" }, (e, output) => done({ output: output.trim(), reason: e ? String(e.code) : "" }));
  });
  assert.deepEqual(await all('$a = 40 + 2; Write-Output "caf\u00e9 $a"\nWrite-Output two'), { output: "caf\u00e9 42\r\ntwo", reason: "" });
  assert.equal((await all("cmd /c exit 3")).reason, "3"); assert.equal((await all("Get-Item C:/not-there")).reason, "1");
});
test("quotes, lines and the numbers in errors are those of your command", async () => {
  const { output, reason } = await run(`echo "a  'b' $((1+1))" '$0'\ncat <<X\nin\nX\nnosuchthing\nexit 3`);
  assert.equal(reason, "Exit code 3"); assert.match(output, /^a {2}'b' 2 \$0\nin\nbash: line 5: nosuchthing: command not found$/);
});
test("the output comes while the command runs", async () => {
  let at = 0; const t = Date.now(), { parts, output, ms } = await run("echo start; sleep 1; echo end", undefined, () => { at ||= Date.now() - t; });
  assert.equal(parts[0], "start\n"); assert.ok(at < 700, `after ${at} ms`); assert.ok(ms >= 1000); assert.equal(output, "start\nend");
});
test("a long output keeps its start and its end, and the page gets little at once", async () => {
  const { output, parts } = await run("echo first; seq 1 60000; sleep 0.4; echo last; exit 1");
  assert.match(output, /^first\n1\n2\n/); assert.match(output, /60000\nlast$/); assert.match(output, /characters are left out here/); assert.ok(output.length < 30_100, String(output.length));
  assert.ok(parts.every((p) => p.length <= 5_010)); assert.ok(parts.some((p) => p.startsWith("\n…\n") && p.endsWith("60000\n")));
});
test("the limit, a stop, and what the command started", async () => {
  const late = await run("echo a; sleep 30 & sleep 30", 400);
  assert.deepEqual([late.output, late.reason], ["a", "Stopped after 2 minutes."]); assert.ok(late.ms < 5_000);
  const stopped = await run("echo a; sleep 30", undefined, (_, stop) => stop());
  assert.deepEqual([stopped.output, stopped.reason], ["a", "Stopped."]);
});
test("nothing is cut through the middle of a sign", () => {
  const o = new Output(); for (let i = 0; i < 9; i++) o.add(`${i ? "" : "x"}${"😀".repeat(3_000)}`);
  assert.ok(o.text.isWellFormed()); assert.match(o.text, /left out/);
  assert.ok(ends(`x${"😀".repeat(50)}`, 10, 10).isWellFormed()); assert.equal(ends("abc", 1, 2), "abc");
  const small = new Output(); small.add("a"); small.add("b"); assert.equal(small.text, "ab");
});
