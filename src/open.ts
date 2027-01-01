import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { WINDOWS } from "./path.ts";

/**
 * Opens a file to read, and never what a link leads to: that can be a file with keys. Linux and a Mac refuse a link at the opening.
 * Windows has no such flag. There it asks before and after: the name is no link, and it leads to the very file that is open now.
 */
export async function openFile(path: string): Promise<FileHandle> {
  if (!WINDOWS) return open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const no = () => Object.assign(new Error(`ELOOP: ${path} is a link, or it changed`), { code: "ELOOP" });
  const look = async () => { const s = await lstat(path, { bigint: true }); if (s.isSymbolicLink()) throw no(); return s; };
  await look();
  const handle = await open(path, constants.O_RDONLY);
  try {
    const mine = await handle.stat({ bigint: true }), there = await look();
    if (mine.dev !== there.dev || mine.ino !== there.ino) throw no();
    return handle;
  } catch (e) { await handle.close().catch(() => {}); throw e; }
}
