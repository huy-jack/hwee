import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "../src/path.ts";
import { test } from "node:test";
import { dir } from "../scripts/made-up-talk.ts";
import type { Opened } from "../src/files.ts";
import { textOf, type FileText } from "../src/filetext.ts";

let n = 0;
const make = (content: string | Buffer) => { const path = join(dir, `text-${n++}`); writeFileSync(path, content); return path; };
/** `then`: between the opening and the reading. `reads`: where each read starts and how much it asks for. */
const read = async (path: string, line = 0, then?: () => void, reads?: [number, number][]): Promise<FileText> => {
  const handle = await open(path), s = await handle.stat();
  const watched = new Proxy(handle, { get: (h, key) => (key === "read" ? (b: Buffer, at: number, length: number, from: number) => { reads?.push([from, length]); return h.read(b, at, length, from); } : Reflect.get(h, key)) });
  const file: Opened = { handle: watched, path, size: s.size, changed: s.mtimeMs };
  then?.();
  try { return await textOf(file, line); } finally { await handle.close(); }
};
/** Line `i` of a file of lines of 10 bytes. */
const row = (i: number) => `${String(i).padStart(9, "0")}\n`, rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => row(from + i)).join("");
const bytes = (s: string | null) => Buffer.byteLength(s ?? "");

test("a file up to 1,000,000 bytes comes whole, with its name, size and time", async () => {
  const all = rows(1, 100_000), path = make(all), got = await read(path);
  assert.deepEqual(got, { path, size: 1_000_000, changed: got.changed, text: all, first: 1, end: null, before: 0, left: 0, line: 0 }); assert.ok(got.changed > 0);
});

test("a longer file comes as its start and its end, each cut at a line", async () => {
  const all = `${rows(1, 100_000)}x`, got = await read(make(all));
  assert.deepEqual([got.text, got.first, got.end, got.before, got.left, got.line], [rows(1, 50_000), 1, `${rows(50_002, 100_000)}x`, 0, 10, 0]);
});

test("no letter of two or more bytes is cut in half", async () => {
  for (const letter of ["é", "€", "𝄞"]) for (const shift of ["", "a", "ab", "abc"]) {
    const all = shift + letter.repeat(Math.ceil(1_200_000 / Buffer.byteLength(letter))), got = await read(make(all));
    assert.ok(got.text && got.end && all.startsWith(got.text) && all.endsWith(got.end), `${letter} ${shift}`);
    assert.equal(bytes(got.text) + got.left + bytes(got.end), Buffer.byteLength(all));
    assert.ok(bytes(got.text) > 499_990 && bytes(got.end) > 499_990);
  }
});

test("one line of 3 MB gives two parts, also with a line end at its end or a short line before it", async () => {
  for (const [before, after] of [["", ""], ["", "\n"], ["// made up\n", "\n"]]) {
    const all = before + "y".repeat(3_000_000) + after, got = await read(make(all), 1);
    assert.ok(got.text && got.end && all.startsWith(got.text) && all.endsWith(got.end));
    assert.deepEqual([got.text.length, got.end.length, got.left, got.line], [500_000, 500_000, all.length - 1_000_000, 1]);
  }
});

test("a named line that is left out shows with about 500,000 bytes around it", async () => {
  const path = make(rows(1, 300_000)), got = await read(path, 150_000);
  assert.deepEqual([got.first, got.line, got.text, got.end], [125_000, 150_000, rows(125_000, 174_999), rows(250_001, 300_000)]);
  assert.deepEqual([got.before, got.left], [1_249_990, 750_010]);
});

test("a named line in the start changes nothing in the two parts", async () => {
  const path = make(rows(1, 300_000)), got = await read(path, 40_000);
  assert.deepEqual([got.first, got.line, got.text, got.end], [1, 40_000, rows(1, 50_000), rows(250_001, 300_000)]);
});

