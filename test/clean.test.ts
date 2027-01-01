import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, WINDOWS } from "../src/path.ts";
import { beforeEach, test } from "node:test";
import { png, T, talk } from "../scripts/made-up-talk.ts";
import { clean, inGit, locksIn, mentionsOf } from "../src/clean.ts";
import { DELETED_DIR } from "../src/paths.ts";
import { bookOf } from "../src/results.ts";
import { emptyTrash, restore, sweepTrash, trash, trashed } from "../src/trash.ts";

const DAY = 86_400_000, git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", ...args], { cwd, stdio: "pipe" });
const fileOf = (path: string) => { const s = statSync(path); return { path, size: s.size, changed: s.mtimeMs }; };
type Talk = ReturnType<typeof talk>;
/** Each lock by the name of its file. Without a lock: "". */
async function locks(t: Talk, others: Talk[] = []): Promise<Record<string, string>> {
  const all = await locksIn(t.path, await Promise.all(others.map(async (o) => await mentionsOf((await bookOf(o.path)).seen))));
  return Object.fromEntries((await t.gallery()).groups.flatMap((g) => g.pieces.map((p) => [p.name, all[p.id] ?? ""])));
}
const press = async (t: Talk, names: string[], others: Talk[] = []) => clean(t.path, (await t.gallery()).groups.flatMap((g) => g.pieces).filter((p) => names.includes(p.name)).map((p) => ({ id: p.id, size: p.file?.size ?? 0, changed: p.file?.changed ?? 0 })), "A session", await Promise.all(others.map(async (o) => await mentionsOf((await bookOf(o.path)).seen))));
beforeEach(emptyTrash);

test("the test folder is not the real one", () => assert.match(DELETED_DIR, /dashboard-test-/));

test("what has to stay: a file you gave, an older one, one in Git, a link, a copy alone, one of another open session", async () => {
  const t = talk(), other = talk(), given = join(t.cwd, "given.png"); t.you(`Look at ${given}`);
  const old = t.file("old.png", png(1, 1), T - DAY); t.file("given.png");
  t.file("free.png"); t.file("theirs.png"); t.file("saved.png"); t.file("new.png"); symlinkSync(t.file("real.png"), join(t.cwd, "link.png"));
  git(t.cwd, "init", "-q"); git(t.cwd, "add", "saved.png"); git(t.cwd, "commit", "-qm", "x");
  other.says(`I use ${join(t.cwd, "theirs.png")}`);
  t.call("mcp__playwright__browser_take_screenshot", {}, png(9, 9)); t.says(`old.png given.png free.png theirs.png saved.png new.png link.png`);
  assert.ok(existsSync(old));
  assert.deepEqual(await locks(t, [other]), { "old.png": "It is older than this session.", "given.png": "You gave or named this file.", "free.png": "", "theirs.png": "Another open session uses it.", "saved.png": "It is in Git.", "new.png": "", "link.png": "It is a link to another file.", Browser: "It is only a copy in the conversation, so it takes no space of its own." });
  const { batch, files, kept } = await press(t, ["old.png", "given.png", "free.png", "theirs.png", "saved.png", "link.png", "Browser"], [other]);
  assert.deepEqual([files, kept.length, existsSync(join(t.cwd, "free.png")), readdirSync(t.cwd).filter((n) => n.endsWith(".png")).length], [1, 6, false, 7]); assert.ok(batch);
});

test("a file that is older than the session by its own age stays, also when it was written since", async () => {
  const t = talk(Date.now() + DAY); t.file("a.png", png(1, 1)); t.you("Go"); t.says("a.png"); // made now, and the conversation starts tomorrow
  assert.deepEqual(await locks(t), { "a.png": "It is older than this session." });
});

test("Git: a file in a folder below, in a worktree, with a strange name, and a folder that Git cannot read", async () => {
  // Windows has no "*" and no line end in a name.
  const t = talk(), odd = WINDOWS ? "[x].png" : "[x]*.png", names = ["deep/in/a b.png", odd, WINDOWS ? "ảnh.png" : "ảnh\n.png"]; for (const n of names) t.file(n); const free = t.file("x.png");
  git(t.cwd, "init", "-q"); git(t.cwd, "add", ...names.map((n) => `:(literal)${n}`)); git(t.cwd, "commit", "-qm", "x"); git(t.cwd, "worktree", "add", "-q", join(t.cwd, "tree"));
  const all = [...names, `tree/${odd}`].map((n) => join(t.cwd, n)), { saved, unsure } = await inGit([...all, free]);
  assert.deepEqual([all.filter((p) => !saved.has(p)), saved.has(free), unsure.size], [[], false, 0]);
  const broken = talk(), file = broken.file("a.png"); writeFileSync(join(broken.cwd, ".git"), "gitdir: /not/there\n");
  const said = await inGit([file]); assert.ok(said.unsure.has(file), "when Git fails for another reason, the file stays");
});

