import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "../src/path.ts";
import { mock, test, type TestContext } from "node:test";
import { DISK, mkdtempSync } from "../scripts/temp.ts";
import { setViewed } from "../src/marks.ts";
import { HOME } from "../src/profile.ts";
import { readChanges, type Change, type CommitCall } from "../src/work.ts";

/* The list of the Changes view and links on the disk. A link can lead to any file of the computer, also to one with keys. All keys here are made up. */

const sha = (text: string | Buffer) => createHash("sha1").update(text).digest("hex"), KEY = "A=made up\nB=made up\nC=made up\n";
/** A Git folder with one commit, and beside it a folder with a made-up key file. */
function place(t: TestContext) {
  const dir = mkdtempSync(join(HOME, ".cache", "dash-test-")), top = join(dir, "repo"), away = join(dir, "away"), g = (...args: string[]) => execFileSync("git", ["-C", top, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
  t.after(() => rmSync(dir, { recursive: true, force: true })); mkdirSync(top); mkdirSync(away); writeFileSync(join(away, ".env"), KEY);
  const put = (name: string, data: string | Buffer) => { mkdirSync(join(top, name, ".."), { recursive: true }); writeFileSync(join(top, name), data); return join(top, name); }, link = (to: string, name: string) => { rmSync(join(top, name), { force: true, recursive: true }); symlinkSync(to, join(top, name)); return to; };
  put("keep.ts", "one\n"); put("plain.ts", "plain\n"); put("conf/app.txt", "mine\n"); put("conf/app.pem", "mine\n"); symlinkSync("keep.ts", join(top, "was.txt")); g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-qm", "the first one");
  return { dir, top, away, key: join(away, ".env"), g, put, link, read: async (calls?: CommitCall[]) => { const [f] = await readChanges([top], calls); return { f, of: (path: string) => { const c = f.openFiles.find((x) => x.path === path); return c && [c.kind, c.plus, c.stamp]; } }; } };
}

test("a link counts as its address, as in Git, and nothing of the file behind it comes out", async (t) => {
  const p = place(t);
  // Git does not know these yet.
  p.link(p.key, "pic2.png"); p.link("keep.ts", "near.txt"); p.link(p.away, "folder"); p.link(`${DISK}/x/nowhere`, "broken.txt"); p.link(p.key, ".env.local");
  // These it knows: a link that has another address now, and a normal file that became a link.
  p.link(p.key, "was.txt"); p.link(p.key, "plain.ts");
  const { f, of } = await p.read(), at = sha(p.key);
  assert.deepEqual({ pic: of("pic2.png"), near: of("near.txt"), folder: of("folder"), broken: of("broken.txt") }, { pic: ["untracked", 1, at], near: ["untracked", 1, sha("keep.ts")], folder: ["untracked", 1, sha(p.away)], broken: ["untracked", 1, sha(`${DISK}/x/nowhere`)] });
  assert.deepEqual([of("was.txt"), of("plain.ts")], [["changed", 1, at], ["changed", 1, at]]);
  // A name that can hold keys gives only size and time, and they are those of the link.
  const own = f.openFiles.find((c) => c.path === ".env.local")!; assert.deepEqual([own.hidden, own.plus, own.stamp!.split("-")[0]], [true, 0, String(p.key.length)]);
  assert.ok(!JSON.stringify(f).includes(sha(KEY)));
});

test("a normal file keeps its count, its stamp and your mark", async (t) => {
  const p = place(t), big = Buffer.alloc(1_000_000, "a\n"), huge = Buffer.alloc(5_000_001, "a\n"), time = 1_700_000_000;
  p.put("fresh.ts", "p\nq"); p.put("ends.ts", "p\nq\n"); p.put("empty.ts", ""); p.put("pic.png", Buffer.from([1, 0, 2])); p.put("a/deep/file.ts", "x\n"); p.put("big.log", big); utimesSync(p.put("huge.log", huge), time, time); p.put("keep.ts", "two\nthree\n"); utimesSync(p.put(".env", KEY), time, time);
  const all = { "fresh.ts": ["untracked", 2, sha("p\nq")], "ends.ts": ["untracked", 2, sha("p\nq\n")], "empty.ts": ["untracked", 0, sha("")], "pic.png": ["untracked", 0, sha(Buffer.from([1, 0, 2]))], "a/deep/file.ts": ["untracked", 1, sha("x\n")], "big.log": ["untracked", 0, sha(big)], "huge.log": ["untracked", 0, `5000001-${time}000`], "keep.ts": ["changed", 2, sha("two\nthree\n")], ".env": ["untracked", 0, `${KEY.length}-${time}000`] };
  // Marks from before this rule.
  for (const [path, [, , stamp]] of Object.entries(all)) setViewed(p.top, path, String(stamp));
  const { f, of } = await p.read(); assert.deepEqual(Object.fromEntries(Object.keys(all).map((path) => [path, of(path)])), all);
  assert.deepEqual([...new Set(f.openFiles.map((c) => c.viewed))], ["yes"]);
  p.put("keep.ts", "two\nfour\n"); const viewed = (list: Change[]) => list.filter((c) => c.viewed === "again").map((c) => c.path); assert.deepEqual(viewed((await p.read()).f.openFiles), ["keep.ts"]);
});

test("when a folder above a file is a link now, the file is gone, as Git says", async (t) => {
  const p = place(t), log = [{ from: 1_000_000_000 /* Git reads a small number as a day of this month */, to: 4_000_000_000, said: "the first one" }]; for (const name of ["app.txt", "app.pem"]) writeFileSync(join(p.away, name), KEY); p.link(p.away, "conf");
  const { f, of } = await p.read(log);
  assert.deepEqual([of("conf/app.txt"), of("conf/app.pem"), of("conf")], [["deleted", 0, "gone"], ["deleted", 0, "gone"], ["untracked", 1, sha(p.away)]]);
  assert.deepEqual(f.mine.filter((c) => c.path === "conf/app.txt").map((c) => [c.kind, c.stamp]), [["added", "gone"]], "a list of commits does not look at the disk, but the stamp does");
  assert.ok(!JSON.stringify(f).includes(sha(KEY)));
  // A link above the whole project changes nothing.
  p.g("checkout", "-q", "--", "keep.ts"); symlinkSync(p.top, join(p.dir, "way")); const [way] = await readChanges([join(p.dir, "way")]); p.put("keep.ts", "x\n");
  assert.equal(way.path, join(p.dir, "way")); assert.equal((await readChanges([join(p.dir, "way")]))[0].openFiles.find((c) => c.path === "keep.ts")!.stamp, sha("x\n"));
});

test("a file that is swapped for a link just before it is opened is not read, and nothing stays open", async (t) => {
  const swaps: [string, (p: ReturnType<typeof place>, path: string) => void, ((p: ReturnType<typeof place>, path: string) => void)?][] = [
    ["a link", (p, path) => { rmSync(path); symlinkSync(p.key, path); }],
    ["its folder is a link", (p, path) => { renameSync(join(path, ".."), join(p.dir, "old")); symlinkSync(p.away, join(path, "..")); }],
    ["its folder is a link only while it is opened", (p, path) => { renameSync(join(path, ".."), join(p.dir, "old")); symlinkSync(p.away, join(path, "..")); }, (p, path) => { rmSync(join(path, "..")); renameSync(join(p.dir, "old"), join(path, "..")); }],
  ];
  for (const [what, swap, back] of swaps) {
    const p = place(t), path = p.put("sub/app.txt", "mine\n"), real = fsp.open; writeFileSync(join(p.away, "app.txt"), KEY); let n = 0;
    // The first look counts the lines, a later one makes the stamp.
    const m = mock.method(fsp, "open", (async (...a: Parameters<typeof real>) => { if (a[0] !== path) return real(...a); if (!n++ || back) swap(p, path); try { return await real(...a); } finally { back?.(p, path); } }) as typeof real); syncBuiltinESMExports();
    try {
      const { f, of } = await p.read(); assert.deepEqual([f.openFiles.some((c) => c.path === "sub/app.txt"), of("sub/app.txt")?.[1]], [true, 0], what); assert.ok(!JSON.stringify(f).includes(sha(KEY)), what); assert.ok(n > 0, "the swap came between");
    } finally { m.mock.restore(); syncBuiltinESMExports(); }
    if (existsSync("/proc/self/fd")) assert.deepEqual(readdirSync("/proc/self/fd").flatMap((fd) => { try { const to = readlinkSync(`/proc/self/fd/${fd}`); return to.startsWith(p.dir) ? [to] : []; } catch { return []; } }), [], what);
  }
});
