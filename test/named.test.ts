import "../scripts/fresh-state.ts";
import { DISK } from "../scripts/temp.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { talk, T } from "../scripts/made-up-talk.ts";
import { HOME } from "../src/paths.ts";
import { isFinished, namesIn } from "../src/named.ts";
import { bookOf } from "../src/results.ts";

const spelled = (text: string) => namesIn(text).map((n) => [n.as, n.path, n.line]);
const paths = (text: string) => namesIn(text).map((n) => n.path);

test("names: a path in the text, with the line that it points to", () => {
  assert.deepEqual(spelled("See server.ts:120, `src/a.ts:5-9` and web/x.tsx#L7. Or e.g. this."), [["server.ts:120", "server.ts", 120], ["src/a.ts:5-9", "src/a.ts", 5], ["web/x.tsx#L7", "web/x.tsx", 7]]);
  assert.deepEqual(spelled("**b.ts:12:3**, (c.ts:4-8): d.ts."), [["b.ts:12:3", "b.ts", 12], ["c.ts:4-8", "c.ts", 4], ["d.ts", "d.ts", 0]]);
  assert.deepEqual(spelled("a.ts:5 and a.ts:9"), [["a.ts:5", "a.ts", 5], ["a.ts:9", "a.ts", 9]], "two spellings, two lines");
  assert.deepEqual(paths("data.ts then a.ts, then data.ts"), ["data.ts", "a.ts"]);
});

test("names: without an ending only with a slash or in code marks, with a space only in code marks or a link", () => {
  assert.deepEqual(paths(`\`Dockerfile\` and Dockerfile, bin/hwee, \`${DISK}/x/my notes.txt\``), ["Dockerfile", "bin/hwee", `${DISK}/x/my notes.txt`]);
  assert.deepEqual(paths("Run `node --test test/a.test.ts` or `cat b.ts`, see `my notes.txt`."), ["test/a.test.ts", "cat b.ts", "b.ts", "my notes.txt", "notes.txt"], "a command can also be a name with a space: the disk decides");
});

test("names: the address of a Markdown link", () => {
  assert.deepEqual(spelled(`[the report](<${DISK}/x/báo cáo (1).pdf>) and [b](c%20d.csv)`), [[`${DISK}/x/báo cáo (1).pdf`, `${DISK}/x/báo cáo (1).pdf`, 0], ["c%20d.csv", "c d.csv", 0]]);
  assert.deepEqual(spelled('[a](src/a.ts#L12 "the title") [b](100%.txt) [c](f(1).md) [d](https://e.com/x.pdf) [e](#top) [f](p.png)'), [["src/a.ts#L12", "src/a.ts", 12], ["100%.txt", "100%.txt", 0], ["f(1).md", "f(1).md", 0]]);
});

test("names: not web addresses, packages, versions, words with a slash, or media", () => {
  for (const text of ["https://e.com/a.ts mailto:a@b.co @types/node 1.30.0 e.g. and/or 24/7", "me@example.com, v1.2, read/write, yes/no, // and / or ...", "a.png and v.mp4, `b.jpg`, [c](d.wav)"]) assert.deepEqual(namesIn(text), [], text);
});

test("names: a code block counts only when each of its lines is a full path", () => {
  assert.deepEqual(namesIn(`Here:\n\`\`\`\n${DISK}/x/a.pdf\n\n  ~/b.csv\n\`\`\`\nDone.`), [{ as: `${DISK}/x/a.pdf`, path: `${DISK}/x/a.pdf`, line: 0, block: true }, { as: "~/b.csv", path: "~/b.csv", line: 0, block: true }]);
  for (const text of [`\`\`\`\n${DISK}/x/a.pdf\nmake it\n\`\`\``, `\`\`\`sh\ncat ${DISK}/x/a.pdf\n\`\`\``, "~~~\nsrc/a.ts\n~~~", "```\n```"]) assert.deepEqual(namesIn(text), [], text);
  assert.deepEqual(namesIn("```\nmake a.ts\n").length, 0, "a block that never ends");
  assert.deepEqual(namesIn("```\n/x/a.pdf\n```\n/x/a.pdf").map((n) => n.block), [false], "the text says it too");
});