test("a file that changed since the list was made stays, and so does one that the list does not have", async () => {
  const t = talk(); t.you("Go"); const a = t.file("a.png"); t.says("a.png");
  const p = (await t.gallery()).groups[0].pieces[0], was = { id: p.id, size: p.file!.size, changed: p.file!.changed }; writeFileSync(a, png(1, 1, "more"));
  assert.deepEqual((await clean(t.path, [was, { id: "nothing", size: 1, changed: 1 }], "", [])).kept, [{ name: "A file", why: "It is no longer in this list." }, { name: "a.png", why: "It changed since you saw it." }]);
  // The same between the look and the move: it goes back.
  const { done, kept, batch } = await trash([{ path: a, size: 1, changed: 1 }], ""); assert.deepEqual([done, kept[0].why, batch, existsSync(a), readdirSync(DELETED_DIR).length], [[], "It changed a moment ago.", null, true, 0]);
});

test("one file in two requests goes once, and Undo brings it back with its time", async () => {
  const t = talk(); t.you("One"); const a = t.file("a.png"), changed = statSync(a).mtimeMs; t.says("a.png"); t.you("Two"); t.says("a.png");
  const { batch, files, bytes } = await press(t, ["a.png"]); assert.deepEqual([files, bytes, existsSync(a)], [1, 24, false]);
  const g = await t.gallery(); assert.deepEqual(g.groups.map((x) => x.pieces.map((p) => [p.show, p.deleted?.batch === batch])), [[["none", true]], [["none", true]]], "the list knows that you deleted it");
  assert.deepEqual((await trashed()).map((b) => [b.title, b.files.map((f) => f.path)]), [["A session", [a]]]);
  assert.deepEqual(await restore(batch!), { done: [a], kept: [] }); assert.deepEqual([statSync(a).mtimeMs, (await trashed()).length, (await t.gallery()).groups[0].pieces[0].show], [changed, 0, "file"]);
});

test("a short name still finds a file that you deleted", async () => {
  const t = talk(); t.you("Go"); const full = t.file("deep/out/a.png"); t.call("Bash", { command: `make ${full}` }, "ok"); t.says("See a.png");
  const { batch } = await press(t, ["a.png"]), p = (await t.gallery()).groups[0].pieces[0]; assert.deepEqual([p.path, p.deleted?.batch], [full, batch]);
});

test("Undo never replaces a new file, makes a folder again that is gone, and can bring back one of many", async () => {
  const t = talk(), a = t.file("a.png"), b = t.file("deep/b.png"), c = t.file("c.png"), { batch } = await trash([a, b, c].map(fileOf), "");
  writeFileSync(a, "new"); rmSync(join(t.cwd, "deep"), { recursive: true });
  assert.deepEqual(await restore(batch!, [c]), { done: [c], kept: [] });
  assert.deepEqual(await restore(batch!), { done: [b], kept: [{ path: a, why: "There is a new file at its place." }] });
  assert.deepEqual([readFileSync(a, "utf8"), existsSync(b), (await trashed())[0].files.map((f) => f.path)], ["new", true, [a]], "what could not go back is still there");
  await assert.rejects(restore("../../etc")); await assert.rejects(restore("00000000-0000-4000-8000-000000000000"));
});

test("7 days count from the delete, not from the age of the file", async () => {
  const t = talk(), a = t.file("a.png", png(1, 1), Date.now() - 60 * DAY), b = t.file("b.png"), now = Date.now();
  await trash([fileOf(a)], "today", now); await trash([fileOf(b)], "last week", now - 8 * DAY); await sweepTrash(now);
  assert.deepEqual((await trashed()).map((x) => x.title), ["today"]); await sweepTrash(now + 6.9 * DAY); assert.equal((await trashed()).length, 1); await sweepTrash(now + 7.1 * DAY); assert.equal((await trashed()).length, 0);
});

test("a stop in the middle loses nothing, and a folder without a list is left alone", async () => {
  const t = talk(), a = t.file("a.png"), b = t.file("b.png"), id = "11111111-1111-4111-8111-111111111111", dir = join(DELETED_DIR, id); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "about.json"), JSON.stringify({ at: Date.now(), title: "", files: [fileOf(a), fileOf(b)] })); linkSync(a, join(dir, "0")); rmSync(a); // it stopped before b
  assert.deepEqual((await trashed())[0].files.map((f) => f.path), [a]); assert.deepEqual((await restore(id)).done, [a]); assert.ok(existsSync(a) && existsSync(b));
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "0"), "x"); utimesSync(join(dir, "0"), 1, 1); await sweepTrash(Date.now() + 99 * DAY); assert.ok(existsSync(join(dir, "0")));
});