test("a named line near the end has a number too, and an end that touches the text is part of it", async () => {
  const path = make(rows(1, 300_000));
  for (const [asked, line, first] of [[260_000, 260_000, 235_000], [290_000, 290_000, 250_001], [300_000, 300_000, 250_001], [999_999_999, 300_000, 250_001]]) {
    const got = await read(path, asked);
    assert.deepEqual([got.first, got.line, got.text, got.end, got.before, got.left], [first, line, rows(first, 300_000), null, (first - 1) * 10, 0], String(asked));
  }
  // The end starts before the named line, and goes on behind the text: all that is left out is before the text.
  const got = await read(make(`${rows(1, 100_000)}0123456789`), 50_001);
  assert.deepEqual([got.first, got.line, got.text, got.end, got.before, got.left], [25_001, 50_001, `${rows(25_001, 100_000)}0123456789`, null, 250_000, 0]);
});

test("the text never starts with almost nothing because a long line is before the named one", async () => {
  const all = `${rows(1, 1_000)}${"y".repeat(1_500_000)}\nlast\n`, got = await read(make(all), 1_002);
  assert.deepEqual([got.first, got.line, got.text, got.end, got.before, got.left], [1_001, 1_002, `${"y".repeat(499_994)}\nlast\n`, null, all.length - 500_000, 0]);
});

test("a named line that goes past the part is cut, and no letter of it is cut", async () => {
  const all = `${rows(1, 100_000)}a${"é".repeat(600_000)}\n${rows(1, 100_000)}`, got = await read(make(all), 100_001);
  assert.deepEqual([got.first, got.line, got.text], [75_001, 100_001, `${rows(75_001, 100_000)}a${"é".repeat(124_999)}`]);
  assert.equal(got.before + bytes(got.text) + got.left + bytes(got.end), Buffer.byteLength(all));
  // After a long line, the named one starts the text.
  const after = await read(make(`${"y".repeat(1_200_000)}\nhere\n${"z".repeat(1_200_000)}`), 2);
  assert.deepEqual([after.first, after.line, after.text?.slice(0, 6)], [2, 2, "here\nz"]);
});

test("a line past the end of a short file gives the last line, and a line end at the end starts none", async () => {
  for (const [text, last] of [["a\nb", 2], ["a\nb\n", 2], ["a\n\n", 2], ["a", 1], ["", 0]] as const) {
    const got = await read(make(text), 50);
    assert.deepEqual([got.text, got.first, got.end, got.before, got.left, got.line], [text, 1, null, 0, 0, last], JSON.stringify(text));
  }
  assert.equal((await read(make("a\nb\n"), 1)).line, 1);
});

test("a line is searched in the first 100,000,000 bytes only, in steps of 4,000,000", async () => {
  // Text at the two ends and around the limit. Between are holes, so the disk holds only the text.
  const path = make(rows(1, 60_000)), handle = await open(path, "r+");
  await handle.write(`\n${rows(1, 60_000)}`, 99_699_999); await handle.write(rows(1, 60_000), 100_700_000); await handle.close();
  try {
    const reads: [number, number][] = [], got = await read(path, 90_002, undefined, reads); // it starts at byte 100,000,000, the first one that is not searched
    assert.deepEqual([got.line, got.first, got.text, got.end], ["far", 1, rows(1, 50_000), rows(10_001, 60_000)]);
    const search = reads.filter(([from, length]) => length > 500_001 || (from > 0 && from < got.size - 500_001));
    assert.ok(search.length === 25 && search.every(([from, length]) => length <= 4_000_000 && from + length <= 100_000_000), JSON.stringify(search.slice(-3)));
    const last = await read(path, 90_001); // it starts at 99,999,990
    assert.equal(last.line, 90_001); assert.ok(last.text?.includes(row(30_000)));
  } finally { unlinkSync(path); }
});

test("UTF-16 with its mark is text, little and big, and only up to 1,000,000 bytes", async () => {
  const little = Buffer.from("\ufeffmột\nhai\n", "utf16le"), big = Buffer.from(little).swap16();
  for (const content of [little, big]) { const got = await read(make(content), 9); assert.deepEqual([got.text, got.first, got.line, got.left], ["một\nhai\n", 1, 2, 0]); }
  const long = Buffer.from(`\ufeff${"a".repeat(500_000)}`, "utf16le"), got = await read(make(long), 3);
  assert.deepEqual([long.length > 1_000_000, got.text, got.first, got.end, got.left, got.line], [true, null, 1, null, 0, 0]);
});

