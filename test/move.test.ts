import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { program } from "../scripts/temp.ts";
import { join, WINDOWS } from "../src/path.ts";
import { after, describe, test } from "node:test";
import { home, madeUpApi, until } from "../scripts/made-up-api.ts";

/* The whole way of a move, with the real session service and the real Claude Code. Each test has its own home folder and API, so they run at the same time. */
const ends: (() => Promise<void> | void)[] = [];
after(async () => { for (const end of ends) await end(); });
async function place(sends?: Record<string, string[]>) {
  const api = await madeUpApi(), h = await home(api, sends); ends.push(h.end, api.stop);
  const move = (id: string, more: object = {}) => h.post(id, "move", { profile: "a", to: "b", kind: "whole", text: "Go on", mode: "default", ...more });
  const note = (id: string, state: string) => until(`the note of ${id.slice(0, 4)} to say ${state}`, () => h.notes().find((m) => m?.from?.id === id && m.state === state));
  /** Nothing of a move is left in the second profile. */
  const clean = (newId: string) => {
    assert.deepEqual(h.ids("b"), [], "no conversation");
    for (const d of ["tasks", "file-history", "session-env"]) assert.ok(!existsSync(join(h.dir("b"), d, newId)), `${d} of the new session`);
    assert.ok(!existsSync(h.project("b")), "the project folder was not there before");
  };
  return { api, ...h, move, note, clean };
}

