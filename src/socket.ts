import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { connect } from "node:net";
import { join, WINDOWS } from "./path.ts";
import { DIR, PORT, RUN } from "./paths.ts";

const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
/**
 * Linux cuts a longer address of a socket (107 letters, 103 on a Mac), and then nothing connects. A long home folder gets a short place that is private too.
 * Windows has named pipes and no such files. Another account there can read the list of pipes, but it cannot send anything into this one: Windows gives that
 * right only to you, to administrators and to the system. It can take the name while Hwee does not run. Then Hwee does not start, so nothing is sent to it.
 */
export function socketAt(dir: string, port: number, run = RUN, name = "host"): string {
  const path = join(dir, `${name}-${port}.sock`);
  if (WINDOWS) return `\\\\.\\pipe\\hwee-${name}-${port}-${short(path.toLowerCase())}`;
  return Buffer.byteLength(path) <= 100 || !run ? path : join(run, `hwee-${short(path)}.sock`);
}
/** The page service talks to the session service over this file: plain HTTP. Only you can open it, so it has no login of its own. */
export const SOCKET = socketAt(DIR, PORT);
/** The same for the service that holds your terminals. */
export const TERM_SOCKET = socketAt(DIR, PORT, RUN, "term");
/** A pipe of Windows goes away with its program. */
export const dropSocket = (path: string): void => { if (!WINDOWS) rmSync(path, { force: true }); };
/** Refuses when another one runs: two of them would do the same work. `first` runs before anybody can connect. */
export async function holdSocket(server: Server, path: string, what: string, first: () => Promise<void>): Promise<void> {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const answers = await new Promise<boolean>((done, fail) => {
    const probe = connect(path, () => { probe.destroy(); done(true); });
    probe.on("error", (e: NodeJS.ErrnoException) => (e.code === "ENOENT" || e.code === "ECONNREFUSED" ? done(false) : fail(e)));
  });
  const taken = () => new Error(`Another ${what} service already runs on ${path}.`);
  if (answers) throw taken();
  dropSocket(path); // left by one that crashed
  await first();
  const open = () => new Promise<void>((done, fail) => server.once("error", (e: NodeJS.ErrnoException) => fail(e.code === "EADDRINUSE" ? taken() : e)).listen(path, done));
  if (WINDOWS) return open();
  const mask = process.umask(0o177);
  try { await open(); } finally { process.umask(mask); }
  chmodSync(path, 0o600);
}
/** Goes up when a new page service can no longer work with an old session service. */
export const LINK = "1";
