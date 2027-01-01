import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { findImage, readDoc } from "../src/extras.ts";
import { findMedia, rangeOf, sendMedia, type Media } from "../src/media.ts";

const dir = mkdtempSync(join(tmpdir(), "media-"));

test("only real sound and video can be opened", async () => {
  for (const n of ["a.mp4", "b.MP3", "note.txt", "x.svg", "page.html"]) writeFileSync(join(dir, n), "x");
  symlinkSync(join(dir, "note.txt"), join(dir, "trick.mp4")); symlinkSync(join(dir, "a.mp4"), join(dir, "trick.txt"));
  const kind = async (n: string) => { const r = await findMedia(dir, n); return typeof r === "string" ? r : r.type; };
  assert.deepEqual(await Promise.all(["a.mp4", "b.MP3", "trick.mp4", "trick.txt", "note.txt", "x.svg", "page.html", "none.mp4", "."].map(kind)), ["video/mp4", "audio/mpeg", "not-media", "not-media", "not-media", "not-media", "not-media", "missing", "missing"]);
});

test("no route opens a file that can hold keys, also not through a link", async () => {
  const keys = join(dir, ".ssh"); mkdirSync(keys);
  for (const n of ["a.md", "a.png", "a.mp4"]) writeFileSync(join(keys, n), "x");
  writeFileSync(join(dir, "plain.md"), "x");
  symlinkSync(join(keys, "a.md"), join(dir, "notes.md")); symlinkSync(join(keys, "a.png"), join(dir, "photo.png")); symlinkSync(join(keys, "a.mp4"), join(dir, "clip.mp4"));
  symlinkSync(join(dir, "plain.md"), join(keys, "out.md"));
  assert.deepEqual(await Promise.all([readDoc(dir, ".ssh/a.md"), findImage(dir, ".ssh/a.png"), findMedia(dir, ".ssh/a.mp4")]), ["keys", "keys", "keys"]);
  assert.deepEqual(await Promise.all([readDoc(dir, "notes.md"), findImage(dir, "photo.png"), findMedia(dir, "clip.mp4")]), ["keys", "keys", "keys"], "the real file counts");
  assert.equal(await readDoc(dir, ".ssh/out.md"), "keys", "the name counts too");
});

test("the part that a browser asks for", () => {
  const of = (h?: string, size = 10) => { const r = rangeOf(h, size); return r && r !== "none" ? [r.from, r.to] : r; };
  assert.deepEqual(["bytes=0-1", "bytes=4-", "bytes=-3", "bytes=-99", "bytes=8-99", "bytes=9-9"].map((h) => of(h)), [[0, 1], [4, 9], [7, 9], [0, 9], [8, 9], [9, 9]]);
  assert.deepEqual(["bytes=10-", "bytes=-0"].map((h) => of(h)), ["none", "none"]); assert.equal(of("bytes=0-", 0), "none");
  assert.deepEqual([undefined, "bytes=-", "bytes=5-2", "bytes=0-1,3-4", "lines=0-1", "nonsense"].map((h) => of(h)), [null, null, null, null, null, null]);
});

test("a file goes out whole, in parts, and to save with its own name", async () => {
  const name = "giọng nói (1).mp3"; writeFileSync(join(dir, name), "0123456789"); writeFileSync(join(dir, "empty.wav"), "");
  const file = (await findMedia(dir, name)) as Media, empty = (await findMedia(dir, "empty.wav")) as Media;
  const server = createServer((req, res) => sendMedia(req, res, req.url === "/empty" ? empty : file, req.url === "/save")); await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const ask = async (path: string, headers: Record<string, string> = {}) => { const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers }); return { status: r.status, text: await r.text(), of: (n: string) => r.headers.get(n) }; };
  try {
    const all = await ask("/"); assert.deepEqual([all.status, all.text, all.of("content-type"), all.of("content-length"), all.of("accept-ranges"), all.of("content-disposition"), all.of("cache-control")], [200, "0123456789", "audio/mpeg", "10", "bytes", null, "private, max-age=600"]);
    const part = await ask("/", { range: "bytes=2-4" }); assert.deepEqual([part.status, part.text, part.of("content-range"), part.of("content-length"), part.of("cache-control")], [206, "234", "bytes 2-4/10", "3", "private, max-age=600"]);
    const past = await ask("/", { range: "bytes=10-" }); assert.deepEqual([past.status, past.of("content-range")], [416, "bytes */10"]);
    assert.equal((await ask("/", { range: "bytes=2-4", "if-range": all.of("etag")! })).status, 206); assert.equal((await ask("/", { range: "bytes=2-4", "if-range": '"old"' })).text, "0123456789", "the file changed, so all of it again");
    const save = await ask("/save"); assert.equal(save.of("content-disposition"), "attachment; filename*=UTF-8''gi%E1%BB%8Dng%20n%C3%B3i%20%281%29.mp3");
    assert.deepEqual([(await ask("/empty")).status, (await ask("/empty")).text], [200, ""]);
  } finally { server.close(); server.closeAllConnections(); }
});
