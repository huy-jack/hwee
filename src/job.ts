import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, lstatSync, mkdirSync, rmSync, statfsSync } from "node:fs";
import { delimiter, dirname, join, WINDOWS } from "./path.ts";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { BUILD } from "./part.ts";
import { HOME } from "./paths.ts";
import { fileOf, openRelease, urlOf, type Release } from "./release.ts";
import { readState, writeState } from "./state.ts";
import { NAME } from "./units.ts";
import { npm as ofNpm, TAR } from "./windows.ts";

/*
 * One update, from the download to the new `hwee` command. It must run outside of the page service, because the page restarts
 * in the middle: on Linux in a systemd unit of its own, else in the program of `hwee start`. The page reads how far it is from a file.
 */
const run = promisify(execFile);
export const UPDATE_UNIT = `${NAME}-update.service`;
/** The code of `hwee update` when it went back to the old version, and when it changed nothing because open sessions would stop. */
export const WENT_BACK = 3, STOPS_SESSIONS = 4;
/** The work folder is beside the versions, so a move from one to the other is one step. */
export const HOMEDIR = `${HOME}/.local/share/hwee`, WORK = join(HOMEDIR, "update");
/** 0.43 GB for each copy: the temporary one, the new version, and the one of the `hwee` command. */
const ROOM = 1.5e9, SLOW = 600_000;

export type Step = "download" | "install" | "switch" | "command";
export type Job = { version: string; from: string; step: Step | "done" | "failed"; /** What went wrong, or what is left to do. */ text: string; /** The new version was live and did not answer, so it is never tried again by itself. */ bad: boolean; at: number; /** The program that does it. 0: not known yet. */ pid: number };
const FILE = "update-job.json", NONE: Job = { version: "", from: "", step: "done", text: "", bad: false, at: 0, pid: 0 };
export const isRunning = (j: Job | null) => j !== null && j.step !== "done" && j.step !== "failed";
export const isAlive = (pid: number) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
/** Longer than any step can take. After a restart of the computer, another program can have the number of the one that is gone. */
const TOO_LONG = 35 * 60_000;
const oldCommand = (version: string) => `The command hwee is still the old one. To change that: npm install -g ${urlOf(version)}`;
/** The last update, or the one that runs. One whose program is gone has failed, but not when the new version was live already. */
export function lastJob(now = Date.now()): Job | null {
  const j = readState<Job>(FILE, NONE);
  if (!j.version) return null;
  if (!isRunning(j) || (j.pid ? now - j.at < TOO_LONG && isAlive(j.pid) : now - j.at < 60_000)) return j;
  if (j.step === "command" || (j.step === "switch" && j.version === BUILD?.version)) return { ...j, step: "done", bad: false, text: oldCommand(j.version) };
  return { ...j, step: "failed", text: "The update stopped before it ended. Try it again." };
}
/** Did this version not answer once? That stays true when a later try fails for another reason, such as no network. */
export const wasBad = (version: string) => { const j = lastJob(); return j !== null && j.version === version && j.bad; };
export const saveJob = (j: Job): Job => { writeState(FILE, j); return j; };

/** What the page service found, with its signature. The job checks that again, so nobody can swap it in between. */
export type Found = { /** When it looked last. */ checked: number; /** Why that did not work. */ problem: string; /** The text of latest.json. */ latest: string; /** You do not want this version. */ skipped: string };
const FOUND = "update.json";
export const found = (): Found => readState<Found>(FOUND, { checked: 0, problem: "", latest: "", skipped: "" });
export const saveFound = (f: Found) => writeState(FOUND, f);
export function foundRelease({ latest } = found()): Release | null { try { return latest ? openRelease(latest) : null; } catch { return null; } }

function dirOfNpm(beside: string): string {
  const dir = [beside, ...(process.env.PATH ?? "").split(delimiter)].find((d) => d && existsSync(join(d, "npm")));
  if (!dir) throw new Error("npm was not found.");
  return dir;
}
/** The npm that belongs to the Node.js that runs Hwee. Another one can be first in PATH, and that one installs to another place. */
function npm(args: string[], cwd?: string): Promise<{ stdout: string }> {
  const beside = dirname(process.execPath), [command, all] = WINDOWS ? ofNpm(args) : [join(dirOfNpm(beside), "npm"), args];
  return run(command, all, { cwd, env: { ...process.env, PATH: [beside, process.env.PATH].filter(Boolean).join(delimiter) }, timeout: SLOW, maxBuffer: 20_000_000, windowsHide: true }).catch((e: Error & { stderr?: string }) => {
    const says = e.stderr ?? "", lines = says.split("\n").filter((l) => /^npm (error|ERR!)/.test(l)).slice(0, 2).join(" ").slice(0, 300);
    throw new Error(/EACCES|EPERM/.test(says) ? "npm may not write to its folder. Install Node.js with nvm, as the README says." : `npm did not finish. ${lines || e.message.split("\n")[0]}`);
  });
}
/** No package that the server needs has an install script, so none may run one. */
const QUIET = ["--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"];

