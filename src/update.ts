import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { HttpError } from "./http.ts";
import { found, foundRelease, HOMEDIR, isRunning, lastJob, saveFound, saveJob, UPDATE_UNIT, wasBad, type Job } from "./job.ts";
import { openSessions, openTerminals, type Open } from "./link.ts";
import { BUILD, withNode } from "./part.ts";
import { DIR, HOME, LINUX, PORT } from "./paths.ts";
import { isHigher, LATEST, openRelease, unitPrint, urlOf, type Release } from "./release.ts";
import { settings } from "./settings.ts";
import { NAME, SESSIONS, units } from "./units.ts";

/* New versions, in the page service: looks for one, says what an update does, and starts it. The work itself is in job.ts. */
const run = promisify(execFile), DAY = 86_400_000;
/** Automatic mode waits this long after a release, so a bad one can be replaced first. */
const WAIT = 3 * DAY;
/** "service": systemd runs it, so a unit of its own does the update. "start": the program of `hwee start` does it. "hand": only you can. "source": the project folder, which has no versions. */
export type Way = "service" | "start" | "hand" | "source";
const way: Way = !BUILD ? "source" : LINUX && process.env.DASHBOARD_SPLIT === "1" && process.env.DASHBOARD_UNIT === NAME ? "service" : process.env.DASHBOARD_STARTER === "1" && process.send ? "start" : "hand";

/** Newer than this one. */
function newer(): Release | null { const r = way === "source" ? null : foundRelease(); return r && isHigher(r.version, BUILD!.version) ? r : null; }

/** The version that is newer than this one, or "". A skipped one counts, and so does one from before the looking was turned off: a page on the internet must know. */
export const newerVersion = (): string => newer()?.version ?? "";

/** Looks at GitHub. Nothing about you goes with it. */
export async function look(): Promise<void> {
  if (way === "source") return;
  const was = found(), checked = Date.now();
  try {
    const res = await fetch(LATEST, { signal: AbortSignal.timeout(15_000), cache: "no-store" }).catch(() => { throw new Error("GitHub does not answer."); });
    if (!res.ok) throw new Error(res.status === 404 ? "The newest release has no information for an update from here." : `GitHub answers ${res.status}.`);
    const latest = await res.text();
    if (latest.length > 200_000) throw new Error("The information about the new version is too long.");
    const r = openRelease(latest), old = foundRelease(was);
    // An older answer than the one from before is a mistake, or somebody who wants to hide a new version.
    saveFound({ ...found(), checked, problem: "", latest: old && isHigher(old.version, r.version) ? was.latest : latest });
  } catch (e) { saveFound({ ...found(), checked, problem: (e as Error).message }); }
}

/** Would the update restart the open sessions? `open` is null when the session service does not answer. Your terminals are not a part of it: their service goes on with its version until the last one is closed. */
function restarts(r: Release, open: Open | null): boolean {
  if (way !== "service") return !open || open.sessions.length > 0; // one program runs all, so it closes with the page
  if (!open || withNode(r.part) !== open.part || r.unit !== unitPrint()) return true;
  // A service file that somebody changed by hand, or that has another PATH, is written again by the update.
  const file = join(process.env.XDG_CONFIG_HOME || join(HOME, ".config"), "systemd/user", SESSIONS);
  return !existsSync(file) || readFileSync(file, "utf8") !== units({ app: join(HOMEDIR, "current/app"), node: process.execPath, path: process.env.PATH ?? "", dir: DIR, host: "", port: PORT })[SESSIONS];
}

/** How many of your terminals close for it. None when they have a service of their own. */
const closing = async (): Promise<number> => (way === "service" ? 0 : openTerminals().then((o) => o.terminals.length, () => 0));
/** Does an open session or a terminal stop for it? With none open there is nothing to stop. */
const stopsNow = (r: Release, open: Open | null, terminals: number) => terminals > 0 || (restarts(r, open) && open?.sessions.length !== 0);

export type Shown = {
  version: string; way: Way; checked: number; problem: string; skipped: boolean; job: Omit<Job, "pid"> | null;
  next: { version: string; date: string; notes: string; /** The open sessions restart, or terminals close. */ stops: boolean; /** How many terminals close. */ terminals: number; /** How many are open, and how many of them work now. Null: the session service does not answer. */ open: number | null; working: number; /** The Node.js that it needs, when this one is too old. */ node: number | null; /** For an update by hand. */ url: string } | null;
};
export async function shownUpdate(): Promise<Shown> {
  const { checked, problem, skipped } = found(), r = newer(), job = lastJob(), open = r && (await openSessions().catch(() => null)), terminals = r ? await closing() : 0;
  return {
    version: BUILD?.version ?? "", way, checked, problem, skipped: Boolean(r) && r!.version === skipped, job: job && { version: job.version, from: job.from, step: job.step, text: job.text, bad: job.bad, at: job.at },
    next: r && { version: r.version, date: r.date, notes: r.notes, stops: stopsNow(r, open, terminals), terminals, open: open?.sessions.length ?? null, working: open?.sessions.filter((s) => s.status === "busy").length ?? 0, node: r.node > parseInt(process.versions.node) ? r.node : null, url: urlOf(r.version) },
  };
}
/** The little that every open page asks for all the time: the version that runs, the one that you can get, if an update runs, and if the last try for that version failed. */
export type UpdateNow = { id: string; next: string; busy: boolean; failed: boolean };
export function updateNow(): UpdateNow {
  const r = settings().updates === "off" ? null : newer(), job = lastJob();
  return { id: BUILD?.version ?? "", next: r && r.version !== found().skipped ? r.version : "", busy: isRunning(job), failed: Boolean(r) && job?.step === "failed" && job.version === r!.version };
}
export const skip = (version: unknown) => { const r = newer(); if (version !== "" && version !== r?.version) throw new HttpError(409, "This version is not the newest one any more. Look again."); saveFound({ ...found(), skipped: version as string }); };