test("names: a long and awkward text is read fast", () => {
  const LIMIT = 5_000; // each takes less than 200 ms alone, and a busy computer took 1,064. A slow pattern takes 10,000 and more.
  const pieces = ["[", "(", "<", "`", "/", ".", "+", "a/", "[a](", "[a](<", "a.", "a:1", "```\n", "` ", "\"", "  ", "#L1", "e.", "[[a]", "](", "[a ", "@", "a` ", "` -", "` |", "http", " a.ts`", "> ", "http://`", "\r\n", "–", "> ```\n", "> > x\n"];
  const texts = pieces.flatMap((p) => [p.repeat(1_000_000 / p.length), `${p.repeat(40)}\n`.repeat(1_000_000 / (p.length * 40)), `[${p.repeat(1_000_000 / p.length)}/`, `\`${p.repeat(1_000_000 / p.length)}/\``]);
  for (const [i, text] of texts.entries()) { const from = performance.now(); namesIn(text); assert.ok(performance.now() - from < LIMIT, `${JSON.stringify(pieces[Math.floor(i / 4)])} took ${Math.round(performance.now() - from)} ms`); }
  // Signs that end a line for a pattern, but not for the split in lines. Shorter, so that a slow pattern fails here and does not hang.
  for (const mark of ["`", "~"]) for (const end of ["\u2028", "\u2029", "\r"]) { const from = performance.now(); namesIn(`${mark.repeat(200_000)}${end}x`); assert.ok(performance.now() - from < LIMIT, `${mark} before ${JSON.stringify(end)} took ${Math.round(performance.now() - from)} ms`); }
});

test("names: a web address in code marks leaves the other code marks alone", () => {
  assert.deepEqual(paths("Open `https://e.com/x` and see `Dockerfile` now"), ["Dockerfile"]);
  assert.deepEqual(paths(`\`http://localhost:3000\` shows \`${DISK}/x/my report.pdf\``), [`${DISK}/x/my report.pdf`]);
});

test("names: a link with a line and no slash is a file, not a web address", () => {
  assert.deepEqual(spelled("[server.ts:120](server.ts:120) [a](README.md:5)"), [["server.ts:120", "server.ts", 120], ["README.md:5", "README.md", 5]]);
  assert.deepEqual(namesIn("[m](mailto:a@b.co) [w](https://e.com/a.ts:5) [p](https://e.com:8080) [t](tel:12345)"), []);
});

test("names: a range of lines with an en dash, a finished file that starts with a digit, no control characters", () => {
  assert.deepEqual(spelled("server.ts:120–140, `a.ts:3–9` and b.ts#L2–L4"), [["server.ts:120–140", "server.ts", 120], ["a.ts:3–9", "a.ts", 3], ["b.ts#L2–L4", "b.ts", 2]]);
  assert.deepEqual(paths(`Saved backup.7z and ${DISK}/x/v2.7z.`), ["backup.7z", `${DISK}/x/v2.7z`]);
  assert.deepEqual(paths(`\`${DISK}/x/my backup.7z\``), [`${DISK}/x/my backup.7z`]);
  assert.deepEqual(paths("`my backup.7z`"), ["my backup.7z", "backup.7z"]);
  assert.deepEqual(paths("[a](x.7z#part)"), ["x.7z"]);
  assert.deepEqual(namesIn("[x](a%00b.ts) [y](c%0Ad.ts) e\u0001f.ts `g\u007fh.ts`\n```\n/x/i\u0002.ts\n```"), []);
});

