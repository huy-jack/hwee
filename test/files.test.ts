import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readlinkSync, renameSync, symlinkSync, truncateSync, unlinkSync } from "node:fs";
import fsp, { open } from "node:fs/promises";
import { createServer, get, type IncomingMessage } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { join, WINDOWS } from "../src/path.ts";
import { after, before, mock, test } from "node:test";
import { realpathSync, DISK } from "../scripts/temp.ts";
import { dir, talk } from "../scripts/made-up-talk.ts";
import { filesOf, openFileOf, sendDownload, type NamedFile, type Opened } from "../src/files.ts";

type Talk = ReturnType<typeof talk>;
const shortHash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 16), idOf = (path: string) => shortHash(realpathSync(path));
/** Each name of one text, by how it is written. */
const namesOf = async (t: Talk, uuid: string): Promise<Record<string, NamedFile>> => Object.fromEntries(((await filesOf(t.path)).named[uuid] ?? []).map((n) => [n.as, n]));
const listed = async (t: Talk) => (await filesOf(t.path)).files.map((f) => f.path);
/** What this process has open below the test folder. Only Linux can say it. */
const held = () => (existsSync("/proc/self/fd") ? readdirSync("/proc/self/fd").flatMap((fd) => { try { const to = readlinkSync(`/proc/self/fd/${fd}`); return to.startsWith(dir) ? [to] : []; } catch { return []; } }) : []);
/** Goes on as soon as it is so, and waits at most 5 seconds of real time, because a busy computer can be slow. `setImmediate` also runs when the test holds the clock. */
const until = async (is: () => boolean) => { const end = performance.now() + 5_000; do await new Promise((r) => setImmediate(r)); while (!is() && performance.now() < end); return is(); };
/** The word, or the path of the file that opened. */
const opens = async (t: Talk, id: string, between?: () => void) => { const f = await openFileOf(t.path, id, undefined, between); if (typeof f === "string") return f; await f.handle.close(); return f.path; };

test("a name means the file as it is written, else the one full path that ends with it", async () => {
  const t = talk(), other = talk(), a = t.file("src/a.ts", "a"), far = other.file("deep/far.ts", "f"), one = t.file("x/two.ts", "1"), two = t.file("y/two.ts", "2");
  for (const p of [far, one, two]) t.call("Read", { file_path: p }, "text");
  const n = await namesOf(t, t.says(`\`src/a.ts:12\` ${a} deep/far.ts far.ts two.ts x/two.ts`));
  assert.deepEqual(n["src/a.ts:12"], { as: "src/a.ts:12", path: a, line: 12, block: false, state: "file", ids: [idOf(a)], card: false, later: false });
  assert.deepEqual([a, "deep/far.ts", "far.ts", "x/two.ts"].map((as) => n[as]?.ids), [[idOf(a)], [idOf(far)], [idOf(far)], [idOf(one)]]);
  assert.deepEqual([n["two.ts"].state, n["two.ts"].path, n["two.ts"].ids], ["choose", "", [idOf(one), idOf(two)]]);
  assert.deepEqual((await listed(t)).sort(), [a, far, one, two].sort(), "each file once, also those that you choose from");
});

test("the text of a command says where a finished file is, and nothing about other files", async () => {
  const t = talk(), other = talk(), pdf = other.file("out/r.pdf", "p"), ts = other.file("out/a.ts", "a"), log = other.file("out/log.pdf", "l");
  t.call("Bash", { command: `make ${pdf} ${ts}` }, `wrote ${log}`);
  const n = await namesOf(t, t.says("r.pdf a.ts log.pdf"));
  assert.deepEqual(Object.values(n).map((x) => [x.as, x.state, x.path]), [["r.pdf", "file", pdf]]);
});

