import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, join, WINDOWS } from "../src/path.ts";
import { after, before, test } from "node:test";
import { mkdtempSync, program } from "../scripts/temp.ts";
import { dir, png, talk } from "../scripts/made-up-talk.ts";

const STATE = process.env.DASHBOARD_STATE_DIR!, bin = join(dir, "claude"), homes = { acme: join(dir, "acme"), private: join(dir, "private") };
program(bin, "#!/bin/sh\necho '[]'\n"); process.env.DASHBOARD_CLAUDE_BIN = bin;
writeFileSync(join(STATE, "profiles.json"), JSON.stringify({ profiles: Object.entries(homes).map(([id, home]) => ({ id, name: id, dir: home, colour: "pink" })) }));
for (const home of Object.values(homes)) mkdirSync(join(home, "projects", "p"), { recursive: true });
const { allMedia, cleanAll, isTemporary } = await import("../src/allmedia.ts"), { SOCKET } = await import("../src/socket.ts"), { restore, trash } = await import("../src/trash.ts");

/** The session service: only what is open. */
let open: { id: string; profile: string }[] = [], broken = false, asked = () => {};
const host = createServer((_, res) => { asked(); res.writeHead(broken ? 500 : 200, { "content-type": "application/json" }).end(JSON.stringify(broken ? { error: "It is broken." } : { sessions: open, limits: [], moves: [] })); });
before(() => new Promise<void>((done) => host.listen(SOCKET, done))); after(() => host.close());