/** `version` is the one that you saw. `sessions` is your yes to a restart of the open sessions. Without it, the job asks again right before the switch, because a session can open in between. */
export async function startUpdate(version: unknown, sessions: boolean): Promise<void> {
  const r = newer();
  if (way === "source" || way === "hand") throw new HttpError(409, "This copy of Hwee cannot update itself.");
  if (!r || r.version !== version) throw new HttpError(409, "This version is not the newest one any more. Look again.");
  if (r.node > parseInt(process.versions.node)) throw new HttpError(409, `Hwee ${r.version} needs Node.js ${r.node}. This is ${process.version}.`);
  if (!sessions && stopsNow(r, await openSessions().catch(() => null), await closing())) throw new HttpError(409, "This update stops what is open. Look again, then choose.");
  if (isRunning(lastJob())) throw new HttpError(409, "An update runs already.");
  const before = lastJob(), job = saveJob({ version: r.version, from: BUILD!.version, step: "download", text: "", bad: wasBad(r.version), at: Date.now(), pid: way === "start" ? process.ppid : 0 });
  if (way === "start") { process.send!({ update: r.version, sessions }); return; }
  // Its own unit: a restart of this service ends everything that it started. The fixed name lets only one run.
  const keep = ["PATH", "XDG_CONFIG_HOME", "DASHBOARD_STATE_DIR", "DASHBOARD_RELEASES", "DASHBOARD_RELEASE_KEY"].filter((k) => process.env[k]).map((k) => `--setenv=${k}=${process.env[k]}`);
  try { await run("systemd-run", ["--user", "--quiet", "--collect", `--unit=${UPDATE_UNIT}`, "--description=Hwee, puts a new version live", "--property=RuntimeMaxSec=3600", ...keep, "--", process.execPath, join(dirname(import.meta.dirname), "hwee.js"), "job", r.version, ...(sessions ? ["--sessions"] : [])], { timeout: 20_000 }); }
  catch (e) {
    const text = (e as { stderr?: string }).stderr ?? "";
    // The last one just ends. What it wrote must stay.
    if (/already (loaded|exists)/.test(text)) { if (before) saveJob(before); throw new HttpError(409, "An update runs already."); }
    saveJob({ ...job, step: "failed", text: `The update did not start: ${text.trim().split("\n")[0] || (e as Error).message}` });
    throw new HttpError(500, "The update did not start.");
  }
}

/** Is this the moment for an update without a question? Never when a session works or would stop, and never again for a version that did not answer. */
export function isTime(r: Pick<Release, "version" | "date" | "node">, o: { now: number; skipped: string; job: Pick<Job, "version" | "step" | "bad" | "at"> | null; stops: boolean; working: number }): boolean {
  const tried = o.job?.version === r.version && o.job.step === "failed" ? o.job : null;
  // It was live, and an older one runs now: you went back.
  if (o.job?.version === r.version && o.job.step === "done") return false;
  return o.now - Date.parse(r.date) >= WAIT && r.version !== o.skipped && r.node <= parseInt(process.versions.node) && !o.stops && o.working === 0 && !(tried && (tried.bad || o.now - tried.at < DAY));
}
async function tick(): Promise<void> {
  const { updates } = settings(), now = Date.now();
  if (updates === "off" || isRunning(lastJob())) return;
  if (Math.abs(now - found().checked) >= DAY) await look(); // also after a clock that was wrong
  const r = newer();
  if (updates !== "auto" || !r || (way !== "service" && way !== "start")) return;
  const open = await openSessions().catch(() => null);
  if (open && isTime(r, { now, skipped: found().skipped, job: lastJob(), stops: stopsNow(r, open, await closing()), working: open.sessions.filter((s) => s.status === "busy").length })) await startUpdate(r.version, false);
}
/** Every 10 minutes it looks if it is time. GitHub is asked once a day. */
export function watchUpdates(): void {
  if (way === "source") return;
  // The program of `hwee start` asks this right before it stops this one.
  if (way === "start") process.on("message", (m: { free?: true }) => { if (m?.free) void Promise.all([openSessions(), closing()]).then(([o, terminals]) => o.sessions.length === 0 && !terminals, () => false).then((free) => process.send!({ free })); });
  const look = () => void tick().catch((e: Error) => console.error(`Update: ${e.message}`));
  setTimeout(look, 30_000).unref(); setInterval(look, 600_000).unref();
}