test("a full path that is gone says so, and a short name that leads nowhere stays plain", async () => {
  const t = talk(), other = talk(), was = other.file("was.ts", "x"); t.file("folder/in.ts", "x"); t.call("Read", { file_path: was }, "x"); unlinkSync(was);
  symlinkSync(`${DISK}/x/nowhere.ts`, join(t.cwd, "broken.ts"));
  const n = await namesOf(t, t.says(`${DISK}/x/gone.ts gone.ts was.ts Node.js client/server ${t.cwd}/folder folder/ ${t.cwd}/broken.ts`));
  assert.deepEqual(Object.values(n).map((x) => [x.as, x.state, x.path, x.ids]), [[`${DISK}/x/gone.ts`, "gone", `${DISK}/x/gone.ts`, []], [`${t.cwd}/broken.ts`, "gone", `${t.cwd}/broken.ts`, []]]);
  assert.deepEqual(await listed(t), []);
  // A command and an address start with a slash too. Without an ending only a file that Claude wrote is surely one.
  const made = t.file("Dockerfile", "x"); t.call("Write", { file_path: made }, "done"); unlinkSync(made);
  assert.deepEqual(Object.values(await namesOf(t, t.says(`/clear \`/api/sessions/x\` ${DISK}/x/Makefile ${made}`))).map((x) => [x.as, x.state]), [[made, "gone"]]);
});

test("a name that can hold keys is closed: by its name, by the real file, and when only a call knows the path", async () => {
  const t = talk(), other = talk(), key = t.file(".ssh/my.txt", "made up"), far = other.file(".npmrc", "made up"), fine = t.file("fine.txt", "x");
  symlinkSync(key, join(t.cwd, "notes.txt")); symlinkSync(fine, join(t.cwd, ".ssh/out.txt"));
  t.call("Write", { file_path: t.file("server.pem", "made up") }, "done"); t.call("Read", { file_path: far }, "x");
  const n = await namesOf(t, t.says(`\`.ssh/my.txt\` notes.txt .ssh/out.txt \`.npmrc\` ${DISK}/x/.ssh/gone.txt \`.netrc\` fine.txt`));
  assert.deepEqual(Object.values(n).map((x) => [x.as, x.state, x.ids]), [[".ssh/my.txt", "keys", []], ["notes.txt", "keys", []], [".ssh/out.txt", "keys", []], [".npmrc", "keys", []], [`${DISK}/x/.ssh/gone.txt`, "keys", []], ["fine.txt", "file", [idOf(fine)]]]);
  assert.deepEqual(await listed(t), [fine]);
});

test("a finished file gets a card, once in a text that ends a turn, and says when it changed later", async () => {
  const t = talk(); t.you("Go"); const pdf = t.file("r.pdf", "p"); t.file("t.csv", "c", Date.now()); t.file("a.ts", "a");
  for (const p of ["x/z.zip", "y/z.zip"]) t.call("Read", { file_path: t.file(p, p) }, "x");
  const which = async (uuid: string, is: "card" | "later") => Object.values(await namesOf(t, uuid)).filter((n) => n[is]).map((n) => n.as);
  const mid = t.says("I make r.pdf", "tool_use"), end = t.says(`Done: r.pdf ${pdf} t.csv a.ts z.zip ${DISK}/x/gone.pdf`);
  assert.deepEqual([await which(mid, "card"), await which(end, "card"), await which(end, "later")], [[], ["r.pdf", "t.csv"], []], "before your next message nothing is later");
  t.you("And now?"); const next = t.says("t.csv");
  assert.deepEqual([await which(end, "later"), await which(next, "later"), await which(next, "card")], [["t.csv"], [], ["t.csv"]]);
});

test("the list: every file once, the newest first, with what was written and without pictures", async () => {
  const t = talk(), a = t.file("a.ts", "a"), md = t.file("notes.md", "m"), csv = t.file("t.csv", "1,2"); for (const n of ["page.html", "w.docx", "r.PDF", "s.svg"]) t.file(n, "x");
  symlinkSync(t.cwd, join(dir, "linked"));
  t.call("Write", { file_path: md }, "done"); t.call("Write", { file_path: t.file("p.png") }, "done"); t.call("Edit", { file_path: join(t.cwd, "s.svg") }, "done");
  t.says("a.ts"); t.says("page.html t.csv w.docx r.PDF p.png"); const last = t.says(`${dir}/linked/a.ts a.ts`);
  const { files, named, last: said } = await filesOf(t.path), of = (path: string) => files.find((f) => f.id === idOf(path))!;
  assert.deepEqual(files.map((f) => [f.name, f.group, f.view]), [["a.ts", "other", "text"], ["page.html", "document", "text"], ["t.csv", "finished", "table"], ["w.docx", "finished", "none"], ["r.PDF", "finished", "pdf"], ["s.svg", "other", "text"], ["notes.md", "document", "markdown"]]);
  assert.deepEqual(named[last].map((n) => n.ids), [[idOf(a)], [idOf(a)]], "two spellings, one file"); assert.equal(said, last);
  assert.deepEqual([of(csv).size, of(md).path], [3, md]); assert.ok(of(a).at > of(md).at && of(a).changed > 0);
});

