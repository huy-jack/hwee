/** A zip file from a few small files. Node can press the data together, but it cannot write the file around it. The same files give the same bytes. */
import { crc32, deflateRawSync } from "node:zlib";

const DAY = 0x21; // 1 January 1980, the first day that a zip file can name
export function zip(files: { name: string; data: Uint8Array }[]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = []; let at = 0;
  for (const { name, data } of files) {
    const title = Buffer.from(name), body = deflateRawSync(data), about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0); about.writeUInt16LE(0x800, 2); about.writeUInt16LE(8, 4); about.writeUInt16LE(DAY, 8);
    about.writeUInt32LE(crc32(data), 10); about.writeUInt32LE(body.length, 14); about.writeUInt32LE(data.length, 18); about.writeUInt16LE(title.length, 22);
    const rest = Buffer.alloc(14); rest.writeUInt32LE((0o100644 << 16) >>> 0, 6); rest.writeUInt32LE(at, 10);
    list.push(Buffer.from("PK\x01\x02"), Buffer.from([20, 3]), about, rest, title);
    const head = [Buffer.from("PK\x03\x04"), about, title, body]; parts.push(...head); at += head.reduce((n, b) => n + b.length, 0);
  }
  const end = Buffer.alloc(18), size = list.reduce((n, b) => n + b.length, 0);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(size, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, ...list, Buffer.from("PK\x05\x06"), end]);
}
