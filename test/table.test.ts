import assert from "node:assert/strict";
import { test } from "node:test";
import { rowsOf, signOf, tableOf } from "../web/src/table.ts";

const rows = (text: string, sign: "," | "\t" | ";" = ",") => rowsOf(text, sign, 1000).rows;

test("table: what is in quotes is one cell, also with a comma, a line end or a quote in it", () => {
  assert.deepEqual(rows('name,note\n"Lee, Anna","two\nlines"\nBo,"says ""hi"""\n'), [["name", "note"], ["Lee, Anna", "two\nlines"], ["Bo", 'says "hi"']]);
  assert.deepEqual(rows('"",x\n"""",y'), [["", "x"], ['"', "y"]]);
  assert.deepEqual(rows('"a"b,c'), [["ab", "c"]], "what stands behind the second quote stays");
  assert.deepEqual(rows('pipe 5",x\n6",y'), [['pipe 5"', "x"], ['6"', "y"]], "a quote inside a cell is only a sign");
});
test("table: a quote without an end does not take the rest of the file", () => {
  assert.deepEqual(rows('a,"b\nc,""d\ne,f'), [["a", '"b'], ["c", '""d'], ["e", "f"]]);
});
test("table: line ends of Windows, a mark at the start, an empty last line", () => {
  assert.deepEqual(rows('\uFEFFa,b\r\n"c\r\nd",e\r\n'), [["a", "b"], ["c\r\nd", "e"]]);
  assert.deepEqual(rows('\uFEFF"a,b",c'), [["a,b", "c"]]);
  assert.deepEqual(rows("a\n\nb\n"), [["a"], [""], ["b"]], "an empty line in the middle is a row");
  assert.deepEqual(rows(""), []);
});
test("table: rows of unequal length stay as they are", () => {
  assert.deepEqual(rows("a,b,c\n1\n1,2,3,4\n,,"), [["a", "b", "c"], ["1"], ["1", "2", "3", "4"], ["", "", ""]]);
  assert.deepEqual(rows("a,b\tc", "\t"), [["a,b", "c"]]);
});
test("table: the sign between two cells comes from the name and the first line", () => {
  assert.equal(signOf("/x/a.csv", "a,b;c,d\n1;2;3;4"), ","); assert.equal(signOf("/x/a.csv", "a;b;c,d\n1,2,3,4,5"), ";");
  assert.equal(signOf("/x/a.csv", '"a,b,c";d\n'), ";", "a comma in quotes does not count"); assert.equal(signOf("/x/a.TSV", "a,b,c"), "\t"); assert.equal(signOf("/x/a.csv", ""), ",");
});
test("table: only the first rows, and it says that there are more", () => {
  const text = (n: number) => "a,b\n".repeat(n);
  const cut = rowsOf(text(1001), ",", 1000); assert.equal(cut.rows.length, 1000); assert.equal(cut.more, true);
  const all = rowsOf(text(1000), ",", 1000); assert.equal(all.rows.length, 1000); assert.equal(all.more, false);
});
test("table: at most 50,000 cells, in whole rows, or a phone would freeze", () => {
  const wide = `${"1,".repeat(499)}1\n`, fits = tableOf("/x/a.csv", wide.repeat(100))!, cut = tableOf("/x/a.csv", wide.repeat(101))!;
  assert.deepEqual([fits.rows.length, fits.more, fits.rows[99].length], [100, false, 500]); assert.deepEqual([cut.rows.length, cut.more], [100, true]);
  const unequal = tableOf("/x/a.csv", `a\n${",".repeat(49_998)}\nb\n`)!; assert.deepEqual([unequal.rows.map((r) => r.length), unequal.more], [[1, 49_999], true], "the cells of all rows count, not the widest row");
});
test("table: null when not even the first row fits, or when there is no row", () => {
  assert.equal(tableOf("/x/a.csv", ",".repeat(50_000)), null); assert.equal(tableOf("/x/a.csv", ",".repeat(49_999))!.rows[0].length, 50_000);
  assert.equal(tableOf("/x/a.csv", ""), null); assert.equal(tableOf("/x/a.csv", "\uFEFF"), null);
});
test("table: at most 1,000 rows, with the sign that the name and the first line give", () => {
  const long = tableOf("/x/a.tsv", "a,b\tc\n".repeat(1001))!; assert.deepEqual([long.rows.length, long.more, long.rows[0]], [1000, true, ["a,b", "c"]]);
});
test("table: an awkward text of 1 MB is read fast", () => {
  for (const part of ['"', '"a', '",', '"\n', '"",""\n', 'a""', ",", "\r", "\n"]) { const text = part.repeat(1_000_000 / part.length), from = performance.now(); signOf("/x/a.csv", text); rowsOf(text, ",", 1_000_000); assert.ok(performance.now() - from < 5_000, `${JSON.stringify(part)} took ${Math.round(performance.now() - from)} ms`); }
});