test("the notes that Claude keeps for itself are in the list only when an answer names them", async () => {
  const t = talk(), quiet = t.file(".claude/projects/one/memory/quiet.md", "q"), named = t.file(".claude/projects/one/memory/named.md", "n"), source = t.file("projects/app/memory/cache.ts", "a file of a project");
  for (const file_path of [source, quiet, named]) t.call("Write", { file_path }, "done");
  t.says("See named.md");
  assert.deepEqual([await listed(t), await opens(t, idOf(quiet)), await opens(t, idOf(named))], [[named, source], "missing", named]);
});

test("a name of any shape stops nothing", async () => {
  const t = talk(), good = t.file("tên “tốt” 1%.pdf", "x"), long = "a".repeat(300), text = (uuid: string, words: string, more = {}) => t.add({ type: "assistant", uuid, message: { stop_reason: "end_turn", content: [{ type: "text", text: words }] }, ...more });
  text("odd", `${DISK}/x/${long}.pdf ${long}.ts ${DISK}/x/a\u0000b.pdf \`\ud800.ts\` ${DISK}/x/${"d/".repeat(2_000)}e.ts [it](<${good}>)`); text("__proto__", `[it](<${good}>) a.ts`, { cwd: `${DISK}/x/\u0000` });
  t.call("Write", { file_path: `${DISK}/x/${long}.md` }, "done");
  assert.deepEqual([await listed(t), await opens(t, idOf(good)), (await filesOf(t.path)).whole], [[good], good, true]);
});

/** Another answer of the disk for some paths. The module of Node is changed for a moment, for this process only. `atWork`: so many questions the real disk still has. */
let atWork = 0;
async function withDisk(answer: (path: string) => Promise<string> | undefined, run: () => Promise<void>): Promise<void> {
  const { realpath, stat } = fsp, counted = <T,>(job: Promise<T>) => { const end = () => { atWork--; }; atWork++; job.then(end, end); return job; };
  const all = [mock.method(fsp, "realpath", ((path: string) => answer(path) ?? counted(realpath(path))) as typeof realpath), mock.method(fsp, "stat", ((...a: Parameters<typeof stat>) => counted(stat(...a) as Promise<unknown>)) as typeof stat)]; syncBuiltinESMExports();
  try { await run(); } finally { for (const m of all) m.mock.restore(); syncBuiltinESMExports(); }
}
const fail = (code: string) => Object.assign(new Error(code), { code });
test("a disk that fails does not mean that a file is gone, and one that never answers holds up nothing", { timeout: 30_000 }, async () => {
  const t = talk(), good = t.file("good.ts", "x"), says = t.says(`${good} ${DISK}/bad/a.ts ${[1, 2, 3, 4, 5, 6].map((n) => `${DISK}/hung/${n}.ts`).join(" ")}`);
  const free: (() => void)[] = [];
  await withDisk((path) => (path.startsWith(`${DISK}/bad/`) ? Promise.reject(fail("EIO")) : path.startsWith(`${DISK}/hung/`) ? new Promise((_, no) => { free.push(() => no(fail("ENOENT"))); }) : undefined), async () => {
    const answer = namesOf(t, says), first = await Promise.race([answer, new Promise<null>((done) => setTimeout(done, 10_000, null).unref())]), asked = free.length;
    for (const f of free) f();
    assert.deepEqual(first && Object.values(first).map((x) => [x.as, x.state]), [[good, "file"]]);
    assert.ok(asked > 0 && asked < 4, `Node has four threads for the disk, and one is left for the rest of Hwee: ${asked}`);
  });
  assert.equal((await namesOf(t, says))[`${DISK}/hung/1.ts`].state, "gone", "the next look is a new one");
});

