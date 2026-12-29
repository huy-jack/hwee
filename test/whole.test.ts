import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import { home, madeUpApi, until } from "../scripts/made-up-api.ts";

/* The page service, the session service and Claude Code together, as the page asks them. Only the API behind them is made up. */
const ends: (() => Promise<void> | void)[] = [];
after(async () => { for (const end of ends) await end(); });
const freePort = () => new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
async function place() {
  const api = await madeUpApi(), h = await home(api, undefined, await freePort()); ends.push(h.end, api.stop);
  const page = await h.page(), lists = async (p: string) => (await page.ask("GET", `/api/sessions?profile=${p}`)).body;
  return { ...h, api, front: page, lists };
}

describe("a move through the page service", { concurrency: 2 }, () => {
  test("the window, the move, and what the lists of both profiles say after it", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."); await p.front.ask("POST", `/api/sessions/${one}/pin`, { profile: "a", on: true });
    const label = (body: object) => p.front.ask("POST", `/api/sessions/${one}/label`, body); assert.equal((await label({ text: "LONG", colour: "" })).status, 400); assert.equal((await label({ text: "🚀", colour: "red" })).status, 400); assert.equal((await label({ text: " 🚀 ", colour: "blue" })).status, 200);
    assert.deepEqual((await p.lists("a")).labels, { [one]: { text: "🚀", colour: "blue" } }); assert.match((await p.front.ask("GET", `/api/sessions/${one}/recall?profile=a`)).body.first, /KIWI/);
    const { status, body: t } = await p.front.ask("GET", `/api/sessions/${one}/targets?profile=a&model=`); assert.equal(status, 200, t.error);
    assert.equal(t.targets.length, 1); assert.equal(t.targets[0].block, "", t.targets[0].why); assert.ok(t.tokens.whole > 0);
    const { body: brief } = await p.front.ask("GET", `/api/sessions/${one}/brief?profile=a`); assert.match(brief.text, /KIWI/);
    const { rooms } = (await p.front.ask("GET", "/api/profiles/room")).body; assert.deepEqual(rooms.map((r: any) => [r.profile, r.room.known]), [["a", false], ["b", false]], "a key has no limits");
    assert.equal((await p.lists("a")).carries, true);
    const moved = await p.front.ask("POST", `/api/sessions/${one}/move`, { profile: "a", to: "b", kind: "whole", text: "Go on", mode: "default", ...(t.targets[0].model && { model: t.targets[0].model }) }); assert.equal(moved.status, 201, moved.body.error);
    const two = moved.body.id, b = await until("the new one in its list", async () => { const l = await p.lists("b"); return l.moves[two]?.came?.state === "done" && l.pins.includes(two) && l; });
    assert.equal(b.sessions.find((s: any) => s.id === two).control, "full"); assert.equal(b.moves[two].came.from.id, one); assert.deepEqual(b.labels[two], { text: "🚀", colour: "blue" }, "your label went along");
    const a = await until("the first one is closed", async () => { const l = await p.lists("a"); return l.sessions.find((s: any) => s.id === one)?.control === "resume" && l; }); assert.equal(a.moves[one].went.to.id, two); assert.ok(!a.pins.includes(one), "your pin went along"); assert.ok(a.labels[one], "and the first one keeps its label"); assert.equal((await label({ text: "" })).status, 200); assert.deepEqual((await p.lists("a")).labels, {});
  });
  test("a copy, and a message that you changed, start without the label", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."); assert.equal((await p.front.ask("POST", `/api/sessions/${one}/label`, { text: "PR", colour: "" })).status, 200);
    const { items } = (await p.watch("a", one)).first, answer = items.findLast((i: any) => i.kind === "text").uuid, mine = items.find((i: any) => i.kind === "user").uuid;
    const copy = await p.front.ask("POST", `/api/sessions/${one}/copy`, { profile: "a", upTo: answer, mode: "default" }), edit = await p.front.ask("POST", `/api/sessions/${one}/edit`, { profile: "a", uuid: mine, text: "The word is PLUM.", mode: "default" });
    assert.deepEqual([copy.status, edit.status], [201, 201], `${copy.body.error} ${edit.body.error}`);
    const { labels } = await until("both in the list", async () => { const l = await p.lists("a"); return [copy.body.id, edit.body.session.id].every((id) => l.sessions.some((s: any) => s.id === id)) && l; });
    assert.deepEqual(labels, { [one]: { text: "PR", colour: "" } });
  });
  test("several: the account refuses the first one, so the others stay; and then they go one after the other", async () => {
    const p = await place(), ids = [await p.session("a", "One"), await p.session("a", "Two")], look = await p.front.ask("GET", `/api/moves/look?profile=a&ids=${ids}`);
    assert.deepEqual(look.body.sessions.map((s: any) => [s.id, s.targets[0].block]), ids.map((id) => [id, ""]));
    const go = async () => { const r = await p.front.ask("POST", "/api/moves", { profile: "a", to: "b", kind: "whole", text: "Go on", mode: "default", ids }); assert.equal(r.status, 200, r.body.error); return until("the end", async () => { const { group } = (await p.front.ask("GET", "/api/moves?profile=a")).body; return !group.on && group; }); };
    p.api.set("b", "403"); const no = await go(); assert.deepEqual(no.rows.map((r: any) => r.state), ["failed", "skipped"], JSON.stringify(no)); assert.deepEqual(p.ids("b"), []); assert.equal((await p.lists("a")).sessions.filter((s: any) => s.control === "full").length, 2, "both are open as before");
    p.api.set("b", "ok"); const yes = await go(); assert.deepEqual(yes.rows.map((r: any) => r.state), ["done", "done"], JSON.stringify(yes)); assert.deepEqual(p.ids("b").toSorted(), yes.rows.map((r: any) => r.to).toSorted());
    assert.equal((await p.front.ask("POST", "/api/moves", { profile: "a", to: "b", kind: "whole", text: "Go on", ids: [] })).status, 400);
  });
});
