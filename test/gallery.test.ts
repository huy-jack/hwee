import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Gallery, type Piece } from "../src/gallery.ts";
import { png, talk } from "../scripts/made-up-talk.ts";
import { spokenIn } from "../src/media.ts";
import { readShot } from "../src/results.ts";

const short = (g: Gallery) => g.groups.map((x) => [x.text, x.pieces.map((p) => `${p.forYou ? "for you" : "check"} ${p.name} ${p.show}`)]);
const only = (g: Gallery): Piece => { const all = g.groups.flatMap((x) => x.pieces); assert.equal(all.length, 1, JSON.stringify(all.map((p) => p.name))); return all[0]; };

test("the files that a text names: images, links and plain paths, not code and not the internet", () => {
  assert.deepEqual(spokenIn("See `out/a.png` and ![The page](</x/my page.png>)\n![](b%20c.jpg) [here](out/v.mp4) /x/s.mp3.\n```\nd.png\n```\nhttps://e.com/e.png ![x](https://e.com/f.png) out/a.png"),
    [{ path: "out/a.png", caption: "", shown: false }, { path: "/x/my page.png", caption: "The page", shown: true }, { path: "b c.jpg", caption: "", shown: true }, { path: "out/v.mp4", caption: "", shown: false }, { path: "/x/s.mp3", caption: "", shown: false }]);
  assert.deepEqual(spokenIn("| a | b |\n|---|---|\n| ảnh/màn_hình.png | `x.webp` |").map((s) => s.path), ["ảnh/màn_hình.png", "x.webp"]);
});

test("groups follow your messages: not a notice, and not what you write while Claude works", async () => {
  const t = talk(); for (const x of ["a.png", "b.png", "c.png", "d.png"]) t.file(x);
  t.you("@\"/x/files/0a1b2c3d/z.txt\"\nFirst task\nmore"); t.says("Look at a.png");
  t.add({ type: "user", origin: { kind: "task-notification" }, message: { content: "<task-notification><status>completed</status></task-notification>" } }); t.says("Also b.png");
  t.add({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "and this", origin: { kind: "human" } } }); t.says("Then c.png");
  t.you("Second task"); t.says("At last d.png");
  assert.deepEqual(short(await t.gallery()), [["Second task", ["for you d.png file"]], ["First task", ["for you a.png file", "for you b.png file", "for you c.png file"]]]);
});

test("for you: what an answer names, and an image that Claude shows. A path between two steps is a check", async () => {
  const t = talk(); for (const x of ["a.png", "b.png", "v.mp4"]) t.file(x);
  t.you("Go"); const one = t.says("a.png is still wrong. v.mp4 too", "tool_use"), two = t.says("![The new page](b.png)", "tool_use"), three = t.says("Done, no pictures.");
  const g = await t.gallery();
  assert.deepEqual(short(g), [["Go", ["for you The new page file", "check a.png file", "check v.mp4 file"]]]);
  assert.deepEqual([g.named[one].map((x) => [x.as, x.set]), g.named[two].map((x) => [x.as, x.set]), g.named[three]], [[["a.png", false], ["v.mp4", false]], [["b.png", true]], undefined]);
  assert.equal(g.named[two][0].id, g.groups[0].pieces[0].id);
  assert.deepEqual([g.groups[0].pieces[0].width, g.groups[0].pieces[0].height], [100, 50]);
});

test("a short name finds its file: the one full path in the conversation, or you choose", async () => {
  const t = talk(), deep = t.file("deep/out/a.png"), x1 = t.file("x1/same.png"), x2 = t.file("x2/same.png"), gone = join(t.cwd, "gone/lost.png");
  t.you("Go"); t.call("Bash", { command: `node shot.ts --out=${deep}; ls` }, `saved ${x1}\n(${x2})\n${gone}`);
  t.says("out/a.png, same.png, lost.png and never.png");
  const p = (await t.gallery()).groups[0].pieces;
  assert.deepEqual(p.map((x) => [x.name, x.show, x.path, x.choices.length]), [["a.png", "file", deep, 0], ["same.png", "none", join(t.cwd, "same.png"), 2], ["lost.png", "none", join(t.cwd, "lost.png"), 0], ["never.png", "none", join(t.cwd, "never.png"), 0]]);
  assert.deepEqual(p[1].choices, [x1, x2]);
});