/** Paths in /dead/ have no answer until `free`. `asked`: each look of the disk, in its order. */
function deadDisk() {
  const asked: string[] = [], ends: (() => void)[] = [];
  return { asked, free: () => { for (const end of ends.splice(0)) end(); }, answer: (path: string) => { asked.push(path); return path.startsWith(`${DISK}/dead/`) ? new Promise<string>((_, no) => { ends.push(() => no(fail("ENOENT"))); }) : undefined; } };
}
type Clock = {
  /** An answer that has to come without the clock. */ come: <T>(answer: Promise<T>) => Promise<T | "nothing came">;
  /** So many requests since the start have begun to look, and only the dead paths still have no answer. Before that the clock must not go on. */ begun: (requests: number) => Promise<void>;
  /** Long enough to see what must not happen. */ moment: () => Promise<void>;
};
/** The clock stands still, so the 5 seconds pass when the test says so. */
async function withClock(run: (clock: Clock) => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ["setTimeout"] }); const held = globalThis.setTimeout; let n = 0;
  globalThis.setTimeout = ((fn: () => void, ms: number) => { if (ms === 5_000) n++; return held(fn, ms); }) as typeof held; // each request starts its 5 seconds when it begins to look
  try {
    await run({
      come: (answer) => { let over = false; return Promise.race([answer, until(() => over).then(() => "nothing came" as const)]).finally(() => { over = true; }); },
      begun: async (requests) => { assert.ok(await until(() => n >= requests && atWork === 0), `${n} of ${requests} requests look, and the disk has ${atWork} questions`); },
      moment: async () => { const end = performance.now() + 100; await until(() => performance.now() >= end); },
    });
  } finally { globalThis.setTimeout = held; mock.timers.reset(); }
}
const NONE = "0123456789abcdef";

test("one path without an answer holds up no other session, however many requests ask for it", async () => {
  const ill = talk(), well = talk(), here = ill.file("here.ts", "x"), good = well.file("good.ts", "x"), disk = deadDisk(), dead = () => disk.asked.filter((p) => p.startsWith(`${DISK}/dead/`)).length; ill.says(`${here} ${DISK}/dead/1.ts`); well.says("good.ts");
  await withDisk(disk.answer, () => withClock(async ({ come, begun }) => {
    const lists = [1, 2, 3, 4, 5].map(() => filesOf(ill.path)), opened = [idOf(here), idOf(here), NONE].map((id) => opens(ill, id)); await begun(8);
    const other = await come(filesOf(well.path)); assert.ok(typeof other === "object", "the list of the other session comes"); assert.deepEqual([other.files.map((f) => f.path), other.whole], [[good], true]);
    assert.equal(await come(opens(well, idOf(good))), good); assert.equal(dead(), 1, "all requests share the one look");
    mock.timers.tick(5_000);
    for (const l of await Promise.all(lists)) assert.deepEqual([l.files.map((f) => f.path), l.whole], [[here], false]);
    assert.deepEqual(await Promise.all(opened), [here, here, "busy"], "a file that was found opens, and nobody says that another one is gone");
    const again = filesOf(ill.path); await begun(11); assert.equal(dead(), 1, "also a request that comes later"); mock.timers.tick(5_000); assert.equal((await again).whole, false);
    disk.free(); await begun(11);
    const next = filesOf(ill.path); await begun(12); disk.free(); assert.deepEqual([(await next).whole, dead()], [true, 2], "an answer is not kept: the next request looks again");
  }).finally(disk.free));
});

test("while three paths have no answer, a list says that it is not whole and a download says busy, and nothing stays in the queue", async () => {
  const ill = talk(), well = talk(), good = well.file("good.ts", "x"), disk = deadDisk(), looks = () => disk.asked.filter((p) => p === good).length; ill.says(`${DISK}/dead/1.ts ${DISK}/dead/2.ts ${DISK}/dead/3.ts`); well.says("good.ts");
  await withDisk(disk.answer, () => withClock(async ({ begun, moment }) => {
    const first = filesOf(ill.path); await begun(1);
    const list = filesOf(well.path), file = opens(well, idOf(good)); await begun(3); mock.timers.tick(5_000); await first;
    assert.deepEqual([await list, await file], [{ files: [], named: {}, last: "a1", whole: false }, "busy"]);
    disk.free(); await moment(); assert.equal(looks(), 0, "nobody waits for it any more, so nobody looks");
  }).finally(disk.free));
  await withDisk(disk.answer, () => withClock(async ({ begun }) => {
    void filesOf(ill.path); await begun(1);
    const early = filesOf(well.path); await begun(2); mock.timers.tick(3_000);
    const late = filesOf(well.path); await begun(3); mock.timers.tick(2_000); assert.equal((await early).whole, false);
    disk.free(); assert.deepEqual([(await late).files.map((f) => f.path), (await late).whole], [[good], true], "the first one leaves, and the second one still gets its answer");
  }).finally(disk.free));
});