let n = 0;
const saved = (profile: keyof typeof homes) => { const t = talk(), id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`; linkSync(t.path, join(homes[profile], "projects", "p", `${id}.jsonl`)); return { ...t, id, profile }; };
const look = async () => { let r = allMedia(true); while (r.looks) { await new Promise((done) => setTimeout(done, 5)); r = allMedia(); } return r; };
const files = (r: Awaited<ReturnType<typeof look>>, id: string) => { const t = r.talks.find((x) => x.id === id); return t && [...t.checks.map((c) => c.files), t.forYou.files]; };

const a = saved("acme"), b = saved("private");
a.you("Go"); const mine = a.file("mine.png"), check = a.file("check.png"), film = a.file("film.mp4", "x"), fresh = a.file("fresh.png", png(1, 1), Date.now() - 1000), both = a.file("both.png");
a.says("I look at check.png film.mp4 fresh.png both.png", "tool_use"); a.says("mine.png");
b.you("Go"); b.says(`I look at ${mine}`, "tool_use"); b.says(both);

test("only pictures that no answer shows, in any session, count as checks", async () => {
  const r = await look(); assert.equal(r.problem, "");
  assert.deepEqual(files(r, a.id), [2, 1, 1, 1], "check.png and fresh.png of today. Not the video, and not both.png: the other session shows it");
  assert.deepEqual(files(r, b.id), [0, 0, 0, 1], "mine.png is for you in the first session");
  assert.deepEqual([r.total.files, r.checks.map((c) => c.files)], [5, [2, 1, 1]], "each file counts once");
});

test("only a conversation that changed is read again", async () => {
  const at = join(STATE, "media.json"), was = JSON.parse(readFileSync(at, "utf8")), of = (id: string) => Object.keys(was.talks).find((k) => k.includes(id))!;
  // What it remembers is made wrong, so you can see which one it reads.
  const { allMedia: again } = await import(`../src/allmedia.ts?${"new"}`) as typeof import("../src/allmedia.ts");
  was.talks[of(a.id)].files = []; was.talks[of(b.id)].files = []; writeFileSync(at, JSON.stringify(was)); b.says("More");
  let r = again(true); while (r.looks) { await new Promise((done) => setTimeout(done, 5)); r = again(); }
  assert.deepEqual([files(r, a.id), files(r, b.id)?.[3]], [undefined, 1]);
});

test("a delete needs the list that you saw, takes only the age that you chose, and can come back", async () => {
  const old = (await look()).stamp, { stamp } = await look(), all = [{ profile: "acme", id: a.id }, { profile: "private", id: b.id }];
  await assert.rejects(cleanAll(old, all, 0), /old/); assert.ok(existsSync(check));
  broken = true; await assert.rejects(cleanAll(stamp, all, 0), "when nobody can say what is open, nothing goes"); assert.ok(existsSync(check)); broken = false;
  const r = await cleanAll(stamp, all, 30); assert.deepEqual([r.files, r.kept, r.batches.length], [1, [], 1]);
  assert.deepEqual([mine, check, film, fresh, both].map(existsSync), [true, false, true, true, true]);
  await restore(r.batches[0]); assert.ok(existsSync(check));
});

test("a file of another open session stays, also when it opened after the look", async () => {
  const c = saved("private"); c.you(`Use ${check}`);
  const before = await look(); assert.equal(files(before, a.id)?.[2], 1);
  open = [{ id: c.id, profile: "private" }];
  const r = await cleanAll(before.stamp, [{ profile: "acme", id: a.id }], 30); assert.equal(r.files, 0); assert.match(r.kept[0].why, /open session/); assert.ok(existsSync(check));
  assert.equal(files(await look(), a.id)?.[2], 0); open = [];
});

test("only a picture in a temporary folder goes. Everywhere else it stays, also in a folder that nobody knows", () => {
  const h = homedir(), claude = [`${h}/.claude`];
  for (const p of ["/tmp/a.png", "/tmp/claude-1000/x/scratchpad/a.png", `${h}/.cache/shots/a.png`, `${h}/dev/shop/.playwright-mcp/a.png`, `${h}/.claude/jobs/1/tmp/ph/a.png`]) assert.ok(isTemporary(p, claude), p);
  if (WINDOWS) assert.ok(!isTemporary(`${h}/AppData/Local/Some Program/a.png`, claude), "the data of a program");
  for (const p of [`${h}/dev/shop/.private/evidence/a.png`, `${h}/dev/shop/out/a.png`, `${h}/dev/shop/tmp/a.png`, `${h}/.claude/shots/a.png`, `${h}/.claude/skills/x/tmp/a.png`, `${h}/dev/shop/.playwright-baselines/a.png`, "/tmp/../srv/a.png", "/tmpfiles/a.png", `${h}/Pictures/.playwright.png`, `${h}/.claude-other/tmp/a.png`]) assert.ok(!isTemporary(p, claude), p);
});

test("the list and the delete both keep to that", async () => {
  const project = mkdtempSync(WINDOWS ? join(homedir(), "hwee-project-") : "/var/tmp/hwee-project-"); after(() => rmSync(project, { recursive: true, force: true }));
  const d = saved("acme"); d.you("Go"); const temporary = d.file("shot.png"), proof = join(project, "proof.png"); writeFileSync(proof, png(5, 5));
  d.says(`I look at ${temporary} and ${proof}`, "tool_use"); d.says("Done.");
  const r = await look(); assert.deepEqual(files(r, d.id), [1, 1, 1, 0]); assert.ok(existsSync(proof));
  assert.equal((await cleanAll(r.stamp, [{ profile: "acme", id: d.id }], 0)).files, 1); assert.deepEqual([existsSync(temporary), existsSync(proof)], [false, true]);
});

test("what an answer shows stays: after the look, through a link, by a name that two files have, and when it was in Recently deleted for a while", async () => {
  const press = async (a: { id: string }) => { const r = await look(); return () => cleanAll(r.stamp, [{ profile: "acme", id: a.id }], 0); };
  const check = (t: ReturnType<typeof talk>, name: string, d = png(100, 50)) => { const f = t.file(name, d); t.call("Read", { file_path: f }, d); return f; };
  { const x = saved("acme"); x.you("Go"); const f = check(x, "one.png"), go = await press(x); x.you("Next"); x.says(`![x](${f})`); open = [{ id: x.id, profile: "acme" }]; assert.equal((await go()).files, 0, "its own session shows it in a later answer"); open = []; assert.ok(existsSync(f)); }
  { const x = saved("acme"), y = saved("private"); x.you("Go"); y.you("Go"); const f = check(x, "two.png"), go = await press(x); y.says(`![x](${f})`); assert.equal((await go()).files, 0, "another session showed it, and is closed again"); assert.ok(existsSync(f)); }
  { const x = saved("acme"), y = saved("private"); x.you("Go"); const f = check(x, "real/three.png"); symlinkSync(join(x.cwd, "real"), join(x.cwd, "way")); y.you("Go"); y.says(`![x](${join(x.cwd, "way/three.png")})`); assert.equal((await (await press(x))()).files, 0, "through a linked folder"); assert.ok(existsSync(f)); }
  { const x = saved("acme"); x.you("Go"); const f = check(x, "x1/same.png"), g = check(x, "x2/same.png", png(7, 7)); x.says("The result is same.png"); assert.equal((await (await press(x))()).files, 0, "you choose which one it means"); assert.ok(existsSync(f) && existsSync(g)); }
  { const x = saved("acme"), y = saved("private"); x.you("Go"); y.you("Go"); const f = check(x, "five.png"), s = statSync(f); y.says(`![x](${f})`); const { batch } = await trash([{ path: f, size: s.size, changed: s.mtimeMs }], ""); await look(); await restore(batch!); x.says("More"); assert.equal((await (await press(x))()).files, 0, "it was away during a look"); assert.ok(existsSync(f)); }
  { const x = saved("acme"); x.you("Go"); const f = check(x, "six.png"); assert.equal((await (await press(x))()).files, 1, "one that nobody shows goes"); assert.ok(!existsSync(f)); }
});

test("a project in a temporary folder is a project. Only what the browser tools put there goes", async () => {
  const x = saved("acme"); x.you("Go"); execFileSync("git", ["init", "-q"], { cwd: x.cwd }); const d = png(100, 50), work = x.file("public/hero.png", d), shot = x.file(".playwright-mcp/page.png", png(3, 3)); for (const f of [work, shot]) x.call("Read", { file_path: f }, readFileSync(f)); x.says("Done.");
  const r = await look(); assert.equal(files(r, x.id)?.[0], 1); assert.equal((await cleanAll(r.stamp, [{ profile: "acme", id: x.id }], 0)).files, 1); assert.deepEqual([existsSync(work), existsSync(shot)], [true, false]);
});

test("its own session shows the picture in a new answer while the clean-up already runs", async () => {
  const x = saved("acme"); x.you("Go"); const f = x.file("late.png"); x.call("Read", { file_path: f }, png(100, 50)); const r = await look(); open = [{ id: x.id, profile: "acme" }];
  asked = () => { asked = () => {}; x.you("Next"); x.says(`![x](${f})`); }; // who is open is asked after the answers are read
  assert.equal((await cleanAll(r.stamp, [{ profile: "acme", id: x.id }], 0)).files, 0); open = []; assert.ok(existsSync(f));
});

test("a remembered picture that became a link to a file with keys does not count, and one that became a harmless link does", async () => {
  const x = saved("acme"); x.you("Go"); const shut = x.file("shut.png"), fine = x.file("fine.png"), check = x.file("check.png"), key = x.file(".ssh/my.txt", "made up ".repeat(500)), other = x.file("other.png", png(9, 9, "more")); x.says("I look at check.png", "tool_use"); x.says("Look at shut.png and fine.png");
  const before = await look(); assert.deepEqual(files(before, x.id), [1, 1, 1, 2]);
  for (const [path, to] of [[shut, key], [check, key], [fine, other]]) { rmSync(path); symlinkSync(to, path); } // its conversation has no new line, so it is not read again
  const r = await look(), t = r.talks.find((y) => y.id === x.id)!; assert.deepEqual([files(r, x.id), t.forYou.bytes], [[0, 0, 0, 1], 28]);
  assert.deepEqual([r.total.files - before.total.files, r.total.bytes - before.total.bytes], [-2, 28 - 3 * 24]);
});

test("a picture that can hold keys does not count, also when an older Hwee remembers it", async () => {
  const before = (await look()).total, x = saved("acme"); x.you("Go"); const key = x.file(".ssh/pic.png"), fine = x.file("fine.png"); x.says("Look at .ssh/pic.png and fine.png");
  const r = await look(); assert.deepEqual([r.total.files - before.files, r.total.bytes - before.bytes, files(r, x.id)?.[3]], [1, 24, 1]);
  const at = join(STATE, "media.json"), was = JSON.parse(readFileSync(at, "utf8")), mine = was.talks[Object.keys(was.talks).find((k) => k.includes(x.id))!];
  mine.files.push({ ...mine.files.find((f: { path: string }) => f.path === fine), path: key }); was.version = 2; writeFileSync(at, JSON.stringify(was));
  const { allMedia: again } = await import(`../src/allmedia.ts?${"older"}`) as typeof import("../src/allmedia.ts"); let now = again(true); while (now.looks) { await new Promise((done) => setTimeout(done, 5)); now = again(); }
  assert.deepEqual(now.total, r.total);
});
