import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "./path.ts";
import { codexTranscripts } from "./codex-files.ts";
import { isOver, OTHER } from "./holder.ts";
import { dirOf, isCodex, type Profile } from "./profile.ts";
import { prLink, unique, type PrLink } from "./prlinks.ts";
import { runningToSession, saved, savedOf, type Session } from "./sessions.ts";
import { statusLine } from "./transcript.ts";
import { trace } from "./work.ts";
import { listYours } from "./yours.ts";

type Job = { line: string; at: number; links: PrLink[] };
const jobFiles = new Map<string, { mtime: number; ids: string[]; job: Job }>();
/**
 * The status lines of the terminal's agent list. That file is Claude Code's own and can change, so it
 * only adds text: who controls a session never depends on it.
 */
async function jobs(profile: Profile): Promise<Map<string, Job>> {
  const root = join(dirOf(profile), "jobs");
  const found = new Map<string, Job>();
  await Promise.all((await readdir(root).catch(() => [])).map(async (name) => {
    const path = join(root, name, "state.json");
    try {
      const { mtimeMs } = await stat(path);
      let hit = jobFiles.get(path);
      if (hit?.mtime !== mtimeMs) {
        const d = JSON.parse(await readFile(path, "utf8"));
        const line = [d.state === "blocked" && d.needs, d.state === "done" && d.output?.result, d.state !== "stopped" && d.detail].find((t) => typeof t === "string" && t) ?? "";
        const links = (Array.isArray(d.children) ? d.children : []).filter((c: any) => c?.kind === "pr").map((c: any) => prLink(c.href)).filter((p: PrLink | null) => p !== null);
        jobFiles.set(path, (hit = { mtime: mtimeMs, ids: [d.sessionId, d.resumeSessionId], job: { line: statusLine(line), at: Date.parse(d.updatedAt) || 0, links } }));
      }
      for (const id of hit.ids) found.set(id, hit.job);
    } catch { /* no file, or half written */ }
  }));
  return found;
}
/** The job's line is better text, but it stays old when the session continues somewhere else. */
function withJob(s: Session, job?: Job): Session {
  if (!job) return s;
  return { ...s, line: job.line && job.at > s.answeredAt - 120_000 && s.control !== "view" ? job.line : s.line, prs: [...new Set([...job.links.filter((p) => p.on === "github").map((p) => p.number), ...s.prs])] };
}

/** The pull requests of one session that Claude Code wrote down, with their repository. */
export async function prLinks(profile: Profile, id: string, path: string | null): Promise<PrLink[]> {
  const links = [...((await jobs(profile)).get(id)?.links ?? []), ...(path ? (await trace(path)).prs : [])];
  return unique(links);
}

/** Saved conversations that changed after `since`. */
export async function transcripts(profile: Profile, since = 0): Promise<{ id: string; path: string; mtime: number; size: number }[]> {
  if (isCodex(profile)) return codexTranscripts(dirOf(profile), since);
  const root = join(dirOf(profile), "projects");
  const files: { id: string; path: string; mtime: number; size: number }[] = [];
  // A linked project folder belongs to another profile, so only real folders count.
  // Before the first session there is no such folder.
  for (const dir of await readdir(root, { withFileTypes: true }).catch((e) => { if (e.code === "ENOENT") return []; throw e; })) {
    if (!dir.isDirectory() || dir.name.includes("claude-mem-observer")) continue;
    for (const name of await readdir(join(root, dir.name))) {
      if (!name.endsWith(".jsonl")) continue;
      const path = join(root, dir.name, name);
      const { mtimeMs, size } = await stat(path);
      if (mtimeMs > since) files.push({ id: name.slice(0, -6), path, mtime: mtimeMs, size });
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime);
}
/** Stopped sessions from the last days, newest first. The list stays short, so a phone loads it fast. */
async function recent(profile: Profile, days: number): Promise<Session[]> {
  const files = await transcripts(profile, Date.now() - days * 86_400_000);
  const sessions: Session[] = [];
  for (const f of files.slice(0, days > 14 ? 150 : 55)) {
    const { mtime, name, made, ...rest } = await saved(f.path, f.mtime, f.size);
    if (rest.title && rest.cwd) sessions.push({ id: f.id, profile, control: "resume", status: "stopped", updatedAt: mtime, ...rest });
  }
  return sessions;
}

/** Owned sessions win over the CLI's list, which wins over saved history. A pinned session is always in it, however old. */
export async function listAll(profile: Profile, owned: Session[], pinned: string[] = [], days = 14, problem?: string): Promise<{ sessions: Session[]; errors: string[] }> {
  const errors: string[] = problem ? [problem] : [];
  const now = (id: string) => savedOf(profile, id);
  const seen = new Map(await Promise.all(owned.filter((s) => s.profile === profile).map(async (s): Promise<[string, Session]> => [s.id, { ...s, prs: (await now(s.id))?.prs ?? [] }])));
  const add = (s: Session) => { if (!seen.has(s.id)) seen.set(s.id, s); };
  try {
    // The list can be 3 seconds old: a program that you just closed from here is still in it.
    const listed = await listYours(profile), over = await Promise.all(listed.map((r) => (r.held ? isOver(r.held.pid) : false))), running = listed.filter((_, i) => !over[i]);
    // The processes of this dashboard are in that list too, as "another program".
    for (const r of running) { const s = seen.get(r.sessionId); if (s && r.held && r.held.app !== OTHER) s.also = r.held; }
    (await Promise.all(running.map(async (r) => runningToSession(profile, r, await now(r.sessionId))))).forEach(add);
    // Only after the running list worked: otherwise a live session would show as stopped.
    (await recent(profile, days)).forEach(add);
    await Promise.all(pinned.filter((id) => !seen.has(id)).map(async (id) => {
      const s = await now(id);
      if (s?.cwd) { const { mtime, name, made, ...rest } = s; add({ id, profile, control: "resume", status: "stopped", updatedAt: mtime, ...rest, title: rest.title || id.slice(0, 8) }); }
    }));
  } catch (e) { errors.push(`Could not list sessions (${(e as Error).message.split("\n")[0]})`); }
  const known = await jobs(profile);
  return { sessions: [...seen.values()].map((s) => (s.control === "full" ? s : withJob(s, known.get(s.id)))).sort((a, b) => b.updatedAt - a.updatedAt), errors };
}
