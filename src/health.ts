import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import { release, totalmem } from "node:os";
import { join, tmpdir } from "./path.ts";
import { promisify } from "node:util";
import { measureMac, usageMac } from "./mac.ts";
import { CACHE, LINUX, OS } from "./paths.ts";
import { dirOf, HOME, profileIds } from "./profile.ts";
import { npm } from "./windows.ts";
import { CRITICAL_MB, measureWindows, sizeOf, usageWindows, WARN_MB } from "./windows-health.ts";

/*
 * The state of the server: memory, swap and disk, and in WSL also Windows. `scripts/devmem record` measures on Linux, mac.ts on a Mac, and
 * windows-health.ts on Windows; this file reads what was written and decides how bad that is. All sizes are in MB of 1024 x 1024 bytes.
 * What a computer does not have is not in the numbers, and then the page does not show it.
 */
const run = promisify(execFile);
const DIR = process.env.DASHBOARD_DEVMEM_DIR ?? `${HOME}/.local/state/devmem`;
const DEVMEM = process.env.DASHBOARD_DEVMEM_BIN ?? join(import.meta.dirname, "../scripts/devmem");
const POLL_MS = Number(process.env.DASHBOARD_HEALTH_POLL_MS ?? 5_000);

/** WSL is a Linux inside Windows: there are two memories, and its disk is a file on a Windows drive. So there each number says whose it is. */
export type System = { wsl: boolean; /** "Ubuntu", "Debian GNU/Linux" and so on. */ name: string };
export const systemOf = (kernel: string, about: string): System => ({ wsl: /microsoft/i.test(kernel), name: about.match(/^NAME=["']?([^"'\n]+)/m)?.[1] ?? "Linux" });
const SYSTEM = !LINUX ? { wsl: false, name: OS === "win32" ? "Windows" : "macOS" } : systemOf(release(), (() => { try { return readFileSync("/etc/os-release", "utf8"); } catch { return ""; } })());
/** What this computer can do. `measures`: there can be numbers. `limits`: a session can have a memory limit, for which systemd must run. */
export const can = { measures: true, limits: LINUX };

/** One line of the recorder. It writes every 15 seconds; Windows and the disks only every 5 minutes. Lines of an older version have no `host_drive` and no `host_disk_total_mb`. */
export type Row = {
  t: string; avail_mb: number; total_mb?: number; swap_used_mb: number; swap_total_mb?: number; psi_full: number; /** On a Mac what macOS itself says, on Windows from the free GB: 1 is normal, 2 a warning, 4 critical. */ pressure?: number;
  host_free_mb?: number; host_total_mb?: number; host_commit_mb?: number; host_commit_limit_mb?: number;
  disk_free_mb?: number; disk_total_mb?: number; host_drive?: string; host_disk_free_mb?: number; host_disk_total_mb?: number; host_vhdx_mb?: number;
};
export type Level = "ok" | "warn" | "critical";
const LEVELS: Level[] = ["ok", "warn", "critical"];

/*
 * Tried on 14.7 days of samples from this machine (9 to 23 December 2026): 30 warnings and 13 critical alerts.
 * Both came 2 hours before the PC stopped on 22 December.
 * The limits in GB are for a disk of 1 TB. A smaller disk has the limits in percent, else one of 100 GB would never be fine.
 */
export const LIMITS = { warnFree: 25, criticalFree: 15, criticalStall: 10, swapFull: 95, commitFull: 90, warnDisk: 100 * 1024, criticalDisk: 40 * 1024, warnDiskPart: 10, criticalDiskPart: 4 };
const part = (n: number | undefined, of: number | undefined) => (n === undefined || !of ? 0 : (100 * n) / of);
type Disk = { free: number; total: number | null; /** The Windows drive is the smaller one. */ windows: boolean; warn: number; critical: number };
/** The one with less free of the two: WSL shows a virtual disk of 1 TB, but it lies on the Windows drive. */
export function diskOf(r: Row): Disk | null {
  if (r.disk_free_mb === undefined) return null;
  const windows = r.host_disk_free_mb !== undefined && r.host_disk_free_mb <= r.disk_free_mb, total = (windows ? r.host_disk_total_mb : r.disk_total_mb) ?? null;
  const limit = (mb: number, percent: number) => Math.round(Math.min(mb, total === null ? Infinity : (total * percent) / 100));
  return { free: windows ? r.host_disk_free_mb! : r.disk_free_mb, total, windows, warn: limit(LIMITS.warnDisk, LIMITS.warnDiskPart), critical: limit(LIMITS.criticalDisk, LIMITS.criticalDiskPart) };
}

/** A Mac fills its memory on purpose and compresses it, so there little free memory says nothing, and macOS is asked. On Windows the GB count, and not the percent. */
export function judgeMemory(r: Row): Level {
  if (r.pressure !== undefined) return r.pressure >= 4 ? "critical" : r.pressure >= 2 ? "warn" : "ok";
  const free = part(r.avail_mb, r.total_mb ?? totalmem() / 1_048_576);
  if (free < LIMITS.criticalFree || r.psi_full > LIMITS.criticalStall) return "critical";
  if (free < LIMITS.warnFree || (part(r.swap_used_mb, r.swap_total_mb) >= LIMITS.swapFull && part(r.host_commit_mb, r.host_commit_limit_mb) >= LIMITS.commitFull)) return "warn";
  return "ok";
}
export function judgeDisk(r: Row): Level {
  const d = diskOf(r);
  return !d || d.free >= d.warn ? "ok" : d.free < d.critical ? "critical" : "warn";
}

export type Watch = { row: Row | null; /** The last judgement alone. */ raw: Level; memory: Level; disk: Level; /** The end of the last critical sample, to know when an alert is over. */ criticalAt: number; };
export const FIRST_WATCH: Watch = { row: null, raw: "ok", memory: "ok", disk: "ok", criticalAt: 0 };
/** Memory changes its level only when two samples in a row agree, so one bad moment does nothing. */
export function step(w: Watch, next: Row): Watch {
  const row = { ...w.row, ...next }, raw = judgeMemory(row), a = LEVELS.indexOf(w.raw), b = LEVELS.indexOf(raw), was = LEVELS.indexOf(w.memory);
  const memory = LEVELS[Math.min(Math.max(was, Math.min(a, b)), Math.max(a, b))];
  return { row, raw, memory, disk: judgeDisk(row), criticalAt: raw === "critical" ? Date.parse(next.t) : w.criticalAt };
}

/** What a person is told about once. Memory: over after 10 quiet minutes. Disk: over when 10% more than the limit is free. */
export type Told = { memory: boolean; disk: boolean };
export function alerts(w: Watch, told: Told, now: number): { told: Told; tell: ("memory" | "disk")[] } {
  const d = w.row && diskOf(w.row);
  const before: Told = { memory: told.memory && now - w.criticalAt < 600_000, disk: told.disk && d !== null && d.free < d.critical * 1.1 };
  const tell = (["memory", "disk"] as const).filter((k) => w[k] === "critical" && !before[k]);
  return { told: { memory: before.memory || tell.includes("memory"), disk: before.disk || tell.includes("disk") }, tell };
}

export const gb = (mb: number) => { const n = mb / 1024; return `${n < 10 ? n.toFixed(1) : Math.round(n)} GB`; };
export type Health = {
  memory: Level; disk: Level; /** Seconds since the last sample, when that is too long ago to trust. */ stale: number | null; /** Why, in words. */ why: string[]; /** Sessions that open again only when there is more memory. */ waits: number;
  system: System; ram: { free: number; total: number; /** Under these it is a warning, and critical. Null on a Mac: macOS decides. */ limits: { warn: number; critical: number } | null }; /** Null: this computer has no swap. */ swap: { used: number; total: number } | null; stall: number;
  windows: { free: number; total: number | null; commit: number; limit: number } | null;
  drive: { /** "Disk", or "Windows drive C:". */ name: string; free: number; total: number | null; warn: number; critical: number; /** The size of the Windows file that holds this Linux. */ file: number | null } | null;
};
export function toHealth(w: Watch, now = Date.now(), system = SYSTEM): Health | null {
  const r = w.row;
  if (!r) return null;
  const age = Math.round((now - Date.parse(r.t)) / 1000), total = r.total_mb ?? Math.round(totalmem() / 1_048_576), d = diskOf(r), why: string[] = [];
  const name = d?.windows ? `Windows drive ${r.host_drive ?? ""}`.trim() : "Disk";
  if (w.memory !== "ok" && r.pressure !== undefined) why.push(r.pressure < 2 ? "Memory was low a moment ago." : system.name === "Windows" ? `${gb(r.avail_mb)} of ${gb(total)} memory is free.` : `macOS says that memory is ${r.pressure >= 4 ? "almost used up" : "low"}.`);
  else if (w.memory !== "ok") {
    if (part(r.avail_mb, total) < LIMITS.warnFree) why.push(system.wsl ? `${system.name} has ${gb(r.avail_mb)} of ${gb(total)} memory free.` : `${gb(r.avail_mb)} of ${gb(total)} memory is free.`);
    if (r.psi_full > LIMITS.criticalStall) why.push(`Programs waited for memory ${Math.round(r.psi_full)}% of the last 10 seconds.`);
    if (part(r.swap_used_mb, r.swap_total_mb) >= LIMITS.swapFull) why.push("Swap is full.");
    if (part(r.host_commit_mb, r.host_commit_limit_mb) >= LIMITS.commitFull) why.push(`Windows has promised ${Math.round(part(r.host_commit_mb, r.host_commit_limit_mb))}% of its memory.`);
    if (!why.length) why.push("Memory was low a moment ago.");
  }
  if (w.disk !== "ok" && d) why.push(`${d.windows ? name : "The disk"} has ${gb(d.free)} free.`);
  return {
    memory: w.memory, disk: w.disk, stale: age > 60 ? age : null, why, waits: 0,
    system, ram: { free: r.avail_mb, total, limits: system.name === "Windows" ? { warn: WARN_MB, critical: CRITICAL_MB } : r.pressure !== undefined ? null : { warn: Math.round((total * LIMITS.warnFree) / 100), critical: Math.round((total * LIMITS.criticalFree) / 100) } }, swap: r.swap_total_mb ? { used: r.swap_used_mb, total: r.swap_total_mb } : null, stall: r.psi_full,
    windows: r.host_free_mb === undefined ? null : { free: r.host_free_mb, total: r.host_total_mb ?? null, commit: r.host_commit_mb ?? 0, limit: r.host_commit_limit_mb ?? 0 },
    drive: d && { name, free: d.free, total: d.total, warn: d.warn, critical: d.critical, file: r.host_vhdx_mb ?? null },
  };
}

/** May a new Claude Code process start now? Without fresh numbers it may: a stopped recorder must not stop your work. */
export function admission(h: Health | null, guard: boolean, anyway: boolean): { answer: "yes" | "ask" | "no"; text: string } {
  if (!guard || !h || h.stale !== null || (h.memory === "ok" && h.disk === "ok")) return { answer: "yes", text: "" };
  const why = h.why.join(" ");
  if (h.memory === "critical") return { answer: "no", text: `The server has almost no memory left, so nothing new starts now. ${why} Close a session or a test first.` };
  return anyway ? { answer: "yes", text: "" } : { answer: "ask", text: why };
}

/* ---------- reading ---------- */
const pad = (n: number) => String(n).padStart(2, "0");
const dayName = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fileOf = (day: string) => join(DIR, `record-${day}.jsonl`);
export const parseRows = (text: string): Row[] => text.split("\n").flatMap((l) => { try { const r = JSON.parse(l); return typeof r?.t === "string" && typeof r.avail_mb === "number" ? [r as Row] : []; } catch { return []; } }); // the first line of a tail and the last one can be half
async function tail(path: string, span = 64_000): Promise<string> {
  const file = await open(path).catch(() => null);
  if (!file) return "";
  try {
    const { size } = await file.stat(), length = Math.min(size, span), buffer = Buffer.alloc(length);
    await file.read(buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally { await file.close(); }
}
let watched = FIRST_WATCH;
async function look(first = false): Promise<void> {
  // At the start the last two files: just after midnight the new one knows nothing yet about Windows and the disks, and a recorder that stopped days ago must show as stopped.
  const files = first ? (await readdir(DIR).catch(() => [])).filter((n) => /^record-[\d-]+\.jsonl$/.test(n)).sort().slice(-2).map((n) => join(DIR, n)) : [fileOf(dayName(new Date()))];
  const rows = parseRows((await Promise.all(files.map((f) => tail(f)))).join("\n"));
  for (const r of rows) if (!watched.row || r.t > watched.row.t) watched = step(watched, r);
}
export const health = () => toHealth(watched);
export const withWaits = (h: Health | null, waits = 0): Health | null => h && { ...h, waits };
export const watchNow = () => watched;
/** On a Mac and on Windows the page measures by itself, into the same files. Two pages take turns: a fresh line of the other one is enough. */
let hereProblem = "";
/** One sample of this Mac, or of this Windows. */
export const measureHere = () => (OS === "win32" ? measureWindows() : measureMac());
async function recordSelf(): Promise<void> {
  if (LINUX || (watched.row && Date.now() - Date.parse(watched.row.t) < 14_000)) return;
  try {
    const now = new Date(), t = `${dayName(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`, file = fileOf(dayName(now)), row = { t, ...(await measureHere()) };
    if (!existsSync(file)) {
      await mkdir(DIR, { recursive: true });
      const oldest = `record-${dayName(new Date(now.getTime() - 14 * 86_400_000))}.jsonl`;
      for (const name of await readdir(DIR)) if (/^record-[\d-]+\.jsonl$/.test(name) && name < oldest) await rm(join(DIR, name), { force: true });
    }
    await appendFile(file, `${JSON.stringify(row)}\n`);
    hereProblem = "";
  } catch (e) { const say = (e as Error).message.split("\n")[0]; if (say !== hereProblem) console.error(`Memory and disk are not measured now: ${(hereProblem = say)}`); }
}
/** `hwee start` has no service that records, so the page runs the recorder itself, and the recorder ends with the page. Asked again at each look: the one of an earlier page can end after this page started. */
let recorder: ChildProcess | null = null, startedAt = 0;
function recordHere(): void {
  const now = Date.now(), fresh = watched.row && now - Date.parse(watched.row.t) < 60_000;
  if (!LINUX || process.env.DASHBOARD_SPLIT === "1" || !can.measures || recorder || fresh || now - startedAt < 60_000) return;
  startedAt = now;
  const over = (what: string) => { recorder = null; console.error(`Memory and disk are not measured now: ${what}`); };
  recorder = spawn(DEVMEM, ["record", "--with-parent"], { stdio: "ignore" }).on("error", (e) => over(e.message)).on("exit", (code, signal) => over(`the recorder ended with ${code ?? signal}`));
}
export async function startHealth(): Promise<void> {
  await recordSelf();
  await look(true).catch((e) => console.error(`Server state: ${(e as Error).message}`));
  if (LINUX) {
    const works = (command: string, ...args: string[]) => run(command, args, { timeout: 10_000 }).then(() => true, () => false);
    [can.measures, can.limits] = await Promise.all([works("python3", "--version"), process.env.DASHBOARD_NO_GROUPS ? false : works("systemctl", "--user", "show", "-p", "Version")]);
    recordHere();
  }
  const again = () => setTimeout(async () => { await recordSelf(); await look().catch((e) => console.error(`Server state: ${(e as Error).message}`)); recordHere(); again(); }, POLL_MS);
  again();
}

/* ---------- history ---------- */
export type Point = { t: number; /** The lowest in this time. */ ram: number; /** The highest. */ swap: number; windows: number | null; disk: number | null };
const least = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));
export function toPoints(items: Point[], size: number): Point[] {
  const by = new Map<number, Point>();
  for (const p of items) {
    const t = Math.floor(p.t / size) * size, was = by.get(t);
    by.set(t, was ? { t, ram: Math.min(was.ram, p.ram), swap: Math.max(was.swap, p.swap), windows: least(was.windows, p.windows), disk: least(was.disk, p.disk) } : { ...p, t });
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
const TEN_MIN = 600_000;
/** A finished day never changes. */
const days = new Map<string, Point[]>();
async function day(name: string, today: boolean): Promise<Point[]> {
  const hit = days.get(name);
  if (hit) return hit;
  const text = await readFile(fileOf(name), "utf8").catch(() => "");
  const points = toPoints(parseRows(text).map((r) => ({ t: Date.parse(r.t), ram: r.avail_mb, swap: r.swap_used_mb, windows: r.host_free_mb ?? null, disk: diskOf(r)?.free ?? null })), TEN_MIN);
  if (!today) days.set(name, points);
  return points;
}
export async function history(range: "day" | "weeks"): Promise<Point[]> {
  const now = Date.now(), count = range === "day" ? 2 : 14, since = now - (range === "day" ? 1 : 14) * 86_400_000, all: Point[] = [];
  for (let i = count - 1; i >= 0; i--) all.push(...await day(dayName(new Date(now - i * 86_400_000)), i === 0));
  return toPoints(all.filter((p) => p.t >= since), range === "day" ? TEN_MIN : 2 * 3_600_000);
}

/* ---------- who uses the memory ---------- */
export type Leftover = { pid: number; cls: string; where: string; mb: number; age: number; args: string; /** A session in the same folder may still use it. */ near: boolean };
export type Stack = { where: string; cls: string; owner: string; mb: number; count: number; ports: string[] };
export type Usage = { sessions: { pid: number; kind: string; where: string; mb: number; age: number; spare: boolean; idle: number | null }[]; stacks: Stack[]; orphans: Leftover[] };
export async function usage(): Promise<Usage> { if (!LINUX) return OS === "win32" ? usageWindows() : usageMac(); return JSON.parse((await run(DEVMEM, ["--json"], { timeout: 15_000, maxBuffer: 4_000_000 })).stdout); }
/** devmem looks again before it ends one: a number that now belongs to another program is left alone. */
export async function endLeftovers(pids: number[]): Promise<void> { if (!LINUX) throw new Error("On this computer, Hwee ends only sessions."); await run(DEVMEM, ["reap", "--apply", "--pid", pids.join(",")], { timeout: 40_000 }); }

/* ---------- what fills the disk ---------- */
type Place = { name: string; note: string; paths: string[] | (() => string[]); /** The tool's own way to empty it. Without one, it is only shown. */ clean?: [command: string, ...args: string[]] };
export const PLACES: Record<string, Place> = {
  npm: { name: "npm downloads", note: "npm downloads again what it needs", paths: [OS === "win32" ? `${CACHE}/npm-cache/_cacache` : `${HOME}/.npm/_cacache`], clean: ["npm", "cache", "clean", "--force"] },
  uv: { name: "uv packages", note: "Removes only what no project uses", paths: [OS === "win32" ? `${CACHE}/uv/cache` : `${HOME}/.cache/uv`], clean: ["uv", "cache", "prune"] },
  browsers: { name: "Test browsers", note: "Playwright's Chrome versions", paths: [`${CACHE}/ms-playwright`] },
  profiles: { name: "Browser profiles of Playwright", note: "Can hold logins, so look before you delete", paths: [`${CACHE}/ms-playwright-mcp`] },
  talks: { name: "Saved conversations", note: "All profiles. Never deleted here", paths: () => profileIds().map(dirOf) },
  temp: { name: "Temporary files", ...(LINUX ? { note: "/tmp", paths: ["/tmp"] } : OS === "win32" ? { note: "The temporary folder of your user", paths: [tmpdir()] } : { note: "/tmp, and the temporary folder of your user", paths: ["/private/tmp", tmpdir()] }) },
};
export type Used = { id: string; name: string; note: string; mb: number | null; clean: boolean };
let measured: { at: number; value: Promise<Used[]> } | null = null;
/** Slow: it walks through every file. So two at a time, at low priority, and the answer counts for 10 minutes. */
export function diskUse(fresh = false): Promise<Used[]> {
  if (measured && !fresh && Date.now() - measured.at < TEN_MIN) return measured.value;
  const waiting = Object.entries(PLACES), out: Used[] = [];
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [id, p] = next, paths = (typeof p.paths === "function" ? p.paths() : p.paths).filter((x) => existsSync(x));
      if (!paths.length) continue; // this computer does not use it
      if (OS === "win32") { out.push({ id, name: p.name, note: p.note, mb: await sizeOf(paths), clean: Boolean(p.clean) }); continue; }
      // du ends with an error when one file may not be read; its sum is still good.
      const text = await run("nice", ["-n", "15", ...(LINUX ? ["ionice", "-c", "3"] : []), "du", "-xsmc", ...paths], { timeout: 240_000 }).then((r) => r.stdout, (e) => (e.killed ? "" : String(e.stdout ?? "")));
      const mb = Number(text.match(/^(\d+)\ttotal$/m)?.[1] ?? NaN);
      out.push({ id, name: p.name, note: p.note, mb: Number.isNaN(mb) ? null : mb, clean: Boolean(p.clean) });
    }
  };
  const value = Promise.all([work(), work()]).then(() => out.sort((a, b) => (b.mb ?? 0) - (a.mb ?? 0)));
  measured = { at: Date.now(), value };
  return value;
}
export async function cleanPlace(id: string): Promise<boolean> {
  const clean = Object.hasOwn(PLACES, id) ? PLACES[id].clean : undefined;
  if (!clean) return false;
  const [command, args] = OS === "win32" && clean[0] === "npm" ? npm(clean.slice(1)) : [clean[0], clean.slice(1)];
  await run(command, args, { cwd: HOME, timeout: 110_000 });
  measured = null;
  return true;
}
