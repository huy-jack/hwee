import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ends, Output } from "../src/output.ts";
import { killGroup, runShell } from "../src/shell.ts";

/** Runs it to its end. */
const run = (command: string, limitMs?: number, live: (text: string, stop: () => void) => void = () => {}) => new Promise<{ output: string; reason: string; parts: string[]; ms: number }>((done) => {
  const parts: string[] = [], t = Date.now();
  const s = runShell(command, { cwd: "/tmp", env: process.env, limitMs }, { part: (p) => { parts.push(p); live(p, () => killGroup(s.child)); }, end: (output, reason) => done({ output, reason, parts, ms: Date.now() - t }) });
});

test("output and errors come in the order in which the command wrote them", async () => {
  const { output, reason } = await run("echo one; echo two >&2; echo three; echo four >&2");
  assert.deepEqual([output, reason], ["one\ntwo\nthree\nfour", ""]);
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