test("a zero byte and wrong UTF-8 give no text", async () => {
  const wrong = [Buffer.from("a\0b"), Buffer.from([0x61, 0xff, 0x62]), Buffer.from([0x61, 0xc3, 0x62]), Buffer.alloc(100, 0x80), Buffer.from([0xff, 0xfe, 0, 0xdc]), Buffer.from([0xff, 0xfe, 0x3d, 0xd8, 0x61, 0]), Buffer.from([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0]),
    Buffer.concat([Buffer.alloc(1), Buffer.alloc(1_200_000, "a")]), Buffer.concat([Buffer.alloc(1_200_000, "a"), Buffer.alloc(1)]), Buffer.alloc(1_200_000, 0x80)];
  for (const [i, content] of wrong.entries()) { const got = await read(make(content), 1); assert.deepEqual([got.text, got.end, got.left, got.line], [null, null, 0, 0], String(i)); }
  // A long file that is no text is not searched.
  const reads: [number, number][] = [];
  await read(make(Buffer.alloc(9_000_000)), 5, undefined, reads);
  assert.ok(reads.length && reads.every(([, length]) => length <= 500_001), JSON.stringify(reads));
  // Only what is shown is looked at.
  const middle = await read(make(Buffer.concat([Buffer.from(rows(1, 100_000)), Buffer.alloc(1), Buffer.from(rows(1, 100_000))])));
  assert.equal(middle.text, rows(1, 50_000));
});

test("a letter that is half written at the very end is left out, and other wrong bytes are not", async () => {
  for (const letter of ["é", "€", "𝄞"]) for (let kept = 1; kept < Buffer.byteLength(letter); kept++) {
    const half = Buffer.from(letter).subarray(0, kept), short = await read(make(Buffer.concat([Buffer.from("a\n"), half])), 9);
    assert.deepEqual([short.text, short.line], ["a\n", 1], `${letter} ${kept}`);
    const path = make(Buffer.concat([Buffer.from(rows(1, 300_000)), half]));
    const long = await read(path);
    assert.deepEqual([long.text, long.end], [rows(1, 50_000), rows(250_002, 300_000)], `${letter} ${kept}`);
    const last = await read(path, 999_999);
    assert.deepEqual([last.line, last.text?.slice(-10), last.end], [300_000, row(300_000), null], `${letter} ${kept}`);
  }
  // No letter starts like these.
  for (const wrong of [[0xc0], [0xf5], [0xe0, 0x80], [0xed, 0xa0], [0xf0, 0x80], [0xf4, 0x90], [0xe2, 0x41]]) assert.equal((await read(make(Buffer.from([0x61, ...wrong])))).text, null, JSON.stringify(wrong));
  // UTF-16: half of a unit, and half of a letter of two units.
  const little = Buffer.from("\ufeffa𝄞", "utf16le"), big = Buffer.from(little).swap16();
  for (const content of [little, big]) for (const cut of [1, 2, 3]) assert.equal((await read(make(content.subarray(0, content.length - cut)))).text, "a", `${content[0]} ${cut}`);
});

test("wrong bytes near the named line: the file opens as it does without a line", async () => {
  for (const wrong of [0xff, 0]) {
    const content = Buffer.from(rows(1, 300_000)); content[1_499_990] = wrong;
    const path = make(content), plain = await read(path);
    assert.equal(plain.text, rows(1, 50_000));
    assert.deepEqual(await read(path, 150_000), { ...plain, line: 0 });
  }
});

test("a file that got a little shorter never shows a line twice", async () => {
  const path = make(rows(1, 300_000)), got = await read(path, 260_000, () => truncateSync(path, 2_999_000));
  assert.deepEqual([got.first, got.text, got.end, got.before, got.left], [235_000, rows(235_000, 299_900), null, 2_349_990, 0]);
});

