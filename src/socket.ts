import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { DIR, PORT, RUN } from "./paths.ts";

/** Linux cuts a longer address of a socket (107 letters, 103 on a Mac), and then nothing connects. A long home folder gets a short place that is private too. */
export function socketAt(dir: string, port: number, run = RUN, name = "host"): string {
  const path = join(dir, `${name}-${port}.sock`);
  return Buffer.byteLength(path) <= 100 || !run ? path : join(run, `hwee-${createHash("sha256").update(path).digest("hex").slice(0, 12)}.sock`);
}
/** The page service talks to the session service over this file: plain HTTP. Only you can open it, so it has no login of its own. */
export const SOCKET = socketAt(DIR, PORT);
/** The same for the service that holds your terminals. */
export const TERM_SOCKET = socketAt(DIR, PORT, RUN, "term");
/** Refuses when another one runs: two of them would do the same work. `first` runs before anybody can connect. */
export async function holdSocket(server: Server, path: string, what: string, first: () => Promise<void>): Promise<void> {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const answers = await new Promise<boolean>((done, fail) => {
    const probe = connect(path, () => { probe.destroy(); done(true); });
    probe.on("error", (e: NodeJS.ErrnoException) => (e.code === "ENOENT" || e.code === "ECONNREFUSED" ? done(false) : fail(e)));
  });
  if (answers) throw new Error(`Another ${what} service already runs on ${path}.`);
  rmSync(path, { force: true }); // left by one that crashed
  await first();
  const mask = process.umask(0o177);
  try { await new Promise<void>((done, fail) => server.once("error", fail).listen(path, done)); } finally { process.umask(mask); }
  chmodSync(path, 0o600);
}
/** Goes up when a new page service can no longer work with an old session service. */
export const LINK = "1";