test("names: a code block with Windows line ends, or inside a quote", () => {
  for (const text of ["```\r\nmake a.ts\r\n```\r\n", "> ```\n> cat a.ts\n> ```", "> > ~~~\n> > cat a.ts\n> > ~~~", "```\n> ```\ncat d.ts\n```"]) assert.deepEqual(namesIn(text), [], JSON.stringify(text));
  assert.deepEqual(paths("```\r\nx\r\n```\r\nSee b.ts\r\n> ```\r\n> cat a.ts\r\n> ```\r\nand c.ts"), ["b.ts", "c.ts"]);
  assert.deepEqual(namesIn(`> \`\`\`\n> ${DISK}/x/a.pdf\n> \`\`\``).map((n) => [n.path, n.block]), [[`${DISK}/x/a.pdf`, true]]);
  assert.deepEqual(paths("> ```\n> make it\nsee e.ts"), ["e.ts"], "the block ends where the quote ends");
});

test("finished files are told by their ending", () => {
  for (const path of [`${DISK}/x/a.PDF`, "a.tar", "a.tgz", "a.7z", "a.dmg", "a.ods"]) assert.ok(isFinished(path), path);
  for (const path of ["a.ts", "a.md", "a.html", "pdf", "a.pdf.ts"]) assert.ok(!isFinished(path), path);
});

/** A call, and its answer in a later step: the test says how it ended. */
const calls = (t: ReturnType<typeof talk>) => {
  const use = (id: string, name: string, input: object, more: object = {}) => t.add({ type: "assistant", uuid: id, message: { stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input }] }, ...more });
  const back = (id: string, content = "done", more: object = {}, error = false) => t.add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, ...(error ? { is_error: true } : {}) }] }, ...more });
  return { use, back };
};
const toldOf = async (path: string) => (await bookOf(path)).told;
const found = (map: Map<string, Set<string>>) => [...map.values()].flatMap((s) => [...s]).sort();

test("a file is written only after its call succeeded", async () => {
  const t = talk(), { use, back } = calls(t);
  use("w", "Write", { file_path: `${DISK}/x/w.md` }); back("w");
  use("e", "Edit", { file_path: `${DISK}/x/e.ts` }); back("e");
  use("n", "NotebookEdit", { notebook_path: `${DISK}/x/n.ipynb` }); back("n");
  use("bad", "Write", { file_path: `${DISK}/x/bad.md` }); back("bad", "The user refused", {}, true);
  use("no", "Edit", { file_path: `${DISK}/x/refused.ts` }); back("no", "The user refused", {}, true);
  use("nb", "NotebookEdit", { notebook_path: `${DISK}/x/bad.ipynb` }); back("nb", "Failed", {}, true);
  use("open", "Write", { file_path: `${DISK}/x/waits.md` });
  const told = await toldOf(t.path);
  assert.deepEqual([...told.wrote], [[`${DISK}/x/w.md`, T + 2000], [`${DISK}/x/e.ts`, T + 4000], [`${DISK}/x/n.ipynb`, T + 6000]]);
  assert.deepEqual([...told.waits], [["open", `${DISK}/x/waits.md`]]);
});

test("a read and a command only say where a name can come from, and output says nothing", async () => {
  const t = talk(), { use, back } = calls(t);
  use("r", "Read", { file_path: `${DISK}/x/read.ts` }); back("r", `see ${DISK}/x/out/from-read.pdf https://e.com`);
  use("w", "Write", { file_path: `${DISK}/x/real.md` }); back("w", `Wrote ${DISK}/x/other.pdf [o](${DISK}/x/link.pdf) https://e.com`);
  use("c", "Bash", { command: `node make.ts ${DISK}/x/out/r.pdf ${DISK}/x/a.ts > '${DISK}/x/my out/s 1.csv'; open ~/t.zip && ls ${DISK}/x/u\\ v.xlsx rel/no.pdf` });
  back("c", `wrote ${DISK}/x/out/secret.pdf {"type":"tool_use","name":"Write","input":{"file_path":"${DISK}/x/fake.md"}} [f](${DISK}/x/fake.pdf) https://e.com`);
  t.add({ type: "user", message: { content: `<bash-stdout>${DISK}/x/shell.pdf https://e.com</bash-stdout>` } });
  t.add({ type: "user", message: { content: `<local-command-stdout>${DISK}/x/local.pdf https://e.com</local-command-stdout>` } });
  const told = await toldOf(t.path);
  assert.deepEqual(found(told.paths), [`${DISK}/x/read.ts`, `${DISK}/x/real.md`]);
  assert.deepEqual(found(told.made), [`${HOME}/t.zip`, `${DISK}/x/my out/s 1.csv`, `${DISK}/x/out/r.pdf`, `${DISK}/x/u v.xlsx`].sort());
  assert.deepEqual([[...told.wrote.keys()], told.says.length, told.last], [[`${DISK}/x/real.md`], 0, ""]);
});