test("one file opens as soon as it is found: a path without an answer holds up only the list", async () => {
  const other = talk(), ways: Record<string, (t: Talk) => string> = {
    "by its short name": (t) => { const good = other.file("deep/plan.pdf", "x"); t.call("Read", { file_path: good }, "x"); t.call("Read", { file_path: `${DISK}/dead/plan.pdf` }, "x"); t.says(`plan.pdf ${DISK}/dead/1.ts`); return good; },
    "because Claude wrote it": (t) => { const good = t.file("made.pdf", "x"); t.call("Write", { file_path: `${DISK}/dead/1.ts` }, "done"); t.call("Write", { file_path: good }, "done"); t.says(`${DISK}/dead/2.ts`); return good; },
  };
  for (const [how, make] of Object.entries(ways)) {
    const t = talk(), good = make(t), disk = deadDisk();
    await withDisk(disk.answer, () => withClock(async ({ come, begun }) => {
      for (const part of [1, 2, 3]) assert.equal(await come(opens(t, idOf(good))), good, `${how}, part ${part}`);
      const none = opens(t, NONE); await begun(4); mock.timers.tick(5_000); assert.equal(await none, "busy", "nobody can say that another one is gone");
    }).finally(disk.free));
  }
});

test("each request for a file checks it again, also when the list is not made to its end", async () => {
  const t = talk(), other = talk(), key = t.file(".ssh/my.pdf", "secret"), table = t.file("table.csv", "x"), path = t.file("sub/plan.pdf", "x"), id = idOf(path), theirs = other.file("theirs.pdf", "x"), disk = deadDisk(), put = (to: string) => { unlinkSync(path); symlinkSync(to, path); };
  t.says(`sub/plan.pdf ${DISK}/dead/1.ts`); other.says("theirs.pdf");
  await withDisk(disk.answer, () => withClock(async ({ begun }) => {
    let n = 0; const asks = async (id: string) => { const word = opens(t, id); await begun(++n); mock.timers.tick(5_000); return word; };
    assert.deepEqual([await asks(id), await asks(idOf(theirs))], [path, "busy"], "a file of another session is never found here");
    put(key); assert.deepEqual([await asks(idOf(key)), await asks(id)], ["keys", "busy"], "the name leads to keys now");
    put(table); assert.deepEqual([await asks(idOf(table)), await asks(id)], ["type", "busy"], "and now to a file of another type");
  }).finally(disk.free));
  assert.deepEqual([await opens(t, id), await opens(t, idOf(theirs))], ["missing", "missing"]); assert.deepEqual(held(), []);
  // A note that no answer names does not open.
  const quiet = t.file(".claude/projects/one/memory/quiet.md", "q"); t.call("Write", { file_path: quiet }, "done"); assert.equal(await opens(t, idOf(quiet)), "missing");
});

test("a request that went away leaves the queue of the disk at once", async () => {
  const ill = talk(), t = talk(), good = t.file("good.pdf", "x"), disk = deadDisk(), looks = () => disk.asked.filter((p) => p === good).length; ill.says(`${DISK}/dead/1.ts ${DISK}/dead/2.ts ${DISK}/dead/3.ts`); t.says("good.pdf");
  await withDisk(disk.answer, () => withClock(async ({ come, begun, moment }) => {
    void filesOf(ill.path); await begun(1);
    const page = new AbortController(), file = openFileOf(t.path, idOf(good), page.signal); await begun(2); page.abort();
    assert.equal(await come(file), "busy", "it does not wait for its 5 seconds");
    disk.free(); await moment(); assert.equal(looks(), 0, "nobody looks for it any more");
    assert.deepEqual([await openFileOf(t.path, idOf(good), AbortSignal.abort()), looks()], ["busy", 0], "nor when it was gone before the start");
  }).finally(disk.free));
  assert.deepEqual(held(), []);
});

test("a slow disk with many names and many requests at once still finds the file", async () => {
  const t = talk(), good = t.file("good.ts", "x"); t.says(`good.ts ${Array.from({ length: 400 }, (_, i) => `${DISK}/slow/${i}.ts`).join(" ")}`);
  await withDisk((path) => (path.startsWith(`${DISK}/slow/`) ? new Promise((_, no) => setTimeout(no, 10, fail("ENOENT"))) : undefined), async () => assert.deepEqual(await Promise.all([1, 2, 3, 4, 5, 6].map(() => opens(t, idOf(good)))), Array(6).fill(good)));
});

