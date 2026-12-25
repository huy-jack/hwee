import assert from "node:assert/strict";
import { test } from "node:test";
import { fits, languageNamed, languageOf, LANGUAGES, linesOf, looseSides, putBack, ROLES, signedLines, wholeSides, type Language, type Painted } from "../web/src/syntax.ts";

Object.assign(globalThis, { self: {} }); // the worker answers through it
const { paint } = await import("../web/src/syntax.worker.ts");
/** The parts with a colour, as "role:text". */
const said = (text: string, painted: Painted[number]) => text.split(/\r?\n/).flatMap((line, i) => { const out: string[] = []; for (let k = 0, at = 0; k < painted[i].length; at += painted[i][k], k += 2) if (painted[i][k + 1]) out.push(`${ROLES[painted[i][k + 1]]}:${line.slice(at, at + painted[i][k]).trim()}`); return out; });
const of = async (language: Language, text: string) => said(text, (await paint(language, [text]))[0]);

test("colours: the language comes from the name of the file, or from the word after ```", () => {
  assert.deepEqual(["a/b.ts", "a.TSX", "x.mjs", "Dockerfile", "a/Dockerfile.dev", "b.yml", "a.b.py", "LICENSE", "x.unknown", ".gitignore", "constructor", "a.constructor", ""].map(languageOf), ["typescript", "tsx", "jsx", "dockerfile", "dockerfile", "yaml", "python", null, null, null, null, null, null]);
  assert.deepEqual(["bash", "TS", "json", "toString", "", "text"].map(languageNamed), ["shellscript", "typescript", "json", null, null, null]);
});

test("colours: every language loads, and its parts cover each line", async () => {
  for (const l of LANGUAGES) { const text = "# a \"b\" 1\n\n  /* c */ x = 'd'\r\n<e f=\"g\">ư ệ 😀</e>\n", [lines] = await paint(l, [text]); text.split(/\r?\n/).forEach((t, i) => assert.ok(fits(lines[i], t), `${l}, line ${i + 1}`)); }
});

test("colours: words, names, types, texts, numbers and notes", async () => {
  assert.deepEqual(await of("tsx", 'const a: Item = <Row key={b.id} text="x" />; // note'), ["word:const", "type:Item", "type:Row", "name:key", "name:text", 'text:"x"', "note:// note"]);
  assert.deepEqual(await of("typescript", "return f(`a ${b} c`, 12, null);"), ["word:return", "name:f", "text:`a", "text:c`", "number:12", "number:null"]);
  assert.deepEqual(await of("json", '{ "a": "b", "c": 1 }'), ['name:"a"', 'text:"b"', 'name:"c"', "number:1"]);
  assert.deepEqual(await of("css", ".a { color: #fff; }"), ["name:.a", "name:color", "number:#fff"]);
  assert.deepEqual(await of("python", "def f(x):  # note\n    return 'a'"), ["word:def", "name:f", "note:# note", "word:return", "text:'a'"]);
  assert.deepEqual(await of("diff", "-old\n+new"), ["out:-old", "in:+new"]);
});

const FILE = ["/**", " * one", " * two", " * three", " * four", " * NEW", " * six", " */", "const a = 1;", "const b = 3;", "const c = 4;", "end();"], OLD = ["/**", " * one", " * two", " * three", " * four", " * old const", " * six", " */", "const a = 1;", "const b = 2;", "end();"];
const DIFF = "@@ -5,3 +5,3 @@\n * four\n- * old const\n+ * NEW\n * six\n@@ -9,3 +9,4 @@ const a\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n end();\n\\ No newline at end of file".replace("\n * four", "\n  * four").replace("\n * six", "\n  * six");
test("colours of a change: the change taken back gives the old file", () => {
  const lines = linesOf(DIFF), [added, removed] = wholeSides(lines, FILE.join("\n"))!;
  assert.deepEqual(removed.text.split("\n"), OLD);
  assert.equal(added.text, FILE.join("\n"));
  for (const s of [added, removed]) for (const [i, n] of s.at) assert.equal(lines[i].text, s.text.split("\n")[n]);
  assert.deepEqual([...added.at, ...removed.at].map(([i]) => i).sort((a, b) => a - b), lines.flatMap((l, i) => (l.kind === "hunk" ? [] : [i])), "each line once");
  assert.equal(wholeSides(lines, FILE.join("\r\n"))![1].text, removed.text); // the ends of the lines do not matter
});
test("colours of a change: a new file, a deleted one, lines without context, and another file", () => {
  assert.deepEqual(wholeSides(linesOf("@@ -0,0 +1,2 @@\n+a\n+b"), "a\nb\n")!.map((s) => s.at), [[[0, 0], [1, 1]]]);
  assert.deepEqual(looseSides(linesOf("@@ -1,2 +0,0 @@\n-a\n-b")), [{ text: "a\nb", at: [[0, 0], [1, 1]] }]);
  assert.deepEqual(wholeSides(linesOf("@@ -2 +1,0 @@\n-x\n@@ -4,0 +4 @@\n+y"), "a\nb\nc\ny\nd")!.map((s) => s.text), ["a\nb\nc\ny\nd", "a\nx\nb\nc"]);
  for (const other of ["", "a", FILE.slice(1).join("\n"), FILE.slice(0, 9).join("\n")]) assert.equal(wholeSides(linesOf(DIFF), other), null);
});
test("colours of a change: a line inside a long comment is a note only with the whole file", async () => {
  const lines = linesOf(DIFF), role = async (sides: ReturnType<typeof looseSides>) => putBack(lines, sides, await paint("typescript", sides.map((s) => s.text))).slice(1, 5).map((p) => p && ROLES[p[1]]);
  assert.deepEqual(await role(wholeSides(lines, FILE.join("\n"))!), ["note", "note", "note", "note"]);
  assert.notDeepEqual(await role(looseSides(lines)), ["note", "note", "note", "note"]);
});
test("colours of an edit: its own lines, and nothing for a line of another length", async () => {
  const lines = signedLines(' const a = "x";\n-old(1);\n+now(2);\n'), sides = looseSides(lines), painted = await paint("typescript", sides.map((s) => s.text));
  assert.deepEqual(putBack(lines, sides, painted).map(Boolean), [true, true, true, true]);
  lines[1] = { ...lines[1], text: "other" };
  assert.deepEqual(putBack(lines, sides, painted).map(Boolean), [true, false, true, true]);
});
