import { lstat, readdir, statfs } from "node:fs/promises";
import { freemem, totalmem } from "node:os";
import type { Row, Usage } from "./health.ts";
import { parseList } from "./holder.ts";
import { claudeTrees, fuller } from "./mac.ts";
import { join } from "./path.ts";
import { DIR, HOME } from "./paths.ts";
import { listPrograms } from "./windows.ts";

/*
 * Measures Windows. Node.js itself knows the memory and the disks there. "Free" is what programs can get at once, and Windows
 * uses it for copies of files until then. A part in percent would be wrong: 3 GB are little of 32 GB, and enough for a session.
 */
const MB = 1_048_576;
export const WARN_MB = 2048, CRITICAL_MB = 1024;
/** In the words of a Mac: 1 is normal, 2 a warning, 4 critical. */
export const pressureOf = (freeMb: number): number => (freeMb < CRITICAL_MB ? 4 : freeMb < WARN_MB ? 2 : 1);
/** One sample. The page file grows when Windows needs it, so there is no number for it. */
export async function measureWindows(): Promise<Omit<Row, "t"> & { pressure: number }> {
  const free = Math.round(freemem() / MB), disks = await Promise.all([statfs(`${process.env.SystemDrive ?? ""}/`), statfs(HOME)]);
  return { avail_mb: free, total_mb: Math.round(totalmem() / MB), swap_used_mb: 0, swap_total_mb: 0, psi_full: 0, pressure: pressureOf(free), ...fuller(disks) };
}

/** "C:\Program Files\x\claude.exe" --resume: as "C:/Program_Files/x/claude --resume", which reads like the command of a Mac. */
export const plain = (command: string): string => command.replaceAll("\\", "/").replace(/^"([^"]*)"/, (_, path: string) => path.replaceAll(" ", "_")).replace(/^(\S+?)\.exe(?=\s|$)/i, "$1");
/** The sessions alone, as on a Mac. Windows does not tell the folder of another program. One that this very program started and that is no session is Hwee's own. */
export async function usageWindows(): Promise<Usage> {
  const all = new Map([...parseList(await listPrograms())].map(([pid, p]) => [pid, { ...p, command: plain(p.command) }]));
  // The number of a parent that ended can belong to a newer program now.
  for (const p of all.values()) if (!((all.get(p.parent)?.began ?? Infinity) <= p.began)) p.parent = 0;
  return { sessions: claudeTrees(all, new Map([...all].map(([pid, p]) => [pid, p.kb]))).map((s) => ({ pid: s.pid, kind: s.spare ? "job" : "cli", where: all.get(s.pid)!.parent === process.pid ? DIR.replace(HOME, "~") : "?", mb: s.mb, age: Math.round((Date.now() - s.began) / 1000), spare: s.spare, idle: null })), stacks: [], orphans: [] };
}

/** How much is in these folders, in MB. Windows has no `du`. Links are not followed, and what may not be read is left out. */
export async function sizeOf(paths: string[], until = Date.now() + 240_000): Promise<number | null> {
  const todo = [...paths]; let bytes = 0;
  const work = async () => {
    for (let dir = todo.pop(); dir !== undefined; dir = todo.pop()) {
      if (Date.now() > until) return;
      for (const one of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const path = join(dir, one.name);
        if (one.isDirectory()) { todo.push(path); continue; }
        const size = one.isFile() ? await lstat(path).then((s) => s.size, () => 0) : 0; // never "bytes += await": another worker adds in between
        bytes += size;
      }
    }
  };
  // One worker can find nothing to do while another is about to add folders, so they all start again until nothing is left.
  while (todo.length && Date.now() <= until) await Promise.all([work(), work(), work(), work()]);
  return todo.length ? null : Math.round(bytes / MB);
}