/** Stops at the first byte too many. */
async function download(r: Release, to: string): Promise<void> {
  const res = await fetch(urlOf(r.version), { signal: AbortSignal.timeout(SLOW) }).catch(() => { throw new Error("GitHub does not answer. Nothing changed."); });
  if (!res.ok || !res.body) throw new Error(`GitHub answers ${res.status} for the file of version ${r.version}. Nothing changed.`);
  const hash = createHash("sha256"); let size = 0;
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), async function* (chunks) { for await (const c of chunks) { size += c.length; if (size > r.size) break; hash.update(c); yield c; } }, createWriteStream(to, { mode: 0o600 })).catch(() => { throw new Error("The download was cut off. Nothing changed."); });
  if (size !== r.size || hash.digest("hex") !== r.sha256) throw new Error("The download is not the file that was signed. Nothing changed.");
}
/** Everything that can go wrong before the version that runs is touched. Gives the folder of the complete package. */
export async function prepare(r: Release, tell: (step: Step) => void): Promise<{ pkg: string; file: string }> {
  tell("download"); clearWork(); mkdirSync(WORK, { recursive: true, mode: 0o700 });
  const { bavail, bsize } = statfsSync(WORK), free = bavail * bsize;
  if (free < ROOM) throw new Error(`An update needs ${ROOM / 1e9} GB of free disk space, and only ${(free / 1e9).toFixed(1)} GB is free. Nothing changed.`);
  const file = join(WORK, fileOf(r.version)), pkg = join(WORK, "package"); // npm calls the folder in its files "package"
  await download(r, file);
  tell("install");
  await run(TAR, ["-xzf", file, "-C", WORK]).catch(() => { throw new Error("The new version could not be unpacked. Nothing changed."); });
  // Exactly the packages of the list that is in the signed file, each with its sum.
  await npm(["ci", "--omit=dev", ...QUIET], pkg);
  if (!existsSync(join(pkg, "app/build.json")) || !existsSync(join(pkg, "node_modules/@anthropic-ai"))) throw new Error("The new version is not complete after the install. Nothing changed.");
  return { pkg, file };
}
/** The last step, when the new version is live: a failed update leaves the old command. Gives "", or what is left for you to do. */
export async function renewCommand(version: string, file: string): Promise<string> {
  const self = oldCommand(version);
  try {
    // It came from another npm, or it is a link to a project folder: a second copy would only confuse.
    if (!lstatSync(join((await npm(["root", "-g"])).stdout.trim(), NAME), { throwIfNoEntry: false })?.isDirectory()) return self;
    await npm(["install", "-g", ...QUIET, file]);
    return "";
  } catch (e) { console.error((e as Error).message); return self; }
}
/** Windows does not delete a file that a scanner for viruses reads. What stays goes away the next time. */
export function clearWork(): void { try { rmSync(WORK, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (e) { if (!WINDOWS) throw e; } }

/** When a version went live. */
export type Live = { version: string; at: number };
/** The versions that a service from `started` can run from: the one that was live then. `same`: all with its session part, for when nobody wrote that down. */
export const usedBy = (started: number, lives: Live[], same: string[]): string[] => { const one = lives.findLast((l) => l.at <= started); return one ? [one.version] : same; };

/** Runs a `hwee` command of the new version. Gives its code and the last line that it wrote. */
export function runNew(pkg: string, ...args: string[]): Promise<{ code: number; last: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(pkg, "app/hwee.js"), ...args], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HWEE_JOB: "1" } });
    let text = "";
    for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (d: string) => { text += d; process.stdout.write(d); });
    child.on("error", (e) => done({ code: 1, last: e.message })).on("close", (code) => done({ code: code ?? 1, last: text.trim().split("\n").at(-1) ?? "" }));
  });
}
