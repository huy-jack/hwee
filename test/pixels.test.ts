import assert from "node:assert/strict";
import { test } from "node:test";
import { sizeOf } from "../src/pixels.ts";

const of = (b: Buffer) => { const s = sizeOf(b); return s && [s.width, s.height]; };
const u16 = (n: number, little = false) => { const b = Buffer.alloc(2); if (little) b.writeUInt16LE(n); else b.writeUInt16BE(n); return b; };
const jpeg = (turn: number) => {
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), Buffer.from("MM\0\x2a\0\0\0\x08", "latin1"), u16(1), u16(0x0112), u16(3), Buffer.from([0, 0, 0, 1]), u16(turn), u16(0)]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), u16(exif.length + 2), exif, Buffer.from([0xff, 0xc4]), u16(4), Buffer.from([1, 2]), Buffer.from([0xff, 0xc2]), u16(17), Buffer.from([8]), u16(300), u16(400), Buffer.alloc(12)]);
};
const webp = (kind: string, rest: number[]) => Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBP"), Buffer.from(kind), Buffer.alloc(4), Buffer.from(rest), Buffer.alloc(8)]);

test("the size of a picture, from its first bytes", () => {
  const png = Buffer.alloc(24); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(1280, 16); png.writeUInt32BE(800, 20);
  assert.deepEqual(of(png), [1280, 800]);
  assert.deepEqual(of(Buffer.concat([Buffer.from("GIF89a"), u16(20, true), u16(10, true)])), [20, 10]);
  assert.deepEqual([of(jpeg(1)), of(jpeg(6))], [[400, 300], [300, 400]], "a photo that was held on its side");
  assert.deepEqual(of(webp("VP8X", [0, 0, 0, 0, 99, 0, 0, 49, 0, 0])), [100, 50]);
  assert.deepEqual(of(webp("VP8L", [0x2f, 99, 0x40, 12, 0])), [100, 50]);
  assert.deepEqual(of(webp("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 100, 0, 50, 0])), [100, 50]);
});
test("no size: another file, or one that is cut off", () => {
  for (const b of [Buffer.alloc(0), Buffer.from("no picture at all, only words"), Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from([0xff, 0xd8, 0xff]), jpeg(1).subarray(0, 40), Buffer.alloc(30)]) assert.equal(of(b), null);
});