test("an error of one path is an answer about that path, and an error of the disk is none", async () => {
  const t = talk(), good = t.file("good.ts", "x"); t.says(`good.ts ${DISK}/odd/a.ts`);
  for (const [code, whole, word] of [["EACCES", true, "missing"], ["EPERM", true, "missing"], ["ELOOP", true, "missing"], ["EIO", false, "busy"], ["ETIMEDOUT", false, "busy"], ["ESTALE", false, "busy"], ["EMFILE", false, "busy"]] as const) await withDisk((path) => (path.startsWith(`${DISK}/odd/`) ? Promise.reject(fail(code)) : undefined), async () => {
    const l = await filesOf(t.path); assert.deepEqual([l.files.length, Object.values(l.named).flat().length, l.whole, await opens(t, NONE), await opens(t, idOf(good))], [1, 1, whole, word, good], code);
  });
  // The disk goes away between the list and the check, and between the check and the opening.
  for (const nth of [2, 3]) { let looks = 0; await withDisk((path) => (path === good && ++looks === nth ? Promise.reject(fail("EIO")) : undefined), async () => assert.equal(await opens(t, idOf(good)), "busy")); assert.ok(looks >= nth); assert.deepEqual(held(), []); }
});

test("only a file of this session opens, and only by its ID", async () => {
  const t = talk(), other = talk(), mine = t.file("mine.ts", "0123"), id = idOf(mine); t.says("mine.ts"); other.says("theirs.ts");
  const strange = { theirs: other.file("theirs.ts", "x"), output: t.file("output.pdf", "x"), command: t.file("command.pdf", "x"), read: t.file("read.ts", "x"), failed: t.file("failed.ts", "x"), waits: t.file("waits.ts", "x"), yours: t.file("yours.ts", "x") };
  t.call("Bash", { command: `cat ${strange.command}` }, `see ${strange.output}`); t.call("Read", { file_path: strange.read }, "x"); t.you(`Look at ${strange.yours}`);
  t.add({ type: "assistant", uuid: "f", message: { content: [{ type: "tool_use", id: "f", name: "Edit", input: { file_path: strange.failed } }, { type: "tool_use", id: "w", name: "Write", input: { file_path: strange.waits } }] } });
  t.add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "f", is_error: true, content: "The user refused." }] } });
  const file = await openFileOf(t.path, id); assert.ok(typeof file === "object");
  assert.deepEqual([file.path, file.size, String(await file.handle.readFile())], [mine, 4, "0123"]); await file.handle.close();
  for (const [what, path] of Object.entries(strange)) assert.equal(await opens(t, idOf(path)), "missing", what);
  for (const wrong of ["", "0123456789abcdef", mine, "mine.ts", id.toUpperCase(), `${id}0`, "__proto__", "constructor"]) assert.equal(await opens(t, wrong), "missing", wrong);
  assert.equal(await opens(other, id), "missing", "the ID of another session");
  unlinkSync(mine); assert.equal(await opens(t, id), "missing", "it is gone");
});

test("a folder and a pipe do not open, and nothing waits for the pipe", { skip: WINDOWS && "Windows has no pipe with a name in a folder" }, async () => {
  const t = talk(), pipe = join(t.cwd, "pipe.log"), folder = join(t.cwd, "folder.d"); mkdirSync(folder); execFileSync("mkfifo", [pipe]);
  const uuid = t.says("pipe.log folder.d"), from = Date.now();
  assert.deepEqual([await opens(t, idOf(pipe)), await opens(t, idOf(folder)), await namesOf(t, uuid)], ["missing", "missing", {}]);
  assert.ok(Date.now() - from < 4_000);
});