/** You say it, then Claude reads it. The lock on it. */
const given = async (name: string, text: (full: string) => string, how: (t: Talk, full: string) => void = () => {}) => { const t = talk(); t.you("Hi"); const f = t.file(name); how(t, f); t.you(text(f)); t.call("Read", { file_path: f }, png(100, 50)); return Object.values(await locks(t)); };
test("a file that you name stays, however you write it", async () => {
  const mac = "Screenshot 2026-12-28 at 10.12.33.png", yours = ["You gave or named this file."];
  for (const [name, text] of [["a.png", (f) => `Look at ${f}`], [mac, (f) => `Look at ${f}`], [mac, (f) => `Look at '${f}'`], [mac, (f) => `Look at ${f.replaceAll(" ", "\\ ")}`], ["image(1).png", (f) => f], ["at.png", (f) => `Look at @${f}`], ["art/at.png", () => "Look at @art/at.png"],
    ["public/hero.png", () => "Look at hero.png"], ["code.png", (f) => `Look\n\`\`\`\n${f}\n\`\`\``]] as [string, (f: string) => string][]) assert.deepEqual(await given(name, text), yours, text(name));
  assert.deepEqual(await given("data.png", () => "Look at a.png"), [""], "the end of another name is not that name"); assert.deepEqual(await given("a.png", () => "Go"), [""]);
  const t = talk(); t.you("Hi"); const f = t.file("real/x.png"); symlinkSync(join(t.cwd, "real"), join(t.cwd, "way")); t.you(`Look at ${join(t.cwd, "way/x.png")}`); t.call("Read", { file_path: f }, png(1, 1)); assert.deepEqual(await locks(t), { "x.png": yours[0] }, "through a linked folder");
  const q = talk(); q.you("Hi"); const g = q.file("q.png"); q.add({ type: "user", toolUseResult: { questions: [], answers: { "Which file?": g } }, message: { content: [{ type: "tool_result", tool_use_id: "x", content: `Your questions have been answered: "Which file?"="${g}".` }] } }); q.call("Read", { file_path: g }, png(1, 1)); assert.deepEqual(await locks(q), { "q.png": yours[0] }, "in an answer to a question of Claude");
});

test("a file of another open session stays, however that session writes it", async () => {
  const used = async (name: string, how: (o: Talk, full: string, t: Talk) => void) => { const t = talk(), o = talk(); t.you("Hi"); o.you("Go"); const f = t.file(name); t.call("Read", { file_path: f }, png(1, 1)); how(o, f, t); return Object.values(await locks(t, [o])); }, other = ["Another open session uses it."];
  assert.deepEqual(await used("real/x.png", (o, _, t) => { symlinkSync(join(t.cwd, "real"), join(t.cwd, "way")); o.says(`I use ${join(t.cwd, "way/x.png")}`); }), other, "through a linked folder");
  assert.deepEqual(await used("my shots/a.png", (o, f) => o.call("Bash", { command: `ffmpeg -i "${f}" out.webm` }, "ok")), other, "with a space, in a command");
  assert.deepEqual(await used("my shots/a.png", (o, f) => o.call("Bash", { command: `open ${f.replaceAll(" ", "\\ ")}` }, "ok")), other);
  assert.deepEqual(await used("after.png", (o, f) => { o.call("Bash", { command: Array.from({ length: 60 }, (_, i) => `/x/${i}/after.png`).join(" ") }, "ok"); o.call("Read", { file_path: f }, "ok"); }), other, "the 61st path with this name");
  assert.deepEqual(await used("sub/rel.png", (o, _, t) => o.add({ type: "assistant", uuid: "z", cwd: t.cwd, message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "q", name: "Bash", input: { command: "ffmpeg -i sub/rel.png o.webm" } }] } })), other, "from its own folder");
  assert.deepEqual(await used(".playwright-mcp/home.png", (o, _, t) => o.add({ type: "user", cwd: t.cwd, message: { content: [{ type: "tool_result", tool_use_id: "s", content: [{ type: "text", text: "- [Screenshot of page](.playwright-mcp/home.png)" }] }] } })), other, "only an output names it");
  assert.deepEqual(await used("free.png", (o) => o.says("Something else")), [""]);
});

test("a request that does not say what it saw deletes nothing", async () => {
  const t = talk(); t.you("Go"); const a = t.file("a.png"); t.says("a.png"); const p = (await t.gallery()).groups[0].pieces[0];
  for (const w of [{ size: p.file!.size, changed: NaN }, { size: NaN, changed: p.file!.changed }]) assert.equal((await clean(t.path, [{ id: p.id, ...w }], "", [])).files, 0); assert.ok(existsSync(a));
});

test("a picture that can hold keys stays, and its lock says nothing of it", async () => {
  const t = talk(); t.you("Go"); const key = t.file(".ssh/pic.png"), size = statSync(key).size, changed = statSync(key).mtimeMs; t.says(".ssh/pic.png");
  const p = (await t.gallery()).groups[0].pieces[0], r = await clean(t.path, [{ id: p.id, size, changed }], "", []);
  assert.deepEqual([r.batch, r.files, r.bytes, r.kept, existsSync(key)], [null, 0, 0, [{ name: "pic.png", why: "This file can hold keys, so Hwee does not show it." }], true]);
  assert.deepEqual(Object.values(await locksIn(t.path, [])), ["This file can hold keys, so Hwee does not show it."]);
});
