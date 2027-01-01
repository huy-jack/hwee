import { stat } from "node:fs/promises";
import type { Listed } from "./asking.ts";
import { findPull, readFiles, readPull, shownFiles, type At } from "./bitbucket.ts";
import { offText, ServiceError } from "./connect.ts";
import { Keep } from "./keep.ts";
import { prLinks } from "./list.ts";
import { isKnown, look, loggedOut, placeOf, ageOf } from "./places.ts";
import { linksIn, nameOf, unique, type Found, type PrLink, type Pushed } from "./prlinks.ts";
import type { Profile } from "./profile.ts";
import { findTranscript } from "./transcript.ts";
import { readPr, readPrFiles, without, type Pr, type PrFile } from "./work.ts";

/* The pull requests of a session, wherever they are. GitHub is read with its own program, which has one login. Bitbucket is read through the connection of Claude, and each profile has its own. */
const HOUR = 3_600_000, MAX_BRANCHES = 5;
const kept = new Keep<Pr>(), files = new Keep<PrFile[]>(20), searched = new Keep<{ link: PrLink | null }>();
type Wrong = { problem: string; connect?: true };

/** Where Claude reads this repository, or why it cannot. */
function reach(p: Profile, repo: string): At | Wrong {
  const { state, server, sites } = placeOf(p, "Bitbucket"), space = repo.split("/")[0], where = sites.map((s) => s.space);
  if (state === "off") return { problem: offText("Bitbucket"), connect: true };
  if (state === "none") return { problem: "Claude is not connected to Bitbucket in this profile.", connect: true };
  if (state === "login") return { problem: "Claude is not connected to Bitbucket any more. Connect it again.", connect: true };
  if (state === "odd") return { problem: "The connection to Bitbucket has tools that this version of Hwee does not know." };
  if (where.includes(space)) return { p, server };
  if (state === "down") return { problem: "Claude's connection to Bitbucket does not answer." };
  return { problem: where.length ? `This pull request is in the workspace ${space}. Claude can read ${where.join(", ")}.` : "Claude is connected to Atlassian, but it may not read Bitbucket. Log in again and allow it.", connect: true };
}
/** `fresh`: you pressed a button, so a new login has to count. */
async function find(p: Profile, repo: string, fresh: boolean): Promise<At | Wrong> {
  if (!isKnown(p, "Bitbucket")) await look(p); else if (ageOf(p) === "old") void look(p);
  const at = reach(p, repo);
  if (!fresh || "server" in at || placeOf(p, "Bitbucket").state === "off") return at;
  await look(p, true);
  return reach(p, repo);
}
const say = (e: unknown): Wrong => {
  if (e instanceof ServiceError) return { problem: e.message, ...(e.kind === "login" && { connect: true }) };
  console.error(e);
  return { problem: "Bitbucket sent an answer that Hwee does not understand." };
};
/** Sees that a login is over, also for the next one who asks. */
const noting = <T>(p: Profile, ask: Promise<T>): Promise<T> => ask.catch((e) => { if (e instanceof ServiceError && e.kind === "login") loggedOut(p, "Bitbucket"); throw e; });
const keyOf = (p: Profile, link: PrLink) => `${p} ${nameOf(link)}`;
const filesOf = (at: At, link: PrLink, fresh: boolean) => files.get(keyOf(at.p, link), () => noting(at.p, readFiles(at, link)), fresh);