test("a link must lead to a file of the same type, and never to keys", async () => {
  const t = talk(), csv = t.file("customers.csv", "made up"), key = t.file(".ssh/my.txt", "made up"), good = t.file("v2.PDF", "x"), latest = join(t.cwd, "latest.pdf");
  symlinkSync(csv, join(t.cwd, "report.pdf")); symlinkSync(key, join(t.cwd, "notes.txt")); symlinkSync(good, latest);
  const says = t.says("report.pdf notes.txt latest.pdf");
  assert.deepEqual(Object.values(await namesOf(t, says)).map((n) => [n.as, n.state]), [["notes.txt", "keys"], ["latest.pdf", "file"]]);
  assert.deepEqual([await opens(t, idOf(csv)), await opens(t, idOf(key)), await opens(t, idOf(good)), await listed(t)], ["type", "keys", latest, [latest]]);
  t.says("customers.csv"); t.says("report.pdf"); assert.equal(await opens(t, idOf(csv)), csv, "its own name opens it");
});

test("a file that is swapped after the check does not open, and nothing stays open", async () => {
  const swaps: [string, (t: Talk, path: string) => void][] = [
    ["a link to another file", (t, path) => { unlinkSync(path); symlinkSync(t.file("other.txt", "secret"), path); }],
    ["a link to keys", (t, path) => { unlinkSync(path); symlinkSync(t.file(".ssh/my.txt", "secret"), path); }],
    ["its folder is a link", (t, path) => { t.file(".ssh/notes.txt", "secret"); renameSync(join(path, ".."), join(t.cwd, "old")); symlinkSync(join(t.cwd, ".ssh"), join(path, "..")); }],
    ...(WINDOWS ? [] : [["a pipe", (_, path) => { unlinkSync(path); execFileSync("mkfifo", [path]); }] as [string, (t: Talk, path: string) => void]]),
    ["a folder", (_, path) => { unlinkSync(path); mkdirSync(path); }],
    ["it is gone", (_, path) => unlinkSync(path)],
  ];
  for (const [what, swap] of swaps) {
    const t = talk(), path = t.file("sub/notes.txt", "mine"); t.says("sub/notes.txt"); let ran = false;
    assert.equal(await opens(t, idOf(path), () => { swap(t, path); ran = true; }), "missing", what);
    assert.ok(ran, "the swap came between"); assert.deepEqual(held(), [], what);
  }
  // The name leads to another file of the list now, and the first one is still there.
  const t = talk(), a = t.file("a.txt", "a"), b = t.file("b.txt", "b"), link = join(t.cwd, "link.txt"); symlinkSync(a, link); t.says("link.txt b.txt");
  assert.equal(await opens(t, idOf(a), () => { unlinkSync(link); symlinkSync(b, link); }), "missing"); assert.deepEqual(held(), []);
  // It changes between the list and the check, so the ID is the one of a file that the name no longer means.
  unlinkSync(link); symlinkSync(a, link); let looks = 0;
  await withDisk((path) => { if (path === link && ++looks === 2) { unlinkSync(link); symlinkSync(b, link); } return undefined; }, async () => assert.equal(await opens(t, idOf(a)), "missing"));
  // Its folder is another one only for the moment of the opening, so the path is right again when it is asked.
  const back = talk(), path = back.file("sub/notes.txt", "mine"), sub = join(path, ".."), away = join(back.cwd, "away"); back.file("other/notes.txt", "secret"); back.says("sub/notes.txt"); let swapped = false;
  await withDisk(() => { if (swapped) { unlinkSync(sub); renameSync(away, sub); swapped = false; } return undefined; }, async () => assert.equal(await opens(back, idOf(path), () => { renameSync(sub, away); symlinkSync(join(back.cwd, "other"), sub); swapped = true; }), "missing"));
  assert.ok(looks >= 2 && !swapped); assert.deepEqual(held(), []);
});

/* ---------- the download ---------- */
let next: () => Promise<Opened>, port = 0;
const server = createServer((req, res) => void next().then((f) => sendDownload(req, res, f)));
before(async () => { await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); port = (server.address() as AddressInfo).port; });
after(() => { server.close(); server.closeAllConnections(); });
/** What the opener gives, for a file of any name. The test keeps each handle: Node closes a lost one by itself some time later, and that would hide a mistake. */
const handles: Opened["handle"][] = [], allClosed = () => handles.length > 0 && handles.every((h) => h.fd === -1);
const opened = (path: string) => async (): Promise<Opened> => { const handle = await open(path), s = await handle.stat(); handles.push(handle); return { handle, path, size: s.size, changed: s.mtimeMs }; };
const ask = async (path: string, headers: Record<string, string> = {}) => { next = opened(path); const r = await fetch(`http://127.0.0.1:${port}/`, { headers }); return { status: r.status, text: await r.text(), of: (n: string) => r.headers.get(n) }; };

