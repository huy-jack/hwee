import { createHash } from "node:crypto";
import { join } from "node:path";
import { DIR, PORT, RUN } from "./paths.ts";

/** Linux cuts a longer address of a socket (107 letters, 103 on a Mac), and then nothing connects. A long home folder gets a short place that is private too. */
export function socketAt(dir: string, port: number, run = RUN): string {
  const path = join(dir, `host-${port}.sock`);
  return Buffer.byteLength(path) <= 100 || !run ? path : join(run, `hwee-${createHash("sha256").update(path).digest("hex").slice(0, 12)}.sock`);
}
/** The page service talks to the session service over this file: plain HTTP. Only you can open it, so it has no login of its own. */
export const SOCKET = socketAt(DIR, PORT);
/** Goes up when a new page service can no longer work with an old session service. */
export const LINK = "1";
