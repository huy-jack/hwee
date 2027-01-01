import { fork } from "node:child_process";
import { lstat, readdir, readlink, rename, rm } from "node:fs/promises";
import { join, realpath, WINDOWS } from "./path.ts";
import { endControl, isShown, sharedBrowsers, VIEW_ENV, type Shared, type ToView } from "./browser.ts";
import { HttpError } from "./http.ts";
import { openSessions, shutBrowser, unshutBrowser } from "./link.ts";
import { OWN_NAME, PROFILES } from "./own.ts";
import { EXT } from "./paths.ts";

/*
 * Closes the browsers of sessions and deletes their profiles. It deletes only a folder in PROFILES with a name
 * that this app or Playwright gives, never a path that came from somewhere else.
 */
const DAY_MS = 86_400_000;
/** An open Chrome takes about 400 MB. */
export const QUIET_MS = 30 * 60_000;
export const KEEP_DAYS = 30;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- profiles ---------- */
const PLAYWRIGHT_NAME = /^mcp-[a-z][a-z-]*-[0-9a-f]{7}$/, GONE = /^gone-[\w-]+$/;
const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
/** The browser folders in one profile folder: ours has one for each Playwright server. */
const parts = async (dir: string, name: string): Promise<string[]> => (OWN_NAME.test(name) ? (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => join(dir, e.name)) : [dir]);
/** Chrome keeps a link here while it runs: the name of the computer and its process. A link that cannot be read counts as in use. */
async function inUse(dir: string): Promise<boolean> {
  if (WINDOWS) return lstat(join(dir, "lockfile")).then(() => true, (e: NodeJS.ErrnoException) => e.code !== "ENOENT"); // there Windows itself deletes this file when Chrome ends, also after a crash
  const to = await readlink(join(dir, "SingletonLock")).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : "?"));
  if (to === null) return false;
  const pid = Number(to.match(/-(\d+)$/)?.[1]);
  return !(pid > 0) || isAlive(pid);
}
/** Chrome writes deep in its folders, so the time of the folder itself says little. */
async function lastUse(dir: string): Promise<number> {
  const look = [dir, join(dir, "Default"), join(dir, "Default", "Network")], names = (await Promise.all(look.map(async (d) => (await readdir(d).catch(() => [])).map((n) => join(d, n))))).flat();
  return Math.max(...(await Promise.all([dir, ...names].map((p) => lstat(p).then((s) => s.mtimeMs, () => 0)))));
}
/** Renamed first, so a browser never starts on half a profile. */
async function remove(name: string, root: string): Promise<void> {
  const from = join(root, name), to = join(root, `gone-${name}`);
  await rm(to, { recursive: true, force: true }); await rename(from, to); await rm(to, { recursive: true, force: true });
}
export const hasProfile = (name: string, root = PROFILES): Promise<boolean> => (OWN_NAME.test(name) ? lstat(join(root, name)).then((s) => s.isDirectory(), () => false) : Promise.resolve(false));
export async function deleteProfile(name: string, root = PROFILES): Promise<void> {
  if (!(await hasProfile(name, root))) return;
  const dir = join(root, name);
  if ((await realpath(dir)) !== join(await realpath(root), name)) throw new HttpError(409, "This profile is not where it should be. Nothing was deleted.");
  for (const end = Date.now() + 8_000; ; await pause(200)) { // the last files of a browser that closed a moment ago
    if (!(await Promise.all((await parts(dir, name)).map(inUse))).includes(true)) break;
    if (Date.now() > end) throw new HttpError(409, "The browser did not close completely, so its logins are still there. Try again.");
  }
  await remove(name, root);
}
/** `keep`: the browsers of the open sessions. Returns what it deleted. */
export async function sweepProfiles(keep: Set<string>, root = PROFILES, now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || keep.has(e.name)) continue; // a link is no directory here
    try {
      if (GONE.test(e.name)) { await rm(join(root, e.name), { recursive: true, force: true }); continue; } // cut off in the middle, the last time
      if (!OWN_NAME.test(e.name) && !PLAYWRIGHT_NAME.test(e.name)) continue;
      const dir = join(root, e.name), all = await parts(dir, e.name);
      if ((await Promise.all(all.map(inUse))).includes(true)) continue;
      if (now - Math.max(...(await Promise.all([dir, ...all].map(lastUse)))) <= KEEP_DAYS * DAY_MS) continue;
      await remove(e.name, root); out.push(e.name);
    } catch (x) { console.error(`Browser profile ${e.name} was not deleted: ${(x as Error).message}`); }
  }
  return out;
}

/* ---------- closing ---------- */
/** In a process of its own, as each open panel: Playwright of that same server. */
function endBrowsers(browsers: Shared[]): Promise<void> {
  return new Promise((done) => {
    const child = fork(join(import.meta.dirname, `browser-view${EXT}`), [], { env: VIEW_ENV(), execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"] }), timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
    child.on("error", () => done()); child.on("exit", () => { clearTimeout(timer); done(); });
    child.send({ type: "end", browsers } satisfies ToView);
  });
}
/** Closes the browsers of one session. `quiet`: only when nobody used them for that long. `then` runs while Claude still waits. False when it stays open. */
export async function closeBrowser(name: string, { quiet, then }: { quiet?: number; then?: () => Promise<void> } = {}): Promise<boolean> {
  const all = await sharedBrowsers(new Set([name])), mine = all.filter((b) => !b.remote);
  if (!mine.length && !then) { if (quiet !== undefined) return false; throw new HttpError(409, all.length ? "This is Chrome on your own computer. Close it there." : "This browser is closed already."); }
  let gone = false;
  try {
    for (const end = Date.now() + 3_000; !(await shutBrowser(name, quiet)).ready; await pause(300)) {
      if (quiet !== undefined) return false;
      if (Date.now() > end) throw new HttpError(409, "Claude works in the browser now. Press Stop first, then close it.");
    }
    if (mine.length) await endBrowsers(mine);
    for (const end = Date.now() + 5_000; (await sharedBrowsers(new Set([name]))).some((b) => !b.remote); await pause(200)) if (Date.now() > end) throw new HttpError(504, "The browser did not close. Try again.");
    gone = all.length === mine.length;
    if (gone) endControl(name);
    await then?.();
    return true;
  } finally { await unshutBrowser(name, gone).catch(() => {}); }
}
export const clearLogins = (name: string): Promise<boolean> => closeBrowser(name, { then: () => deleteProfile(name) });

/** Each minute. Never while you have control, while Claude waits for you, or while a panel shows it. */
export async function closeQuiet(quiet = QUIET_MS): Promise<void> {
  for (const s of (await openSessions()).sessions) if (s.browser && s.used && Date.now() - s.used >= quiet && !isShown(s.browser)) await closeBrowser(s.browser, { quiet }).catch((e: Error) => console.error(`Unused browser: ${e.message}`));
}
export async function sweepUnused(): Promise<void> {
  const open = await openSessions(); // without this list nothing is deleted
  const gone = await sweepProfiles(new Set(open.sessions.flatMap((s) => s.browser ?? [])));
  if (gone.length) console.log(`Deleted ${gone.length} browser profiles that nobody used for ${KEEP_DAYS} days.`);
}
