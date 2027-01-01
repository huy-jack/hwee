import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "../src/path.ts";
import { afterEach, test } from "node:test";
import { talk } from "../scripts/made-up-talk.ts";
import { DELETED_DIR } from "../src/paths.ts";

/* The moment between two steps on the disk. A test puts itself there: another program writes, the computer stops, or the folder is on another disk. */
const real = { ...fs.promises }, during = (p: object) => { Object.assign(fs.promises, real, p); syncBuiltinESMExports(); };
const { emptyTrash, restore, sweepTrash, trash, trashed } = await import("../src/trash.ts");
const DAY = 86_400_000, of = (path: string) => { const s = fs.statSync(path); return { path, size: s.size, changed: s.mtimeMs }; };
/** Every file under these two folders that has this text. */
const where = (t: { cwd: string }, text: string) => [t.cwd, DELETED_DIR].flatMap((root) => (fs.existsSync(root) ? fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== "about.json").map((e) => join(e.parentPath, e.name)).filter((p) => fs.readFileSync(p, "utf8").includes(text)).map((p) => p.replace(t.cwd, "place").replace(DELETED_DIR, "deleted")) : []));
const no = (code: string) => async () => { throw Object.assign(new Error(code), { code }); };
/** As on another disk: nothing moves or links from one to the other. */
const far = (a: string, b: string) => a.startsWith(DELETED_DIR) !== b.startsWith(DELETED_DIR), otherDisk = {
  rename: async (a: string, b: string) => (far(a, b) ? no("EXDEV")() : real.rename(a, b)), link: async (a: string, b: string) => (far(a, b) ? no("EXDEV")() : real.link(a, b)) };
afterEach(async () => { during({}); await emptyTrash(); });

for (const [disk, has] of [["the same disk", {}], ["another disk", otherDisk]] as const) {
  test(`${disk}: there and back, with the time, and nothing is left over`, async () => {
    during(has); const t = talk(), a = t.file("a.png", "WHOLE"), was = of(a), { batch, done } = await trash([was], ""); assert.deepEqual([done.length, where(t, "WHOLE").length, fs.existsSync(a)], [1, 1, false]);
    assert.deepEqual((await restore(batch!)).done, [a]); assert.deepEqual([where(t, "WHOLE"), fs.readdirSync(t.cwd), Math.abs(of(a).changed - was.changed) < 2, fs.existsSync(join(DELETED_DIR, batch!))], [["place/a.png"], ["a.png"], true, false]);
  });
  test(`${disk}: Empty and Put back in the same moment never lose what is back`, async () => {
    during(has); const t = talk(), files = Array.from({ length: 60 }, (_, i) => t.file(`${i}.png`, `N${i};`)), { batch } = await trash(files.map(of), "");
    const [back] = await Promise.all([restore(batch!), emptyTrash(), sweepTrash(Date.now() + 8 * DAY)]); assert.deepEqual([back.done.length, files.filter((f) => !fs.existsSync(f))], [60, []]);
  });
  test(`${disk}: Put back never replaces what is there now`, async () => {
    during(has); const t = talk(), a = t.file("a.png", "OLD"), { batch } = await trash([of(a)], ""); fs.writeFileSync(a, "NEW");
    assert.equal((await restore(batch!)).kept[0].why, "There is a new file at its place."); assert.deepEqual([where(t, "NEW"), where(t, "OLD").length, fs.readdirSync(t.cwd)], [["place/a.png"], 1, ["a.png"]]);
  });
}

test("a file that changed and cannot go back stays in Recently deleted, and it says so", async () => {
  const t = talk(), a = t.file("a.png", "SECOND"), seen = { ...of(a), size: 1 };
  during({ rename: async (x: string, y: string) => { await real.rename(x, y); if (x === a) fs.writeFileSync(a, "THIRD"); } });
  const r = await trash([seen], "A"); during({}); assert.match(r.kept[0].why, /Recently deleted/); assert.deepEqual([where(t, "THIRD"), where(t, "SECOND").length, (await trashed())[0]?.files.map((f) => f.path)], [["place/a.png"], 1, [a]]);
});

test("a file that changed goes back, and no batch is left", async () => {
  const t = talk(), a = t.file("a.png", "SECOND"), r = await trash([{ ...of(a), size: 1 }], ""); assert.deepEqual([r.batch, r.kept[0].why, where(t, "SECOND"), await trashed()], [null, "It changed a moment ago.", ["place/a.png"], []]);
});