test("a file that got shorter after the opening gives what is left of it", async () => {
  for (const [size, line] of [[100, 0], [700_000, 250_000], [0, 3]]) {
    const path = make(rows(1, 300_000)), got = await read(path, line, () => truncateSync(path, size));
    assert.ok(got.left >= 0 && bytes(got.text) + bytes(got.end) <= size && got.size === 3_000_000, JSON.stringify([size, got.left, got.line]));
    if (size === 700_000) assert.equal(got.line, 70_000, "the last line that is still there");
  }
});

/* Errors of one byte hide at the cuts. So many made-up files, each against the same rules in their simplest form. */
test("300 made-up files and lines, each as the rules say", async () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
  const PART = 500_000, LETTERS = ["a", "é", "€", "𝄞"];
  for (let f = 0; f < 30; f++) {
    // Short lines, and in some files a few very long ones.
    const size = 1_000_001 + random(1_200_000), long = f % 3, lines: string[] = [];
    for (let total = 0; total < size;) { const letter = LETTERS[random(4)], line = letter.repeat(long && !random(long === 1 ? 4_000 : 400) ? random(300_000) : random(80)); lines.push(line); total += Buffer.byteLength(line) + 1; }
    const whole = Buffer.from(lines.join("\n") + (f % 2 ? "\n" : "")), half = f % 5 ? Buffer.alloc(0) : Buffer.from("€").subarray(0, 1 + random(2));
    const all = Buffer.concat([whole, half]), end = whole.length, lineEnds: number[] = [];
    for (let i = 0; i < end; i++) if (whole[i] === 10) lineEnds.push(i);
    const starts = [0, ...lineEnds.map((i) => i + 1).filter((i) => i < end)];
    const lettersOn = (i: number) => { while ((all[i] & 0xc0) === 0x80) i++; return i; }, lettersBack = (i: number) => { while ((all[i] & 0xc0) === 0x80) i--; return i; };
    const handle = { read: async (b: Buffer, at: number, length: number, from: number) => ({ bytesRead: all.copy(b, at, from, from + length) }) } as unknown as Opened["handle"];
    const lastAt = all.length - PART - 1, nl = whole.indexOf(10, lastAt), tailAt = nl >= 0 && nl - lastAt <= PART / 2 ? nl + 1 : lettersOn(lastAt + 1);
    const cut = whole.lastIndexOf(10, PART - 1), head = cut >= PART / 2 ? cut + 1 : lettersBack(PART);
    for (let k = 0; k < 10; k++) {
      const asked = k === 0 ? 0 : k === 1 ? starts.length + 5 : 1 + random(starts.length), line = Math.min(asked, starts.length), at = starts[line - 1];
      let from = 0, stop = head;
      if (line && !lineEnds.some((i) => i >= at && i < head)) {
        const near = Math.max(0, Math.min(at - PART / 2, end - PART)), next = near && starts.find((i) => i >= near)!;
        from = next - near <= PART / 2 ? next : lettersOn(near);
        const last = whole.lastIndexOf(10, from + PART - 1);
        stop = end - from <= PART ? end : last >= Math.max(at, from + PART / 2) ? last + 1 : lettersBack(from + PART);
      }
      const joined = stop >= tailAt, got = await textOf({ handle, path: "made-up", size: all.length, changed: 1 }, asked);
      const want = { path: "made-up", size: all.length, changed: 1, text: whole.toString("utf8", from, joined ? end : stop), first: 1 + lineEnds.filter((i) => i < from).length, end: joined ? null : whole.toString("utf8", tailAt), before: from, left: joined ? 0 : tailAt - stop, line };
      // Not deepEqual on the whole: a difference in a text of 500,000 letters takes very long to print.
      for (const key of Object.keys(want) as (keyof typeof want)[]) assert.ok(got[key] === want[key], `file ${f}, line ${asked}, ${key}: ${String(got[key]).length > 40 ? `${String(got[key]).length} letters, not ${String(want[key]).length}` : `${got[key]}, not ${want[key]}`}`);
      assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort());
    }
  }
});
