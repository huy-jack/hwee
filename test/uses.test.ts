import assert from "node:assert/strict";
import { test } from "node:test";
import type { User } from "../src/usage.ts";
import { canTick, change, isIdle, merge } from "../web/src/uses.ts";

const user = (pid: number, mb: number, more: Partial<User> = {}, status = "idle", control = "full"): User => ({ pid, mb, limitGb: 0, where: "~/dev", age: 9_000, idle: 20_000, session: { id: `s${pid}`, profile: "p", title: `Session ${pid}`, control, status, answeredAt: 0 } as User["session"], ...more });
const pids = (rows: { user: User }[]) => rows.map((r) => r.user.pid);

test("rows keep their place when the sizes change, and a new one comes last", () => {
  const first = merge([], [user(1, 300), user(2, 200)]), next = merge(first, [user(3, 900), user(2, 800), user(1, 100)]);
  assert.deepEqual(pids(next), [1, 2, 3]);
  assert.equal(next[1].user.mb, 800);
  assert.deepEqual(next.map((r) => r.tick), [true, true, false], "one that comes later has no tick: you did not see it when you looked");
});
test("ticked at the start: only what Hwee runs and what is idle for 4 hours", () => {
  const rows = merge([], [user(1, 1), user(2, 1, { idle: 14_399 }), user(3, 1, {}, "busy"), user(4, 1, {}, "needs-you"), user(5, 1, {}, "idle", "view"), user(6, 1, { session: null }), user(7, 1, {}, "idle", "background"), user(8, 1, { idle: null })]);
  assert.deepEqual(rows.filter((r) => r.tick).map((r) => r.user.pid), [1, 7]);
  assert.deepEqual(rows.filter(canTick).map((r) => r.user.pid), [1, 2, 7, 8]);
  assert.equal(isIdle(user(1, 1, { idle: 14_400 })), true);
});
test("your own tick wins, and one that gets work loses its tick for good", () => {
  let rows = change(change(merge([], [user(1, 1), user(2, 1, { idle: 60 })]), 1, { tick: false }), 2, { tick: true });
  rows = merge(rows, [user(1, 1), user(2, 1, { idle: 75 })]);
  assert.deepEqual(rows.map((r) => r.tick), [false, true]);
  rows = merge(rows, [user(1, 1), user(2, 1, { idle: 0 }, "busy")]);
  rows = merge(rows, [user(1, 1), user(2, 1)]);
  assert.deepEqual(rows.map((r) => r.tick), [false, false]);
});
test("a closed one keeps its name and its place while the process still ends, and after it", () => {
  let rows = change(merge([], [user(1, 300), user(2, 200)]), 1, { step: "closed" });
  rows = merge(rows, [user(1, 40, { session: null }), user(2, 200)]);
  assert.equal(rows[0].user.session?.title, "Session 1"); assert.equal(rows[0].user.mb, 300); assert.equal(canTick(rows[0]), false);
  rows = merge(rows, [user(2, 200)]);
  assert.deepEqual([rows[0].step, rows[1].step], ["closed", undefined]);
});
test("one that is closing is not called ended when its process leaves first", () => {
  assert.equal(merge(change(merge([], [user(1, 1)]), 1, { step: "closing" }), [])[0].step, "closing");
});
test("one that left by itself says so, and one without a session leaves no trace", () => {
  const rows = merge(merge([], [user(1, 1), user(2, 1, { session: null }), user(3, 1)]), [user(3, 1)]);
  assert.deepEqual(rows.map((r) => [r.user.pid, r.step, r.tick]), [[1, "ended", false], [3, undefined, true]]);
  assert.equal(merge(rows, [user(1, 1), user(3, 1)])[0].step, undefined, "one look can miss it");
});