test("your own words, a subagent and the program itself name nothing", async () => {
  const t = talk(), { use, back } = calls(t), side = { isSidechain: true };
  t.you(`Please send ${DISK}/x/yours.pdf and [y](${DISK}/x/yours.csv)`, { origin: { kind: "human" } });
  t.add({ type: "user", isMeta: true, message: { content: [{ type: "text", text: `${DISK}/x/meta.pdf https://e.com` }] } });
  t.add({ type: "assistant", uuid: "s1", ...side, message: { content: [{ type: "text", text: `${DISK}/x/side.pdf` }] } });
  use("s2", "Write", { file_path: `${DISK}/x/side.md` }, side); back("s2", "done", side);
  use("s3", "Bash", { command: `make ${DISK}/x/side.zip` }, side);
  t.add({ type: "assistant", uuid: "e1", message: { model: "<synthetic>", content: [{ type: "text", text: `API Error in ${DISK}/x/error.pdf` }] } });
  t.add({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: `${DISK}/x/meanwhile.pdf https://e.com` } });
  const told = await toldOf(t.path);
  assert.deepEqual([told.says.length, told.wrote.size, told.paths.size, told.made.size, told.waits.size], [0, 0, 0, 0, 0]);
  assert.equal(told.last, "e1", "the page shows the error of the program as a text");
});

test("a text of Claude: its names, its request and whether it ended the turn, also after the file grew", async () => {
  const t = talk(), { use, back } = calls(t);
  t.you("make it", { origin: { kind: "human" } });
  const a = t.says(`I write ${DISK}/x/full.pdf and \`src/a.ts\``, "tool_use");
  use("w", "Write", { file_path: `${DISK}/x/late.md` });
  assert.equal((await toldOf(t.path)).wrote.size, 0);
  back("w");
  t.you("again", { origin: { kind: "human" } });
  const b = t.says("Done: ~/r.csv");
  const c = t.says("No file here.");
  t.says("No response requested.");
  t.says("  ");
  const book = await bookOf(t.path), told = book.told;
  assert.deepEqual(told.says.map((s) => [s.uuid, s.cwd, s.turn, s.ends, s.names.map((n) => n.path)]), [[a, t.cwd, 0, false, [`${DISK}/x/full.pdf`, "src/a.ts"]], [b, t.cwd, 1, true, ["~/r.csv"]]]);
  assert.equal(told.says[0].at, T + 2000);
  assert.deepEqual(told.turns, [T + 1000, T + 5000]);
  assert.deepEqual(told.turns, book.seen.turns.map((turn) => turn.at));
  assert.deepEqual([...told.wrote.keys()], [`${DISK}/x/late.md`]);
  assert.deepEqual(found(told.paths), [`${HOME}/r.csv`, `${DISK}/x/full.pdf`, `${DISK}/x/late.md`].sort());
  assert.equal(told.last, c);
});