test("a download is never a page: its type, its policy and its name", async () => {
  const t = talk();
  for (const [name, type] of [["x.html", "application/octet-stream"], ["x.svg", "application/octet-stream"], ["x.xyz", "application/octet-stream"], ["x.pdf", "application/pdf"], ["y.PDF", "application/pdf"]]) {
    const r = await ask(t.file(name, "<script>1</script>"));
    assert.deepEqual([r.status, r.text, r.of("content-type"), r.of("x-content-type-options"), r.of("content-security-policy"), r.of("cache-control")], [200, "<script>1</script>", type, "nosniff", "sandbox; default-src 'none'", "private, no-cache"], name);
    assert.match(r.of("content-disposition") ?? "", /^attachment; /);
  }
  for (const name of WINDOWS ? ["giá tốt (1)%.pdf", "it's.txt"] : ['giá "tốt" (1)%.pdf', "a\nb.csv", "a\r\nset-cookie: x=1;b.csv", "it's *.txt"]) {
    next = opened(t.file(name, "x")); const res = await new Promise<IncomingMessage>((done) => get({ port, host: "127.0.0.1" }, done)); res.resume();
    assert.equal(decodeURIComponent(res.headers["content-disposition"]?.match(/^attachment; filename\*=UTF-8''([\w.%!~-]+)$/)?.[1] ?? ""), name);
    assert.ok(!res.rawHeaders.some((h) => /[\r\n]/.test(h)) && !res.headers["set-cookie"]);
  }
});

test("a download goes on in parts, never mixes two versions, and closes the file each time", async () => {
  const t = talk(), path = t.file("log.txt", "0123456789"), all = await ask(path);
  assert.deepEqual([all.status, all.text, all.of("content-length"), all.of("accept-ranges")], [200, "0123456789", "10", "bytes"]);
  const part = await ask(path, { range: "bytes=2-4" }); assert.deepEqual([part.status, part.text, part.of("content-range"), part.of("content-security-policy")], [206, "234", "bytes 2-4/10", "sandbox; default-src 'none'"]);
  const past = await ask(path, { range: "bytes=10-" }); assert.deepEqual([past.status, past.of("content-range")], [416, "bytes */10"]);
  assert.equal((await ask(path, { range: "bytes=2-4", "if-range": all.of("etag")! })).status, 206);
  const old = await ask(path, { range: "bytes=2-4", "if-range": '"old"' }); assert.deepEqual([old.status, old.text], [200, "0123456789"]);
  const empty = await ask(t.file("empty.txt", "")); assert.deepEqual([empty.status, empty.text, empty.of("content-length")], [200, "", "0"]);
  assert.ok(await until(allClosed), "also after 416 and an empty file");
});

test("a large file comes in parts, and a client that goes away leaves nothing open", async () => {
  const path = talk().file("big.bin", ""), size = 700_000_000;
  const load = (size: number) => { truncateSync(path, size); next = opened(path); return new Promise<{ got: number; most: number }>((done, fail) => get({ port, host: "127.0.0.1" }, (res) => { let got = 0, most = 0; res.on("data", (d: Buffer) => { got += d.length; most = Math.max(most, process.memoryUsage.rss()); }).on("end", () => done({ got, most })).on("error", fail); })); };
  await load(200_000_000); // Node itself takes some 50 MB for its first buffers, for a file of any size
  const before = process.memoryUsage.rss(), { got, most } = await load(size);
  assert.equal(got, size); assert.ok(most - before < 60_000_000, `${Math.round((most - before) / 1e6)} MB more`);
  await new Promise<void>((done) => { get({ port, host: "127.0.0.1" }, (res) => { res.once("data", () => { res.destroy(); done(); }); }).on("error", () => {}); });
  assert.ok(await until(allClosed), "in the middle");
  // The client can be gone before the file is open.
  let sent = () => {}; const over = new Promise<void>((r) => { sent = r; });
  const slow = createServer((ask, res) => { res.on("close", () => void opened(path)().then((f) => { sendDownload(ask, res, f); sent(); })); req.destroy(); }); await new Promise<void>((r) => slow.listen(0, "127.0.0.1", r));
  const req = get({ port: (slow.address() as AddressInfo).port, host: "127.0.0.1" }).on("error", () => {});
  await over; slow.close(); assert.ok(await until(allClosed), "before the start");
});
