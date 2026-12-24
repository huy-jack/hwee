import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { open, readdir, readFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { dirOf, HOME, profileIds } from "./profile.ts";

/*
 * The state of the server: memory, swap, Windows and disk. `scripts/devmem record` is the only thing that measures;
 * this file reads what it wrote and decides how bad that is. All sizes are in MB of 1024 x 1024 bytes.
 */
const run = promisify(execFile);
const DIR = process.env.DASHBOARD_DEVMEM_DIR ?? `${HOME}/.local/state/devmem`;
const DEVMEM = process.env.DASHBOARD_DEVMEM_BIN ?? join(import.meta.dirname, "../scripts/devmem");
const POLL_MS = Number(process.env.DASHBOARD_HEALTH_POLL_MS ?? 5_000);

/** One line of the recorder. It writes every 15 seconds; Windows and the disks only every 5 minutes. */
export type Row = {
  t: string; avail_mb: number; total_mb?: number; swap_used_mb: number; swap_total_mb?: number; psi_full: number;
  host_free_mb?: number; host_total_mb?: number; host_commit_mb?: number; host_commit_limit_mb?: number;
  disk_free_mb?: number; disk_total_mb?: number; host_disk_free_mb?: number; host_vhdx_mb?: number;
};
export type Level = "ok" | "warn" | "critical";
const LEVELS: Level[] = ["ok", "warn", "critical"];

/*
 * Tried on 14.7 days of samples from this machine (9 to 23 December 2026): 30 warnings and 13 critical alerts.
 * Both came 2 hours before the PC stopped on 22 December.
 */
export const LIMITS = { warnFree: 25, criticalFree: 15, criticalStall: 10, swapFull: 95, commitFull: 90, warnDisk: 100 * 1024, criticalDisk: 40 * 1024 };
const part = (n: number | undefined, of: number | undefined) => (n === undefined || !of ? 0 : (100 * n) / of);
/** The smaller of the two: Ubuntu shows a virtual disk of 1 TB, but it lies on the Windows drive. */
export const diskFree = (r: Row): number | null => (r.disk_free_mb === undefined ? null : Math.min(r.disk_free_mb, r.host_disk_free_mb ?? Infinity));

export function judgeMemory(r: Row): Level {
  const free = part(r.avail_mb, r.total_mb ?? totalmem() / 1_048_576);
  if (free < LIMITS.criticalFree || r.psi_full > LIMITS.criticalStall) return "critical";
  if (free < LIMITS.warnFree || (part(r.swap_used_mb, r.swap_total_mb) >= LIMITS.swapFull && part(r.host_commit_mb, r.host_commit_limit_mb) >= LIMITS.commitFull)) return "warn";
  return "ok";
}
export function judgeDisk(r: Row): Level {
  const free = diskFree(r);
  return free === null || free >= LIMITS.warnDisk ? "ok" : free < LIMITS.criticalDisk ? "critical" : "warn";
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
  const free = w.row && diskFree(w.row);
  const before: Told = { memory: told.memory && now - w.criticalAt < 600_000, disk: told.disk && free != null && free < LIMITS.criticalDisk * 1.1 };
  const tell = (["memory", "disk"] as const).filter((k) => w[k] === "critical" && !before[k]);
  return { told: { memory: before.memory || tell.includes("memory"), disk: before.disk || tell.includes("disk") }, tell };
}

export const gb = (mb: number) => { const n = mb / 1024; return `${n < 10 ? n.toFixed(1) : Math.round(n)} GB`; };
export type Health = {
  memory: Level; disk: Level; /** Seconds since the last sample, when that is too long ago to trust. */ stale: number | null; /** Why, in words. */ why: string[]; /** Sessions that open again only when there is more memory. */ waits: number;
  ram: { free: number; total: number }; swap: { used: number; total: number }; stall: number;
  windows: { free: number; total: number | null; commit: number; limit: number } | null;
  drive: { free: number; ubuntu: number; total: number; windows: number | null; /** The size of the Windows file that holds this Ubuntu. */ file: number | null } | null;
};
export function toHealth(w: Watch, now = Date.now()): Health | null {
  const r = w.row;
  if (!r) return null;
  const age = Math.round((now - Date.parse(r.t)) / 1000), total = r.total_mb ?? Math.round(totalmem() / 1_048_576), free = diskFree(r), why: string[] = [];
  if (w.memory !== "ok") {
    if (part(r.avail_mb, total) < LIMITS.warnFree) why.push(`Ubuntu has ${gb(r.avail_mb)} of ${gb(total)} memory free.`);
    if (r.psi_full > LIMITS.criticalStall) why.push(`Programs waited for memory ${Math.round(r.psi_full)}% of the last 10 seconds.`);
    if (part(r.swap_used_mb, r.swap_total_mb) >= LIMITS.swapFull) why.push("Swap is full.");
    if (part(r.host_commit_mb, r.host_commit_limit_mb) >= LIMITS.commitFull) why.push(`Windows has promised ${Math.round(part(r.host_commit_mb, r.host_commit_limit_mb))}% of its memory.`);
    if (!why.length) why.push("Memory was low a moment ago.");
  }
  if (w.disk !== "ok" && free !== null) why.push(`The disk has ${gb(free)} free.`);
  return {
    memory: w.memory, disk: w.disk, stale: age > 60 ? age : null, why, waits: 0,
    ram: { free: r.avail_mb, total }, swap: { used: r.swap_used_mb, total: r.swap_total_mb ?? 0 }, stall: r.psi_full,
    windows: r.host_free_mb === undefined ? null : { free: r.host_free_mb, total: r.host_total_mb ?? null, commit: r.host_commit_mb ?? 0, limit: r.host_commit_limit_mb ?? 0 },
    drive: free === null ? null : { free, ubuntu: r.disk_free_mb!, total: r.disk_total_mb ?? 0, windows: r.host_disk_free_mb ?? null, file: r.host_vhdx_mb ?? null },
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
export async function startHealth(): Promise<void> {
  await look(true).catch((e) => console.error(`Server state: ${(e as Error).message}`));
  const again = () => setTimeout(async () => { await look().catch((e) => console.error(`Server state: ${(e as Error).message}`)); again(); }, POLL_MS);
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
  const points = toPoints(parseRows(text).map((r) => ({ t: Date.parse(r.t), ram: r.avail_mb, swap: r.swap_used_mb, windows: r.host_free_mb ?? null, disk: diskFree(r) })), TEN_MIN);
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
export async function usage(): Promise<Usage> { return JSON.parse((await run(DEVMEM, ["--json"], { timeout: 15_000, maxBuffer: 4_000_000 })).stdout); }
/** devmem looks again before it ends one: a number that now belongs to another program is left alone. */
export async function endLeftovers(pids: number[]): Promise<void> { await run(DEVMEM, ["reap", "--apply", "--pid", pids.join(",")], { timeout: 40_000 }); }

/* ---------- what fills the disk ---------- */
type Place = { name: string; note: string; paths: string[] | (() => string[]); /** The tool's own way to empty it. Without one, it is only shown. */ clean?: [command: string, ...args: string[]] };
export const PLACES: Record<string, Place> = {
  npm: { name: "npm downloads", note: "npm downloads again what it needs", paths: [`${HOME}/.npm/_cacache`], clean: ["npm", "cache", "clean", "--force"] },
  uv: { name: "uv packages", note: "Removes only what no project uses", paths: [`${HOME}/.cache/uv`], clean: ["uv", "cache", "prune"] },
  browsers: { name: "Test browsers", note: "Playwright's Chrome versions", paths: [`${HOME}/.cache/ms-playwright`] },
  profiles: { name: "Browser profiles of Playwright", note: "Can hold logins, so look before you delete", paths: [`${HOME}/.cache/ms-playwright-mcp`] },
  talks: { name: "Saved conversations", note: "All profiles. Never deleted here", paths: () => profileIds().map(dirOf) },
  temp: { name: "Temporary files", note: "/tmp", paths: ["/tmp"] },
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
      // du ends with an error when one file may not be read; its sum is still good.
      const text = paths.length ? await run("nice", ["-n", "15", "ionice", "-c", "3", "du", "-xsmc", ...paths], { timeout: 240_000 }).then((r) => r.stdout, (e) => (e.killed ? "" : String(e.stdout ?? ""))) : "0\ttotal";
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
  await run(clean[0], clean.slice(1), { cwd: HOME, timeout: 110_000 });
  measured = null;
  return true;
}