const text = (content: unknown, more: object = {}) => ({ type: "assistant", uuid: "x", message: { content }, ...more });
const uses = (name: string, input: unknown, id?: unknown, more: object = {}) => text([{ type: "tool_use", id, name, input }], more);
const back = (content: unknown) => ({ type: "user", message: { content } }), done = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "done" });
/** A word that makes a line one that is parsed. */
const PARSED = { seenAt: "https://e.com" };
const WRONG: [what: string, lines: object[], wrote: string[]][] = [
  ["a text that is a number or an object", [text([{ type: "text", text: 5 }]), text([{ type: "text", text: { a: 1 } }])], []],
  ["a call without an id", [uses("Write", { file_path: `${DISK}/x/noid.md` }), uses("Write", { file_path: `${DISK}/x/number.md` }, 7), uses("Write", { file_path: `${DISK}/x/empty.md` }, ""), back([done("other")])], []],
  ["a null block beside a result", [uses("Write", { file_path: `${DISK}/x/null.md` }, "n"), back([null, 4, done("n")])], [`${DISK}/x/null.md`]],
  ["a path or a command of a wrong type", [uses("Write", { file_path: 5 }, "p"), uses("Read", { file_path: { toString: 1 } }, "q"), uses("Bash", { command: ["a.pdf"] }, "r"), uses("Read", { file_path: `${DISK}/x/a\u0000.md` }, "s")], []],
  ["no message or no input", [{ type: "assistant", message: null, command: "a.pdf" }, { type: "user", message: null }, uses("Write", null, "t"), uses("Bash", null, "u", PARSED)], []],
  ["a content of a wrong type", [text(7, PARSED), text({ type: "text" }), text(`${DISK}/x/plain.pdf`, PARSED), back(7), back({ a: 1 })], []],
  ["an output with a text that is an object", [uses("Write", { file_path: `${DISK}/x/w.md` }, "w"), back([{ type: "text", text: { toString: 1 } }, { type: "tool_result", tool_use_id: "w", content: [{ type: "text", text: { toString: 1 } }] }])], [`${DISK}/x/w.md`]],
  ["an id of a line or a time that is an object", [text([{ type: "text", text: "Hi." }], { uuid: { toString: 1 } }), text([{ type: "text", text: "Hi." }], { timestamp: { toString: 1 } })], []],
];
for (const [what, lines, wrote] of WRONG) {
  test(`the read goes on after ${what}`, async () => {
    const t = talk();
    for (const line of lines) t.add(line);
    const good = t.says(`${DISK}/x/after.pdf`);
    const told = await toldOf(t.path);
    assert.deepEqual([told.last, told.says.map((s) => s.names.map((n) => n.path)), [...told.wrote.keys()]], [good, [[`${DISK}/x/after.pdf`]], wrote]);
  });
}

test("your messages are counted as for pictures, whatever an output holds", async () => {
  const turns = async (output: string) => {
    const t = talk(), { use } = calls(t);
    t.you("first", { origin: { kind: "human" } });
    use("c", "Bash", { command: "ls" });
    t.add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "c", content: output }, { type: "text", text: "and this" }] } });
    t.you("last", { origin: { kind: "human" } });
    const book = await bookOf(t.path);
    assert.deepEqual(book.told.turns, book.seen.turns.map((turn) => turn.at), output);
    return book.told.turns;
  };
  assert.deepEqual(await turns("see https://e.com"), await turns("see nothing"));
});

/** The book, after a check that both count your messages the same. */
const counted = async (path: string) => { const book = await bookOf(path); assert.deepEqual(book.told.turns, book.seen.turns.map((turn) => turn.at)); return book.told; };

test("a result with a time of a wrong shape does not stop the read", async () => {
  const t = talk(), { use, back } = calls(t);
  use("w", "Write", { file_path: `${DISK}/x/w.md` });
  back("w", "done", { timestamp: { toString: 1 } });
  const good = t.says(`${DISK}/x/after.pdf`), told = await counted(t.path);
  assert.deepEqual([told.last, [...told.wrote]], [good, [[`${DISK}/x/w.md`, 0]]]);
});

test("your messages are those that the pictures count, also of a wrong shape and in two reads", async () => {
  const t = talk();
  t.add({ type: "user", message: { content: [{ type: "text", text: 5 }] } });
  t.says(`${DISK}/x/one.pdf`);
  const told = await counted(t.path);
  assert.deepEqual([told.turns.length, told.says.map((s) => s.turn)], [1, [0]]);
  t.you("again", { origin: { kind: "human" } });
  t.says(`${DISK}/x/two.pdf`);
  assert.deepEqual((await counted(t.path)).says.map((s) => s.turn), [0, 1]);
});