test("a file that is gone shows the copy of the conversation", async () => {
  const t = talk(), was = join(t.cwd, "shots/page.png");
  t.you("Go"); t.call("Read", { file_path: was }, png(40, 80, "old")); t.says("See shots/page.png or page.png");
  const g = await t.gallery();
  assert.deepEqual(g.groups[0].pieces.map((x) => [x.forYou, x.show, x.path, x.file, x.width, x.height]).at(0), [true, "copy", was, null, 40, 80]);
  assert.equal((await readShot(t.path, g.groups[0].pieces[0].copy))!.data.toString("latin1").slice(24), "old");
  for (const key of ["0-0", "", "1", `${g.groups[0].pieces[0].copy}0`]) assert.equal(await readShot(t.path, key), null);
});

test("a file that changed later: the copy from the same request, and never an older one", async () => {
  const t = talk(), page = join(t.cwd, "page.png");
  t.you("One"); t.call("Read", { file_path: page }, png(1, 1, "one")); t.says("page.png");
  t.you("Two"); t.says("Again page.png");
  t.you("Three"); t.file("page.png", png(3, 3)); t.says("New: page.png");
  const g = await t.gallery();
  assert.deepEqual(g.groups.map((x) => x.pieces.map((p) => [x.text, p.show, p.later, p.width])), [[["Three", "file", false, 3]], [["Two", "file", true, 3]], [["One", "copy", true, 1]]]);
});

test("one file, once in a group: read and named, read again, made and then read", async () => {
  const t = talk(), page = t.file("page.png", png(3, 3));
  t.you("Go"); t.call("Read", { file_path: page }, png(1, 1, "first")); t.call("mcp__plugin_playwright_playwright__browser_take_screenshot", {}, "ok", png(3, 3)); t.call("Read", { file_path: page }, png(3, 3)); t.call("mcp__slack__read", {}, png(9, 9)); t.call("mcp__slack__read", {}, png(9, 9));
  t.says("The page: ./page.png");
  assert.deepEqual((await t.gallery()).groups[0].pieces.map((p) => [p.name, p.forYou, p.older, p.show, p.width]), [["page.png", true, false, "file", 3], ["Slack", false, false, "copy", 9], ["page.png", false, true, "copy", 1]]);
});

test("what is yours, what a subagent saw, and another file behind a link", async () => {
  const t = talk(), mine = t.file("mine.png"), dirty = join(t.cwd, "trick.png"); writeFileSync(join(t.cwd, "secret.txt"), "x"); symlinkSync(join(t.cwd, "secret.txt"), dirty);
  t.you(`Look at mine.png`); t.call("Read", { file_path: mine }, png(100, 50));
  t.add({ type: "assistant", isSidechain: true, message: { stop_reason: "end_turn", content: [{ type: "text", text: "sub.png" }] } });
  assert.deepEqual([only(await t.gallery()).yours, only(await t.gallery()).forYou], [true, false]);
  t.says("trick.png"); assert.equal((await t.gallery()).groups[0].pieces.find((p) => p.name === "trick.png")!.show, "none");
});

test("the list goes on with the conversation, and what comes before your first message has a group too", async () => {
  const t = talk(); t.file("a.png"); t.file("b.png"); t.says("a.png"); assert.deepEqual(short(await t.gallery()), [["", ["for you a.png file"]]]);
  t.says("b.png"); assert.deepEqual(short(await t.gallery()), [["", ["for you a.png file", "for you b.png file"]]]);
});