async function readOne(p: Profile, link: PrLink, fresh: boolean): Promise<Pr> {
  if (link.on === "github") return readPr(link, fresh);
  const key = keyOf(p, link), was = kept.peek(key), at = await find(p, link.repo, fresh);
  const old = ({ problem, connect }: Wrong, { value, at }: { value?: Pr; at: number }): Pr => ({ ...(value ? { ...value, old: { at, why: problem } } : without(link, problem)), ...(connect && { connect }) });
  if (!("server" in at)) return old(at, was);
  // One that ended does not change any more, and each look costs six questions.
  if (!fresh && was.value?.ended && Date.now() - was.at < HOUR) return was.value;
  const { error, ...now } = await kept.get(key, () => noting(p, readPull(at, link, async () => (await filesOf(at, link, fresh)).value ?? null)), fresh);
  return now.value && !error ? now.value : old(say(error), now);
}
/** For the to-do list: a pull request of Bitbucket as it was read last, without a question. It reads it again in the background when `again` is true. */
export function peekPull(p: Profile, link: PrLink, again: boolean): Pr | undefined {
  if (again) void readOne(p, link, false).catch(() => {});
  return kept.peek(keyOf(p, link)).value;
}
/** Only when Claude can read that place already: a session that pushed a branch needs no pull request, so nothing complains here. */
async function ofBranch(p: Profile, { repo, branch }: Pushed, fresh: boolean): Promise<PrLink | null> {
  const at = reach(p, repo);
  return "server" in at ? (await searched.get(`${p} ${repo} ${branch}`, async () => ({ link: await noting(p, findPull(at, { repo, branch })) }), fresh)).value?.link ?? null : null;
}
const MAX_LIST = 10;
/** The pull requests of one session, the highest number first. */
export async function readPulls(p: Profile, id: string, path: string | null, fresh = false): Promise<{ prs: Pr[]; more: number }> {
  const { links, pushed } = path ? await linksIn(path) : { links: [], pushed: [] }, some = pushed.slice(0, MAX_BRANCHES);
  if (some.length && !isKnown(p, "Bitbucket")) await look(p);
  const found = await Promise.all(some.map((b) => ofBranch(p, b, fresh))), all = unique([...await prLinks(p, id, path), ...links, ...found.filter((l) => l !== null)]).sort((a, b) => b.number - a.number);
  return { prs: await Promise.all(all.slice(0, MAX_LIST).map((l) => readOne(p, l, fresh))), more: Math.max(0, all.length - MAX_LIST) };
}
export async function readPullFiles(p: Profile, link: PrLink): Promise<PrFile[] | { error: string }> {
  if (link.on === "github") return readPrFiles(link);
  const at = await find(p, link.repo, false);
  if (!("server" in at)) return { error: at.problem };
  const { value, error } = await filesOf(at, link, false);
  return value ? shownFiles(value) : { error: say(error).problem };
}
/** What Hwee read there goes too: when you disconnect it, and for a new profile with this name. */
export function forgetPulls(p: Profile): void { for (const k of [kept, files, searched]) k.drop(`${p} `); }

/* ---------- the list of sessions ---------- */
type Seen = { path: string; mtime: number; found: Found };
const seen = new Map<string, Seen>(), waits = new Set<string>();
let turn: Promise<unknown> = Promise.resolve();
/** Reads a conversation in the background, one after the other: the list must not wait for it. The next list has the numbers. */
function scan(key: string, path: string, mtime: number): void {
  if (waits.has(key)) return;
  waits.add(key);
  turn = turn.then(async () => { seen.set(key, { path, mtime, found: await linksIn(path) }); }).catch(() => {}).finally(() => { waits.delete(key); });
}
/** Adds the pull requests. The list has some numbers of GitHub already, but it reads only the end of a long conversation. */
export async function withPulls(sessions: Listed[]): Promise<Listed[]> {
  return Promise.all(sessions.map(async (s) => {
    const key = `${s.profile} ${s.id}`;
    let was = seen.get(key), path = was?.path ?? await findTranscript(s.profile, s.id).catch(() => null);
    const mtime = path ? await stat(path).then((f) => f.mtimeMs, () => 0) : 0;
    if (!path || !mtime) { seen.delete(key); return s; }
    if (was?.mtime !== mtime) scan(key, path, mtime);
    if (!was) return s;
    const known = was.found.pushed.slice(0, MAX_BRANCHES).map((b) => searched.peek(`${s.profile} ${b.repo} ${b.branch}`).value?.link), pulls = unique([...was.found.links, ...known.filter((l) => l != null)]);
    return pulls.length ? { ...s, prs: s.prs.filter((n) => !pulls.some((l) => l.on === "github" && l.number === n)), pulls } : s;
  }));
}
/** For the tests. */
export const scansDone = () => turn;
