/* The width and height of a picture, from its first bytes. So the page can keep the place free before the picture comes. */
export type Pixels = { width: number; height: number };

/** A photo from a phone is often saved on its side, with a mark that says so. Every browser turns it. */
function isTurned(exif: Buffer): boolean {
  if (exif.toString("latin1", 0, 6) !== "Exif\0\0") return false;
  const t = exif.subarray(6), little = t.toString("latin1", 0, 2) === "II", two = (at: number) => (little ? t.readUInt16LE(at) : t.readUInt16BE(at)), first = little ? t.readUInt32LE(4) : t.readUInt32BE(4);
  for (let i = 0, n = two(first); i < n; i++) if (two(first + 2 + i * 12) === 0x0112) return two(first + 2 + i * 12 + 8) >= 5;
  return false;
}
function jpeg(b: Buffer): Pixels | null {
  let turned = false;
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return null;
    const kind = b[at + 1];
    if (kind === 0xff) { at++; continue; } // the parts can have space between them
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) { const height = b.readUInt16BE(at + 5), width = b.readUInt16BE(at + 7); return turned ? { width: height, height: width } : { width, height }; }
    const size = b.readUInt16BE(at + 2);
    if (kind === 0xe1) try { turned ||= isTurned(b.subarray(at + 4, at + 2 + size)); } catch { /* a broken mark counts as none */ }
    at += 2 + size;
  }
  return null;
}
function webp(b: Buffer): Pixels | null {
  switch (b.toString("latin1", 12, 16)) {
    case "VP8X": return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    case "VP8L": { const bits = b.readUInt32LE(21); return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }; }
    case "VP8 ": return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  return null;
}
/** This much is enough: only a JPEG with a large preview inside needs more than the first 100 bytes. */
export const HEAD = 256_000;
/** Null: no picture, or its start does not say it. */
export function sizeOf(b: Buffer): Pixels | null {
  try {
    const found = b.readUInt32BE(0) === 0x89504e47 ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
      : b[0] === 0xff && b[1] === 0xd8 ? jpeg(b)
      : /^GIF8/.test(b.toString("latin1", 0, 4)) ? { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
      : b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" ? webp(b) : null;
    return found && found.width > 0 && found.height > 0 ? found : null;
  } catch { return null; } // shorter than its kind says
}