describe("a session goes on in another profile", { concurrency: 4 }, () => {
  test("the whole conversation goes along, and the first session closes after the first good answer", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI.");
    // What the fork of Claude Code does not bring.
    mkdirSync(join(p.project("a"), one, "subagents"), { recursive: true }); writeFileSync(join(p.project("a"), one, "subagents", "agent-x.jsonl"), "{}\n");
    mkdirSync(join(p.project("a"), one, "tool-results"), { recursive: true }); writeFileSync(join(p.project("a"), one, "tool-results", "big.txt"), "big\n");
    mkdirSync(join(p.dir("a"), "tasks", one), { recursive: true }); writeFileSync(join(p.dir("a"), "tasks", one, "1.json"), JSON.stringify({ id: "1", subject: "Cut the kiwi", status: "pending" }));
    await p.post(one, "rename", { title: "Fruit" }); await p.idle(one);
    const before = readFileSync(join(p.project("a"), `${one}.jsonl`), "utf8");
    const watching = await p.watch("a", one); assert.deepEqual(watching.first.move, {}); assert.equal((await p.ask("GET", "/live")).body.carries, true, "this service can do it");
    const { status, body } = await p.move(one); assert.equal(status, 201, body.error);
    const two = body.id; assert.notEqual(two, one); assert.equal(body.profile, "b"); assert.equal(body.title, "Fruit");
    await p.note(one, "done"); await until("the first one to close", async () => (await p.list()).every((s) => s.id !== one));
    assert.match(p.api.of("b")[0].text, /The word is KIWI/); assert.match(p.api.of("b")[0].text, /Go on/);
    assert.equal(p.api.of("b")[0].model, "claude-haiku-5-5", "the model of the first session");
    assert.deepEqual(p.ids("a"), [one]); assert.deepEqual(p.ids("b"), [two], "the copy that it started from is gone, and no id is in two profiles");
    assert.ok(readFileSync(join(p.project("a"), `${one}.jsonl`), "utf8").startsWith(before.trimEnd().split("\n").slice(0, 3).join("\n")), "the first conversation is still there");
    assert.ok(existsSync(join(p.project("b"), two, "subagents", "agent-x.jsonl"))); assert.ok(!existsSync(join(p.project("b"), two, "tool-results")), "large results stay where they are");
    assert.equal(JSON.parse(readFileSync(join(p.dir("b"), "tasks", two, "1.json"), "utf8")).subject, "Cut the kiwi");
    const next = await p.watch("b", two); assert.equal(next.first.move.came.from.id, one); assert.equal(next.first.move.came.state, "done"); assert.equal(next.first.todos[0].title, "Cut the kiwi");
    const old = await p.watch("a", one); assert.equal(old.first.move.went.to.id, two); assert.equal(old.first.move.went.state, "done");
    assert.ok(p.notes()[0].reads.includes(join(p.project("a"), one)), "it may read the large results");
    // It is a normal session now, also after it closed.
    await p.idle(two); await p.post(two, "close"); await until("it to close", async () => !(await p.list()).length);
    assert.equal((await p.post(two, "message", { profile: "b", text: "And now?", photos: [], mode: "default" })).status, 200);
    await until("the next answer", () => p.api.of("b").length >= 2 && p.api.of("b").at(-1)!.text.includes("And now?")); assert.match(p.api.of("b").at(-1)!.text, /KIWI/);
    assert.equal((await p.list())[0].title, "Fruit");
    watching.close(); next.close(); old.close();
  });

  test("the list knows what still runs after Claude's answer, and when it ended", async () => {
    const p = await place(), one = await p.session("a", "Hello"), mine = async () => (await p.list()).find((s) => s.id === one)!; assert.equal((await mine()).runs, undefined); p.api.set("a", "run:while [ ! -e go ]; do sleep 0.1; done");
    await p.post(one, "message", { profile: "a", text: "Test it", photos: [], mode: "default" }); const asked = await until("the request", async () => (await mine()).ask); await p.post(one, "answer", { requestId: asked.requestId, decision: "allow" });
    const s = await until("the answer, with the command still there", async () => { const x = await mine(); return x.status === "idle" && x.runs ? x : null; }); assert.deepEqual(s.runs, ["Run the long test"]);
    p.api.set("a", "ok"); writeFileSync(join(s.cwd, "go"), ""); await until("the end of it", async () => { const x = await mine(); return x.status === "idle" && !x.runs; });
  });

  for (const how of ["403", "429", "long", "busy"] as const) test(`the other account answers ${how}: the first session stays, and nothing is left`, async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."); p.api.set("b", how);
    const watching = await p.watch("a", one), { status, body } = await p.move(one, { text: "Please go on" }); assert.equal(status, 201, body.error);
    const m = await p.note(one, "failed"); assert.equal(m.text, "Please go on"); assert.ok(m.why, "it says why"); assert.equal(m.stop?.why, { 403: "plan", 429: "limit", long: undefined, busy: undefined }[how]);
    p.clean(body.id);
    assert.deepEqual((await p.list()).map((s) => s.id), [one]);
    await until("the page to hear it", () => watching.events.some((e) => e.type === "move" && e.move.went.state === "failed" && e.move.went.text === "Please go on"));
    const back = await p.post(one, "dropmove"); assert.equal(back.body.text, "Please go on"); assert.equal((await p.post(one, "dropmove", { id: back.body.id })).status, 200); assert.deepEqual(p.notes(), []);
    p.api.set("a", "ok"); assert.equal((await p.post(one, "message", { profile: "a", text: "Still here?", photos: [], mode: "default" })).status, 200);
    await until("an answer in the first one", () => p.api.of("a").at(-1)!.text.includes("Still here?")); watching.close();
  });

  test("while it waits, the first session is locked, a second press gets the same session, and you can cancel", async () => {
    const p = await place(), one = await p.session("a", "Hello"); p.api.set("b", "hang");
    const [x, y] = await Promise.all([p.move(one), p.move(one)]); assert.equal(x.status, 201); assert.equal(y.body.id, x.body.id); const two = x.body.id;
    await until("the request", () => p.api.of("b").length); assert.equal((await p.move(one)).body.id, two);
    for (const [id, action, body] of [[one, "message", { profile: "a", text: "x", photos: [], mode: "default" }], [one, "close", {}], [one, "closeidle", {}], [one, "rename", { title: "x" }], [two, "message", { profile: "b", text: "x", photos: [], mode: "default" }], [two, "move", { profile: "b", to: "a", kind: "whole", text: "x", photos: [], mode: "default" }]] as const) assert.equal((await p.post(id, action, body)).status, 409, `${action} of ${id === one ? "the first" : "the second"}`);
    await p.ask("POST", "/close-unused", { hours: 0.0000001 }); assert.equal((await p.list()).length, 2);
    assert.equal((await p.post(one, "cancelmove")).status, 200); const m = await p.note(one, "failed"); assert.equal(m.cancelled, true); p.clean(two);
    assert.equal(p.api.of("b").length, 1); assert.equal((await p.post(one, "cancelmove")).status, 409, "too late now");
  });

  test("a tool that waits for your yes is a good answer", async () => {
    const p = await place(), one = await p.session("a", "Hello"); p.api.set("b", "tool");
    const { body } = await p.move(one); await p.note(one, "done");
    await until("its question", async () => (await p.list()).some((s) => s.id === body.id && s.status === "needs-you" && s.ask.tool === "Bash"));
  });

  test("the service refuses by itself: direction off, a folder of another profile, a link, a folder that is gone", async () => {
    const p = await place({ b: ["a"] }), one = await p.session("a", "Hello");
    const refused = async (what: RegExp, more: object = {}) => { const { status, body } = await p.move(one, more); assert.ok(status >= 400 && status < 500, `${status}`); assert.match(body.error, what); assert.deepEqual(p.notes(), []); };
    await refused(/not turned on/i); await refused(/not turned on/i, { kind: "brief", brief: "Work" }); await refused(/unknown/i, { to: "c" });
    p.profiles({ a: { folders: [p.work] } }, { a: ["b"] }); await refused(/belongs to the profile A/);
    p.profiles({}, { a: ["b"] }); await refused(/command/, { text: "!ls" }); await refused(/clear/, { text: "/clear" });
    mkdirSync(join(p.dir("b"), "projects"), { recursive: true }); symlinkSync(p.project("a"), p.project("b")); await refused(/link/); rmSync(p.project("b"));
    assert.deepEqual(p.ids("b"), []); assert.equal(p.api.of("b").length, 0, "nothing went to the other account");
    await p.post(one, "close"); await until("it to close", async () => !(await p.list()).length); renameSync(p.work, `${p.work}2`); await refused(/not found/i);
  });

  test("a short text: a new conversation that may read only the one file", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."), other = await p.session("a", "The word is MANGO.");
    const { status, body } = await p.move(one, { kind: "brief", brief: "This is the work so far.", text: "Go on" }); assert.equal(status, 201, body.error);
    await p.note(one, "done"); const [asked] = p.api.of("b"); assert.doesNotMatch(asked.text, /The word is KIWI/); assert.match(asked.text, /This is the work so far\.\\n\\nGo on/);
    const [m] = p.notes(); assert.equal(m.file, join(p.project("a"), `${one}.jsonl`)); assert.deepEqual(m.reads, []); assert.deepEqual(p.ids("b"), [body.id]); assert.deepEqual(p.ids("a").sort(), [one, other].sort());
    // Only the words of the file itself prove that it was read: Claude Code also asks the API for other things.
    let turn = 0;
    const read = async (id: string, word: string) => {
      const text = `Look there, time ${++turn}`; await p.idle(body.id); p.api.set("b", `read:${join(p.project("a"), `${id}.jsonl`)}`);
      await p.post(body.id, "message", { profile: "b", text, photos: [], mode: "default" });
      return until("the words of the file, or a question", async () => ((await p.list()).find((x) => x.id === body.id)?.status === "needs-you" ? "asks" : p.api.of("b").some((s) => s.text.split(text)[1]?.includes(`The word is ${word}`)) ? "reads" : ""));
    };
    assert.equal(await read(one, "KIWI"), "reads");
    await p.idle(body.id); await until("it to be noted", () => readFileSync(join(p.state, "open-1.json"), "utf8").includes(body.id)); await p.stop(); await p.start(); await p.idle(body.id);
    assert.equal((await p.list()).find((s) => s.id === body.id).title, "The word is KIWI.", "the title of the first one"); assert.equal(await read(one, "KIWI"), "reads", "also after a restart"); assert.equal(await read(other, "MANGO"), "asks", "no other conversation");
  });

  test("a stopped session, and messages that Claude had not read go along", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."); p.api.set("a", "hang");
    for (const text of ["Peel it", "Then slice it"]) assert.equal((await p.post(one, "message", { profile: "a", text, photos: [], mode: "default" })).status, 200);
    await until("the first to be read", () => p.api.of("a").some((s) => s.text.includes("Peel it")));
    const { status, body } = await p.move(one, { text: "And eat it" }); assert.equal(status, 201, body.error); await p.note(one, "done");
    const asked = p.api.of("b")[0].text; assert.match(asked, /KIWI/); assert.match(asked, /Peel it/); assert.match(asked, /Then slice it\\n\\nAnd eat it/);
    // Back again, from a session that is closed.
    p.api.set("a", "ok"); await p.idle(body.id); await p.post(body.id, "close"); await until("it to close", async () => !(await p.list()).length);
    const back = await p.move(body.id, { profile: "b", to: "a", text: "Home again" }); assert.equal(back.status, 201, back.body.error); await p.note(body.id, "done"); assert.equal(p.ids("a").length, 2, "a third session, and not the first one again");
  });

  test("a restart before the first good answer: the first session opens again with your text", async () => {
    const p = await place(), one = await p.session("a", "Hello"); p.api.set("b", "hang");
    const { body } = await p.move(one, { text: "Not lost" }); await until("the request", () => p.api.of("b").length); await until("both to be noted", () => readFileSync(join(p.state, "open-1.json"), "utf8").includes(body.id));
    await p.stop(); assert.equal(p.notes()[0].state, "starting", "a normal stop decides nothing"); await p.start();
    const m = await p.note(one, "failed"); assert.equal(m.text, "Not lost"); p.clean(body.id);
    await until("the first one to open again", async () => (await p.list()).map((s) => s.id).join() === one);
  });

  test("a crash after the good answer: the move is finished, and only the new session opens again", async () => {
    const p = await place(), one = await p.session("a", "Hello"), { body } = await p.move(one); await p.note(one, "done"); await p.idle(body.id);
    await until("the new one to be noted", () => { const t = readFileSync(join(p.state, "open-1.json"), "utf8"); return t.includes(body.id) && !t.includes(one); });
    await p.stop("SIGKILL");
    // As it was a moment before the note was written.
    const file = join(p.state, "moves-1.json"), open = join(p.state, "open-1.json"), saved = JSON.parse(readFileSync(open, "utf8")), notes = p.notes(); writeFileSync(file, JSON.stringify({ list: [{ ...notes[0], state: "starting", text: "Go on" }] }));
    writeFileSync(open, JSON.stringify({ ...saved, sessions: [{ ...saved.sessions[0], id: one, profile: "a" }, ...saved.sessions] })); writeFileSync(join(p.project("b"), `${notes[0].temp}.jsonl`), "{}\n");
    await p.start(); await p.note(one, "done"); await until("the new one to open again", async () => (await p.list()).map((s) => s.id).join() === body.id); assert.deepEqual(p.ids("b"), [body.id]);
  });

  test("/carried is noted once the page service took your marks along", async () => {
    const p = await place(), one = await p.session("a", "Hello"), { body } = await p.move(one), m = await p.note(one, "done"); assert.equal(m.told, false);
    assert.equal((await p.ask("POST", "/carried", { id: body.id })).status, 200); assert.equal(p.notes()[0].told, true); assert.ok(readdirSync(p.state).includes("moves-1.json"));
  });

  test("what you wrote for a move that failed goes along with the next one, once", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."); p.api.set("b", "403");
    await p.move(one, { text: "Also fix the lid" }); await p.note(one, "failed"); await p.move(one, { text: "Go on" }); assert.equal((await until("the second no", () => p.notes().find((m) => m.state === "failed" && m.text.includes("Go on")))).text, "Also fix the lid\n\nGo on");
    p.api.set("b", "ok"); const { status, body } = await p.move(one, { text: "Also fix the lid\n\nGo on" }); assert.equal(status, 201, body.error); await p.note(one, "done");
    const asked = p.api.of("b").at(-1)!.text; assert.match(asked, /Also fix the lid\\n\\nGo on/); assert.equal(asked.split("Also fix the lid").length, 2, "the same words are not there twice");
  });

  test("your text stays until the page says that it has it", async () => {
    const p = await place(), one = await p.session("a", "Hello"); p.api.set("b", "403"); const { body: next } = await p.move(one, { text: "Not lost" }); await p.note(one, "failed");
    for (let n = 0; n < 2; n++) { const { status, body } = await p.post(one, "dropmove"); assert.equal(status, 200, body.error); assert.deepEqual([body.id, body.text], [next.id, "Not lost"]); }
    for (let n = 0; n < 2; n++) assert.equal((await p.post(one, "dropmove", { id: next.id })).status, 200, "also when the first answer was lost");
    assert.deepEqual(p.notes(), []);
  });

  test("a second stop while a move is looked at: every session still opens again; a broken note stops nothing", async () => {
    const p = await place(), one = await p.session("a", "Hello"), other = await p.session("a", "Other"); p.api.set("b", "hang"); const { body } = await p.move(one);
    await until("the request", () => p.api.of("b").length); await until("all to be noted", () => [one, other, body.id].every((id) => readFileSync(join(p.state, "open-1.json"), "utf8").includes(id)));
    const bin = join(p.root, "claude"), normal = readFileSync(WINDOWS ? `${bin}.sh` : bin, "utf8"); await p.stop();
    program(bin, `#!/bin/sh\necho '${JSON.stringify([{ sessionId: body.id, kind: "interactive", cwd: p.work, startedAt: 1, status: "idle" }])}'\n`);
    await p.start(); await new Promise((r) => setTimeout(r, 1_500)); assert.equal(p.notes()[0].state, "starting", "it still waits for the old process"); await p.stop();
    const saved = () => JSON.parse(readFileSync(join(p.state, "open-1.json"), "utf8")).sessions.map((s: any) => s.id); assert.ok([one, other].every((id) => saved().includes(id)), `${saved()}`);
    program(bin, normal); writeFileSync(join(p.state, "moves-1.json"), JSON.stringify({ list: [{ state: "starting" }, null, ...p.notes()] }));
    await p.start(); await p.note(one, "failed"); await until("both to open again", async () => (await p.list()).map((s) => s.id).sort().join() === [one, other].sort().join());
  });

  test("the permission mode, the model and what stops come from the open session, not from the device", async () => {
    const p = await place(), one = await p.session("a", "Hello"); await p.post(one, "mode", { mode: "plan" }); p.api.set("a", "hang");
    for (const text of ["Peel it", "Slice it"]) await p.post(one, "message", { profile: "a", text, photos: [], mode: "plan" });
    await until("the first to be read", () => p.api.of("a").some((s) => s.text.includes("Peel it")));
    const leaves = async () => (await p.ask("GET", `/leaves?id=${one}`)).body; await until("one that is not read", async () => (await leaves()).unread === 1); assert.deepEqual(await leaves(), { work: [], unread: 1, model: "claude-haiku-5-5" }); assert.equal((await p.ask("GET", `/leaves?id=${randomUUID()}`)).body.unread, undefined);
    const { body } = await p.move(one, { mode: "acceptEdits" }); await p.note(one, "done"); const now = await p.watch("b", body.id); assert.equal(now.first.mode, "plan"); now.close();
  });

  test("the new session can read what the first one saved, and cannot change it without your yes", async () => {
    const p = await place(), one = await p.session("a", "Hello"), saved = join(p.project("a"), one, "tool-results"); mkdirSync(saved, { recursive: true }); writeFileSync(join(saved, "big.txt"), "The word is PLUM");
    const { body } = await p.move(one); await p.note(one, "done"); await p.idle(body.id); assert.equal((await p.post(body.id, "mode", { mode: "acceptEdits" })).status, 200);
    const say = (text: string) => p.post(body.id, "message", { profile: "b", text, photos: [], mode: "acceptEdits" }), asks = async () => (await p.list()).some((s) => s.id === body.id && s.status === "needs-you");
    p.api.set("b", `read:${join(saved, "big.txt")}`); await say("Read it"); assert.equal(await until("its words, or a question", async () => ((await asks()) ? "asks" : p.api.of("b").some((s) => s.text.includes("The word is PLUM")) ? "reads" : "")), "reads");
    await p.idle(body.id); p.api.set("b", `write:${join(saved, "new.txt")}`); await say("Write it"); assert.equal(await until("a question, or the file", async () => ((await asks()) ? "asks" : existsSync(join(saved, "new.txt")) ? "writes" : "")), "asks");
  });

  test("a conversation goes only where every profile that it comes from may send, and so does a copy of it", async () => {
    const p = await place({ a: ["b"], b: ["a", "c"], c: [] }), one = await p.session("a", "The word is KIWI."), { body } = await p.move(one); await p.note(one, "done"); await p.idle(body.id);
    const { items } = (await p.watch("b", body.id)).first, copy = (await p.post(body.id, "copy", { profile: "b", upTo: items.findLast((i: any) => i.kind === "text").uuid, mode: "default" })).body; assert.ok(copy.id, copy.error);
    await p.post(copy.id, "message", { profile: "b", text: "In the copy", photos: [], mode: "default" }); await until("its answer", () => p.api.of("b").some((s) => s.text.includes("In the copy"))); await p.idle(copy.id);
    const on = (id: string, more = {}) => p.move(id, { profile: "b", to: "c", ...more });
    for (const id of [body.id, copy.id]) for (const more of [{}, { kind: "brief", brief: "Work" }]) { const r = await on(id, more); assert.equal(r.status, 403, r.body.error); assert.match(r.body.error, /A may not continue in C/); }
    assert.equal(p.api.of("c").length, 0); assert.equal((await p.watch("a", one)).first.move.went.to.id, body.id, "the copy is not where the first one went");
    const own = await p.session("b", "Only from here"); assert.equal((await on(own)).status, 201);
    p.profiles({}, { a: ["b", "c"], b: ["a", "c"] }); assert.equal((await on(body.id)).status, 201); await p.note(body.id, "done");
  });

  test("a full disk: nothing starts without a note, and an answer that came is not forgotten", async () => {
    const p = await place(), one = await p.session("a", "The word is KIWI."), block = join(p.state, "moves-1.json.new"); p.api.set("a", "hang");
    for (const text of ["Peel it", "Slice it"]) await p.post(one, "message", { profile: "a", text, photos: [], mode: "default" });
    await until("the first to be read", () => p.api.of("a").some((s) => s.text.includes("Peel it")));
    mkdirSync(block); const no = await p.move(one); assert.equal(no.status, 507); assert.match(no.body.error, /nothing changed/i);
    const still = await p.watch("a", one); assert.ok(still.first.items.some((i: any) => i.text === "Slice it" && i.queued), "Claude still has your message to read"); still.close();
    rmSync(block, { recursive: true }); p.api.set("b", "hang"); const { status, body } = await p.move(one); assert.equal(status, 201, body.error); await until("the request", () => p.api.of("b").length);
    mkdirSync(block); p.api.set("b", "ok"); p.api.go(); await p.idle(body.id); await until("the first one to close", async () => (await p.list()).every((s) => s.id !== one));
    assert.equal((await p.post(body.id, "message", { profile: "b", text: "And now?", photos: [], mode: "default" })).status, 200, "it is not locked");
    rmSync(block, { recursive: true }); await p.note(one, "done");
  });
});
