import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import { promisify } from "node:util";
import type { Row, Usage } from "./health.ts";
import { psNow } from "./holder.ts";
import { HOME } from "./paths.ts";

/*
 * Measures a Mac, with the programs that every Mac has: Python can be missing there. The names and forms are those in Apple's
 * own source: xnu (kern_memorystatus_notify.c, event.h) and system_cmds (sysctl.c, vm_stat.c).
 */
const exec = promisify(execFile), MB = 1_048_576;
const ask = (command: string, ...args: string[]) => exec(command, args, { env: { ...process.env, LC_ALL: "C", PATH: `${process.env.PATH ?? ""}:/usr/sbin:/usr/bin:/bin` }, timeout: 10_000, maxBuffer: 32_000_000 }).then((r) => r.stdout);

type Memory = Pick<Row, "avail_mb" | "total_mb" | "swap_used_mb" | "swap_total_mb" | "psi_full"> & { pressure: number };
/** Throws when macOS does not tell its pressure level: a percentage of free memory would refuse sessions on a healthy Mac. */
export function parseMemory(sysctl: string, vmStat: string): Memory {
  const text = (name: string) => sysctl.match(new RegExp(`^${name.replaceAll(".", "\\.")}: (.*)$`, "m"))?.[1] ?? "";
  const pressure = Number(text("kern.memorystatus_vm_pressure_level")), total = Number(text("hw.memsize")), page = Number(vmStat.match(/page size of (\d+) bytes/)?.[1]);
  const pages = (name: string) => Number(vmStat.match(new RegExp(`^${name}:\\s+(\\d+)\\.`, "m"))?.[1] ?? NaN);
  // As Activity Monitor counts: memory of programs, memory that cannot move, and what is compressed. The rest is free, or a copy of a file that macOS gives back.
  const used = (pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor")) * page;
  if (![1, 2, 4].includes(pressure) || !total || Number.isNaN(used)) throw new Error("macOS gave its memory in a form that Hwee does not know.");
  const swap = (name: string) => Math.round(Number(text("vm.swapusage").match(new RegExp(`${name} = ([\\d.]+)M`))?.[1] ?? 0));
  return { avail_mb: Math.max(0, Math.round((total - used) / MB)), total_mb: Math.round(total / MB), swap_used_mb: swap("used"), swap_total_mb: swap("total"), psi_full: 0, pressure };
}
/** One sample, with the fuller one of the system disk and the disk of your home folder. */
export async function measureMac(): Promise<Omit<Row, "t"> & { pressure: number }> {
  const [sysctl, vmStat, ...disks] = await Promise.all([ask("sysctl", "hw.memsize", "vm.swapusage", "kern.memorystatus_vm_pressure_level"), ask("vm_stat"), statfs("/"), statfs(HOME)]);
  return { ...parseMemory(sysctl, vmStat), ...fuller(disks) };
}
/** The disk with less free space. */
export const fuller = (disks: { bavail: number; bsize: number; blocks: number }[]) => disks.map((d) => ({ disk_free_mb: Math.round((d.bavail * d.bsize) / MB), disk_total_mb: Math.round((d.blocks * d.bsize) / MB) })).sort((a, b) => a.disk_free_mb - b.disk_free_mb)[0];

/* ---------- who uses the memory ---------- */
type Program = { parent: number; command: string; began: number };
const isClaude = (command: string) => /^(\S*\/)?claude(\s|$)|^\S*\/\.local\/share\/claude\/versions\//.test(command);
/** The background service, and the process that keeps a terminal for one of its sessions: they are no session, and no part of one. */
const isService = (command: string) => isClaude(command) && / daemon( |$)|bg-pty-host/.test(command);
/** Each Claude session with everything it started. `sizes`: KB for each process. */
export function claudeTrees(all: Map<number, Program>, sizes: Map<number, number>): { pid: number; mb: number; began: number; spare: boolean }[] {
  const below = new Map<number, number[]>();
  for (const [pid, p] of all) below.set(p.parent, [...(below.get(p.parent) ?? []), pid]);
  const size = (pid: number): number => (sizes.get(pid) ?? 0) + (below.get(pid) ?? []).filter((c) => !isService(all.get(c)!.command)).reduce((n, c) => n + size(c), 0);
  return [...all].flatMap(([pid, p]) => {
    const above = all.get(p.parent)?.command ?? "";
    if (!isClaude(p.command) || isService(p.command) || (isClaude(above) && !isService(above))) return []; // a helper of another session
    return [{ pid, mb: Math.round(size(pid) / 1024), began: p.began, spare: p.command.includes("bg-spare") }];
  });
}
/** The folder of each process: "p" and a number, then "n" and a path. */
export function parseFolders(lsof: string): Map<number, string> {
  const at = new Map<number, string>();
  let pid = 0;
  for (const line of lsof.split("\n")) if (line[0] === "p") pid = Number(line.slice(1)); else if (line[0] === "n") at.set(pid, line.slice(1));
  return at;
}
/** KB for each process. A macOS that hides this from ps gives no sizes, and 0 MB for each session would be a lie. */
export function parseSizes(ps: string): Map<number, number> {
  const sizes = new Map([...ps.matchAll(/^ *(\d+) +(\d+) *$/gm)].map((m) => [Number(m[1]), Number(m[2])]));
  if (![...sizes.values()].some(Boolean)) throw new Error("macOS did not tell how much memory each program uses.");
  return sizes;
}
/** The sessions alone. Tests and dev servers are not looked for on a Mac, so nothing there is offered to be ended. */
export async function usageMac(): Promise<Usage> {
  const [all, rss] = await Promise.all([psNow(), ask("ps", "-ax", "-o", "pid=", "-o", "rss=")]);
  const found = claudeTrees(all, parseSizes(rss));
  // lsof ends with an error when one of them is gone already; the rest is still good.
  const folders = found.length ? parseFolders(await ask("lsof", "-a", "-d", "cwd", "-Fn", "-p", found.map((s) => s.pid).join(",")).catch((e) => String(e.stdout ?? ""))) : new Map<number, string>();
  const where = (path = "?") => path.match(/worktrees\/([\w.-]+)/)?.[1] ?? (path === HOME || path.startsWith(`${HOME}/`) ? path.replace(HOME, "~") : path);
  return { sessions: found.map((s) => ({ pid: s.pid, kind: s.spare ? "job" : "cli", where: where(folders.get(s.pid)), mb: s.mb, age: Math.round((Date.now() - s.began) / 1000), spare: s.spare && where(folders.get(s.pid)).includes("/spare"), idle: null })), stacks: [], orphans: [] };
}
