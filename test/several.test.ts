import assert from "node:assert/strict";
import { test } from "node:test";
import type { Move } from "../src/moved.ts";
import { severalOf, startSeveral, stopSeveral, type Hands } from "../src/several.ts";

const until = async (what: () => boolean) => { for (let n = 0; n < 200 && !what(); n++) await new Promise((r) => setTimeout(r, 5)); assert.ok(what(), "it did not happen in a second"); };
/** Each test plays the other account: it says when a session has its first answer there. */
function hands(refuses: Record<string, string> = {}) {
  const log: string[] = [], notes = new Map<string, Partial<Move>>();
  const own: Hands = { every: 2, look: (id) => notes.get(id) as Move | undefined, go: async (id) => { log.push(id); if (refuses[id]) throw new Error(refuses[id]); notes.set(`new-${id}`, { state: "starting" }); return `new-${id}`; } };
  return { own, log, end: (id: string, m: Partial<Move>) => notes.set(`new-${id}`, m) };
}
const rows = (ids: string[]) => ids.map((id) => ({ id, title: id.toUpperCase() })), states = (p: string) => severalOf(p)!.rows.map((r) => r.state).join(" ");

test("one after the other, each after the first answer of the one before", async () => {
  const h = hands();
  startSeveral({ profile: "p1", to: "q", kind: "whole", rows: rows(["a", "b"]) }, h.own);
  await until(() => h.log.length === 1);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(h.log, ["a"]); assert.equal(states("p1"), "starts waits");
  h.end("a", { state: "done" }); await until(() => h.log.length === 2); assert.equal(states("p1"), "done starts"); assert.equal(severalOf("p1")!.rows[0].to, "new-a");
  h.end("b", { state: "done" }); await until(() => !severalOf("p1")!.on); assert.equal(states("p1"), "done done");
});
test("the first refusal of the account stops the rest", async () => {
  const h = hands();
  startSeveral({ profile: "p2", to: "q", kind: "whole", rows: rows(["a", "b", "c"]) }, h.own);
  await until(() => h.log.length === 1); h.end("a", { state: "failed", why: "403", stop: { why: "plan", resets: null, text: "No seat." } });
  await until(() => !severalOf("p2")!.on);
  assert.equal(states("p2"), "failed skipped skipped"); assert.equal(severalOf("p2")!.rows[0].why, "403"); assert.deepEqual(h.log, ["a"]);
});
test("one that cannot start is named, and the next one goes on; so does a limit of only one model", async () => {
  const h = hands({ a: "The disk has too little free space." });
  startSeveral({ profile: "p3", to: "q", kind: "brief", rows: rows(["a", "b", "c"]) }, h.own);
  await until(() => h.log.length === 2); assert.equal(severalOf("p3")!.rows[0].why, "The disk has too little free space.");
  h.end("b", { state: "failed", why: "no Fable", stop: { why: "model", resets: null, text: "" } });
  await until(() => h.log.length === 3); h.end("c", { state: "done" });
  await until(() => !severalOf("p3")!.on); assert.equal(states("p3"), "failed failed done");
});
test("you can stop it: the one that is on its way ends, and no other one starts", async () => {
  const h = hands();
  startSeveral({ profile: "p4", to: "q", kind: "whole", rows: rows(["a", "b"]) }, h.own);
  await until(() => h.log.length === 1);
  assert.throws(() => startSeveral({ profile: "p4", to: "q", kind: "whole", rows: rows(["b"]) }, h.own), /on their way/);
  stopSeveral("p4"); h.end("a", { state: "done" }); await until(() => !severalOf("p4")!.on);
  assert.equal(states("p4"), "done skipped"); assert.deepEqual(h.log, ["a"]);
  startSeveral({ profile: "p4", to: "q", kind: "whole", rows: rows(["b"]) }, h.own); assert.equal(states("p4"), "starts"); // the next group can go
  await until(() => h.log.length === 2); h.end("b", { state: "done" }); await until(() => !severalOf("p4")!.on);
});