test("another disk: a video that grows while it is copied stays, whole", async () => {
  const t = talk(), a = t.file("a.mp4", "START"), out = fs.openSync(a, "a"); // another program still writes in it
  during({ ...otherDisk, copyFile: async (x: string, y: string, m: number) => { await real.copyFile(x, y, m); if (!x.startsWith(DELETED_DIR)) fs.writeSync(out, "+REST"); } });
  const r = await trash([of(a)], ""); fs.closeSync(out); assert.deepEqual([r.done.length, fs.readFileSync(a, "utf8"), fs.readdirSync(t.cwd)], [0, "START+REST", ["a.mp4"]]);
});

test("another disk: a stop in the middle of either way leaves a whole file that can come back", async () => {
  const t = talk(), a = t.file("a.png", "WHOLE-A"), stop = async (x: string, y: string) => { fs.writeFileSync(y, "WHO"); throw new Error("stop"); };
  // It stopped after the file got its other name, before the copy was whole. Nothing runs after a stop, so also no way back.
  during({ ...otherDisk, copyFile: stop, link: no("EIO") }); await trash([of(a)], ""); during({});
  assert.equal(where(t, "WHOLE-A").length, 1); const [b] = await trashed(); assert.deepEqual(b.files.map((f) => f.path), [a]); assert.deepEqual((await restore(b.id)).done, [a]); assert.deepEqual([where(t, "WHOLE-A"), fs.readdirSync(t.cwd)], [["place/a.png"], ["a.png"]]);
  const { batch } = await trash([of(a)], ""); during({ ...otherDisk, copyFile: stop, rm: no("EIO"), unlink: no("EIO") }); await restore(batch!); during({});
  assert.ok(!fs.existsSync(a), "never half a file at its place"); assert.deepEqual((await restore(batch!)).done, [a]); assert.equal(fs.readFileSync(a, "utf8"), "WHOLE-A");
});

test("one list that is broken hides only itself, and Empty leaves alone what it never showed", async () => {
  const t = talk(), a = t.file("a.png"), { batch } = await trash([of(a)], ""), dir = (n: number) => join(DELETED_DIR, `${n}`.repeat(8) + "-1111-4111-8111-111111111111");
  for (const [n, text] of [[1, ""], [2, '{"at":1,"fi'], [3, '{"at":1,"files":[null,{"path":5}]}'], [4, "null"]] as const) { fs.mkdirSync(dir(n), { recursive: true }); fs.writeFileSync(join(dir(n), "about.json"), text); fs.writeFileSync(join(dir(n), "0"), "KEEP"); }
  assert.deepEqual((await trashed()).map((b) => b.id), [batch]); await sweepTrash(Date.now() + 8 * DAY); assert.equal((await trashed()).length, 0); await emptyTrash(); assert.equal(where(t, "KEEP").length, 4); fs.rmSync(DELETED_DIR, { recursive: true });
});

test("a disk that does not answer for a moment is not an empty folder", async () => {
  const t = talk(), a = t.file("a.png", "WHOLE"); let on = false;
  during({ rename: async (x: string, y: string) => { await real.rename(x, y); if (x === a) on = true; }, lstat: async (p: string) => { if (on && p.startsWith(DELETED_DIR) && where(t, "WHOLE")[0]?.startsWith("deleted") && looked++) throw Object.assign(new Error("EIO"), { code: "EIO" }); return real.lstat(p); } }); let looked = 0;
  await trash([of(a)], ""); during({}); assert.equal(where(t, "WHOLE").length, 1); await restore((await trashed())[0].id); assert.deepEqual(where(t, "WHOLE"), ["place/a.png"]);
});

test("a disk without links: a stop at the last step leaves nothing in the way, and nothing stays beside the place", async () => {
  const t = talk(), a = t.file("a.png", "WHOLE"), { batch } = await trash([of(a)], ""), none = { ...otherDisk, link: no("EPERM") };
  // An error: the empty file that held the place goes again.
  during({ ...none, rename: no("EIO") }); assert.equal((await restore(batch!)).done.length, 0); during({}); assert.deepEqual(fs.readdirSync(t.cwd), []);
  // A stop: nothing could clean up.
  during({ ...none, rename: no("EIO"), rm: no("EIO"), unlink: no("EIO") }); await restore(batch!); during({}); assert.equal(fs.readdirSync(t.cwd).length, 2);
  during(none); assert.deepEqual((await restore(batch!)).done, [a]); during({}); assert.deepEqual([fs.readFileSync(a, "utf8"), fs.readdirSync(t.cwd)], ["WHOLE", ["a.png"]]);
  const again = (await trash([of(a)], "")).batch!; during({ ...none, copyFile: async (_: string, y: string) => { fs.writeFileSync(y, "WHO"); throw new Error("stop"); }, rm: no("EIO") }); await restore(again); during({}); assert.equal(fs.readdirSync(t.cwd).length, 1); await emptyTrash(); assert.deepEqual(fs.readdirSync(t.cwd), []);
});
