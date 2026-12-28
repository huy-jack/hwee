import { usage, type Leftover, type Stack } from "./health.ts";
import type { Label } from "./label.ts";
import { openMemory, openSessions } from "./link.ts";
import { labelOf } from "./marks.ts";
import { full } from "./paths.ts";
import { profileIds, type Profile } from "./profile.ts";
import { runningToSession, savedOf, type Running, type Session } from "./sessions.ts";
import { isOwnFolder, listYours } from "./yours.ts";

/** One Claude Code process and the memory it uses. `session` is null for one that no list knows, as a spare of the background service. */
export type User = { pid: number; mb: number; /** 0 is no limit, or not known. */ limitGb: number; where: string; age: number; /** Seconds without work, when that is known. */ idle: number | null; /** Hwee runs it to use the connections of Claude. */ own?: true; session: Pick<Session, "id" | "profile" | "title" | "control" | "status" | "held" | "answeredAt"> & { /** What you put on it. */ label: Label | null } | null };
export type Users = { users: User[]; stacks: Stack[]; leftovers: Leftover[]; errors: string[] };

/** `at` is when the conversation last changed. devmem only sees the processor, and a session that waits for an answer from Claude uses none. */
const withSaved = async (p: Profile, r: Running) => { const saved = await savedOf(p, r.sessionId); return { pid: r.pid, at: saved?.mtime ?? r.startedAt, session: runningToSession(p, r, saved) }; };
const since = (t: number) => Math.round((Date.now() - t) / 1000);

/** Joins three lists by the process id: what devmem measured, what is open here, and what the CLI says about the rest. */
export async function whoUses(): Promise<Users> {
  const errors: string[] = [], known = new Map<number, User["session"]>(), exact = new Map<number, { mb: number | null; limitGb: number }>(), quiet = new Map<number, number>();
  const attempt = <T,>(what: Promise<T>, name: string) => what.catch((e: Error) => { errors.push(`${name}: ${e.message.split("\n")[0]}`); return null; });
  const [found, open, memory, ...running] = await Promise.all([
    attempt(usage(), "Could not measure the memory"), attempt(openSessions(), "Sessions open here"), attempt(openMemory(), "Memory of the sessions open here"),
    ...profileIds().map((p) => attempt(listYours(p).then((all) => Promise.all(all.map((r) => withSaved(p, r)))), "Other sessions")),
  ]);
  const short = ({ id, profile, title, control, status, held, answeredAt }: Session) => ({ id, profile, title, control, status, held, answeredAt, label: labelOf(id) });
  for (const r of running.flatMap((all) => all ?? [])) if (r.pid) { known.set(r.pid, short(r.session)); quiet.set(r.pid, r.session.status === "idle" ? since(r.at) : 0); }
  for (const m of memory?.sessions ?? []) {
    exact.set(m.pid, m);
    const s = open?.sessions.find((s) => s.id === m.id);
    if (s) { known.set(m.pid, short(s)); quiet.set(m.pid, s.status === "idle" ? since(s.updatedAt) : 0); } // last: the CLI can list it too, as a session of another program
  }
  /** The shorter one of the two, so nothing that had work a moment ago counts as unused. */
  const idleOf = (pid: number, cpu: number | null) => { const talk = quiet.get(pid); return talk === undefined ? cpu : cpu === null || exact.has(pid) ? talk : Math.min(talk, cpu); };
  const users = (found?.sessions ?? []).map((s) => ({ pid: s.pid, mb: exact.get(s.pid)?.mb ?? s.mb, limitGb: exact.get(s.pid)?.limitGb ?? 0, where: s.where, age: s.age, idle: idleOf(s.pid, s.idle), session: known.get(s.pid) ?? null, ...(!known.has(s.pid) && isOwnFolder(full(s.where)) && { own: true as const }) }))
    .filter((u) => u.session || u.age > 10); // the CLI calls that this very question started
  return { users: users.sort((a, b) => b.mb - a.mb), stacks: found?.stacks ?? [], leftovers: found?.orphans ?? [], errors: [...new Set(errors)] };
}
