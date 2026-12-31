import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { zip } from "../scripts/zip.ts";

/** Reads it as an unzip program does: from the list at the end. */
function unzip(all: Buffer): { name: string; data: Buffer }[] {
  const end = all.length - 22; assert.equal(all.readUInt32LE(end), 0x06054b50); let at = all.readUInt32LE(end + 16); assert.equal(at + all.readUInt32LE(end + 12), end);
  return Array.from({ length: all.readUInt16LE(end + 10) }, () => {
    assert.equal(all.readUInt32LE(at), 0x02014b50); const size = all.readUInt32LE(at + 20), long = all.readUInt16LE(at + 28), from = all.readUInt32LE(at + 42), name = all.toString("utf8", at + 46, at + 46 + long);
    assert.equal(all.readUInt32LE(from), 0x04034b50); assert.equal(all.toString("utf8", from + 30, from + 30 + long), name);
    const data = inflateRawSync(all.subarray(from + 30 + long, from + 30 + long + size)); assert.equal(crc32(data), all.readUInt32LE(at + 16)); assert.equal(data.length, all.readUInt32LE(at + 24)); at += 46 + long; return { name, data };
  });
}
test("a zip file gives its files back, and the same files give the same bytes", () => {
  const files = [{ name: "folder/manifest.json", data: Buffer.from('{"a":1}') }, { name: "folder/icons/ü.png", data: randomBytes(5_000) }, { name: "folder/empty", data: Buffer.alloc(0) }];
  assert.deepEqual(unzip(zip(files)), files); assert.deepEqual(zip(files), zip(files)); assert.deepEqual(unzip(zip([])), []);
});
