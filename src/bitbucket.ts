import { ask, ServiceError } from "./connect.ts";
import type { Site } from "./places.ts";
import { addressOf, type PrLink, type Pushed } from "./prlinks.ts";
import type { Profile } from "./profile.ts";
import { isSecret } from "./secrets.ts";
import { linesOf, MAX_FILES, shorten, type Check, type Pr, type PrFile, type Talk } from "./work.ts";

/* Everything that only Bitbucket knows. The rest of Hwee sees a pull request. All of it only reads: the list in connect.ts has no question that changes something. */
export type At = { p: Profile; server: string };
/** `fields`: without them the answer is a short one, for a model. */
const run = async ({ p, server }: At, name: string, inputs: object, fields?: string[]): Promise<any> => (await ask(p, "Bitbucket", server, "executeRead", { name, inputs, ...(fields && { responseFields: fields }) })).data;
const inRepo = (repo: string) => { const [workspaceId, repoId] = repo.split("/"); return { workspaceId, repoId }; };
/** The login can be without this right, or Bitbucket does not have it. Another failure can be over in a minute, so that one counts for all of it. */
const orNull = (e: unknown) => { if (e instanceof ServiceError && ["rights", "gone", "says"].includes(e.kind)) return null; throw e; };

/** The workspaces that you gave to Claude. None: the login is only for Jira. */
export async function readSites(p: Profile, server: string): Promise<Site<"Bitbucket">[]> {
  const found = await run({ p, server }, "listBitbucketWorkspaces", { limit: 100 }).catch(orNull);
  return ((found?.values ?? []) as any[]).filter((w) => w?.slug).map((w) => ({ service: "Bitbucket" as const, space: String(w.slug).toLowerCase(), ref: String(w.uuid ?? ""), teams: [], desks: [] }));
}

/* ---------- a pull request ---------- */
const FIELDS = ["title", "state", "draft", "author.display_name", "summary.raw", "source.branch.name", "source.commit.hash", "source.repository.full_name", "destination.branch.name", "destination.commit.hash", "merge_commit.hash", "closed_by.display_name", "created_on", "updated_on", "task_count",
  "participants.state", "participants.participated_on", "participants.user.display_name", "participants.user.account_id"];
const TALK = ["next", "values.created_on", "values.deleted", "values.pending", "values.content.raw", "values.inline.path", "values.inline.to", "values.inline.from", "values.user.display_name", "values.user.account_id"];
const COMMITS = ["values.hash", "values.message", "values.date", "values.author.raw", "values.author.user.display_name"];
const PIPELINES = ["values.build_number", "values.state.name", "values.state.result.name", "values.created_on", "values.duration_in_seconds", "values.target.selector.type", "values.target.selector.pattern"];
const REPORTS = ["values.title", "values.result", "values.link", "values.reporter"];
const time = (t: unknown) => Date.parse(String(t)) || 0, who = (x: any) => String(x?.display_name || "someone");
/** All that Bitbucket said about one pull request. `null`: this login may not read it. */
export type Raw = { pr: any; talk: any[]; merge: any[] | null; commits: any[] | null; pipelines: any[] | null; reports: any[] | null; files: PrFile[] | null };

async function commentsOf(at: At, is: object): Promise<any[]> {
  const all: any[] = [];
  for (let page = 1; page <= 5; page++) { const some = await run(at, "listBitbucketRepoPullRequestComments", { ...is, pagelen: 100, page }, TALK); all.push(...(some.values ?? [])); if (!some.next) break; }
  return all;
}
/** After a merge that makes one commit of all, the branch is often gone and its commits with it. Then the commit of the merge is what is left. */
async function commitsOf(at: At, repo: object, pr: any): Promise<any[] | null> {
  const from = pr.source?.commit?.hash, base = pr.destination?.commit?.hash, merged = pr.merge_commit?.hash;
  const between = async (include?: string) => (include && base ? ((await run(at, "listBitbucketRepoCommits", { ...repo, include, exclude: base, pagelen: 100 }, COMMITS).catch(orNull))?.values as any[] | undefined) ?? null : null);
  const own = await between(from);
  return own?.length ? own : merged ? await between(merged) : own;
}
/** What ran for the last commit. Bitbucket wants its whole name, and the pull request has only the start of it. */
async function runsOf(at: At, repo: object, pr: any, commits: any[] | null): Promise<Pick<Raw, "pipelines" | "reports">> {
  const start = String(pr.source?.commit?.hash ?? "?"), hash = commits?.find((c) => String(c.hash).startsWith(start))?.hash;
  if (!hash) return { pipelines: null, reports: null };
  const [pipelines, reports] = await Promise.all([run(at, "listBitbucketRepoPipelines", { ...repo, targetCommitHash: hash, sort: "-created_on", pagelen: 50 }, PIPELINES).catch(orNull), run(at, "listBitbucketRepoCommitReports", { ...repo, commitHash: hash }, REPORTS).catch(orNull)]);
  return { pipelines: pipelines && (pipelines.values ?? []), reports: reports && (reports.values ?? []) };
}
export async function readPull(at: At, link: PrLink, files: () => Promise<PrFile[] | null>): Promise<Pr> {
  const repo = inRepo(link.repo), is = { ...repo, prId: link.number }, pr = await run(at, "getBitbucketRepoPullRequest", is, FIELDS);
  const commits = commitsOf(at, repo, pr), [talk, merge, own, runs, changed] = await Promise.all([commentsOf(at, is), pr.state === "OPEN" ? run(at, "getBitbucketRepoPullRequestMergeability", is).then((r) => r.values ?? [], orNull) : null, commits, commits.then((c) => runsOf(at, repo, pr, c)), files()]);
  return toPull(link, { pr, talk, merge, commits: own, ...runs, files: changed });
}

const RESULT: Record<string, Check["state"]> = { SUCCESSFUL: "good", PASSED: "good", PENDING: "wait" };
const NAMES: Record<string, string> = { "pull-requests": "Pipeline for the pull request", branches: "Pipeline for the branch", bookmarks: "Pipeline for the branch", default: "Pipeline", tags: "Pipeline for the tag" };
function toChecks(repo: string, { pipelines, reports }: Pick<Raw, "pipelines" | "reports">): Check[] {
  const latest = new Map<string, Check>(); // one that ran again counts once, with its last result
  for (const x of (pipelines ?? []).toSorted((a, b) => time(b.created_on) - time(a.created_on))) {
    const { type = "", pattern = "" } = x.target?.selector ?? {}, name = type === "custom" && pattern ? `Pipeline ${pattern}` : NAMES[type] ?? "Pipeline";
    if (!latest.has(name)) latest.set(name, { name, url: `https://bitbucket.org/${repo}/pipelines/results/${Number(x.build_number)}`, state: x.state?.name === "COMPLETED" ? RESULT[x.state.result?.name] ?? "bad" : "wait", seconds: Number(x.duration_in_seconds) || 0 });
  }
  for (const r of reports ?? []) if (r.result) latest.set(`report ${r.reporter} ${r.title}`, { name: String(r.title), url: String(r.link ?? "").startsWith("https://") ? String(r.link) : "", state: RESULT[r.result] ?? "bad", seconds: 0 });
  return [...latest.values()];
}
const STATE: Record<string, Pr["state"]> = { OPEN: "open", MERGED: "merged" }; // else it was declined, or another one took its place
export function toPull(link: PrLink, raw: Raw): Pr {
  const { pr, merge, commits, files } = raw, people: any[] = pr.participants ?? [], said = raw.talk.filter((c) => !c.deleted && !c.pending);
  const names = new Map<string, string>([...people, ...said].map((x) => [String(x.user?.account_id), who(x.user)]));
  // Bitbucket has its own signs in a text: a person by a number, and a mark after a link that it shows as a card.
  const plain = (text: unknown) => String(text ?? "").replace(/@\{([^{}]+)\}/g, (_, id: string) => `@${names.get(id) ?? "someone"}`).replace(/\{:\s*data-inline-card=[^}]*\}/g, "");
  const reviews = people.flatMap((x) => { const kind = ({ approved: "approved", changes_requested: "changes" } as Record<string, Talk["kind"]>)[x.state]; return kind ? [{ who: who(x.user), kind, at: time(x.participated_on) }] : []; });
  const talk: Talk[] = [...reviews.map((r) => ({ ...r, text: "" })), ...said.map((c): Talk => {
    const line = c.inline?.to ?? c.inline?.from, at = c.inline?.path ? `\`${c.inline.path}${line ? `:${line}` : ""}\`\n\n` : "";
    return { who: who(c.user), at: time(c.created_on), kind: "comment", text: at + plain(c.content?.raw) };
  })].sort((a, b) => a.at - b.at);
  const clean = merge?.find((c) => c.type === "git_mergeability_check"), from = String(pr.source?.repository?.full_name ?? link.repo), head = String(pr.source?.branch?.name ?? ""), state = pr.state === "OPEN" && pr.draft ? "draft" : STATE[pr.state] ?? "closed", over = pr.state !== "OPEN";
  return {
    ...link, url: addressOf(link), title: String(pr.title), state, author: who(pr.author), base: String(pr.destination?.branch?.name ?? ""), head: from.toLowerCase() === link.repo ? head : `${from}:${head}`, text: plain(pr.summary?.raw), made: time(pr.created_on), ended: over ? time(pr.updated_on) : 0, endedBy: over && pr.closed_by ? who(pr.closed_by) : "",
    review: reviews.some((r) => r.kind === "changes") ? "changes" : reviews.length ? "approved" : "none", reviewers: reviews.map(({ who, kind }) => ({ who, kind })), conflict: !clean ? "unknown" : clean.status === "PASSED" ? "no" : "yes",
    checks: toChecks(link.repo, raw), ...(!raw.pipelines && { unread: true as const }),
    // The name of who made a commit can stand beside a mail address. That one stays here.
    commits: (commits ?? []).map((c) => ({ id: String(c.hash).slice(0, 7), url: `https://bitbucket.org/${link.repo}/commits/${c.hash}`, title: String(c.message ?? "").split("\n")[0], who: String(c.author?.user?.display_name || String(c.author?.raw ?? "").replace(/<[^>]*>?/g, "").trim() || "someone"), at: time(c.date) })).reverse(),
    talk, files: files?.length ?? null, plus: (files ?? []).reduce((n, f) => n + f.plus, 0), minus: (files ?? []).reduce((n, f) => n + f.minus, 0), tasks: Number(pr.task_count) || 0,
  };
}

/* ---------- its files ---------- */
/** Git writes a name with other letters than a to z between quotes, each byte as a number. */
function nameIn(text: string): string {
  const name = text.replace(/\t$/, "");
  if (!name.startsWith('"')) return name;
  const signs: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
  return Buffer.concat([...name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/g)].map(([, byte, sign, rest]) => (rest ? Buffer.from(rest) : Buffer.from([byte ? parseInt(byte, 8) : signs[sign] ?? sign.charCodeAt(0)])))).toString("utf8");
}
/** Bitbucket sends all files as one text. The text of a file that can hold keys is left out here, so it never goes to the page. */
export function toFiles(diff: string): PrFile[] {
  return diff.split(/^(?=diff --git )/m).filter((p) => p.startsWith("diff --git ")).map((part) => {
    const lines = linesOf(part) ?? "", head = lines ? part.slice(0, part.search(/^@@/m)) : part, has = (start: string) => head.match(new RegExp(`^${start}(.*)$`, "m"))?.[1];
    const side = (start: string) => { const name = nameIn(has(start) ?? ""); return name && name !== "/dev/null" ? name.slice(2) : ""; }; // without "a/" or "b/"
    // Without any lines the name is only in the first one, two times. It is the same there: a file with a new name has lines of its own for that.
    const first = head.slice("diff --git ".length).split("\n")[0], twice = nameIn(first.slice(0, (first.length - 1) / 2)).slice(2);
    const moved = has("rename from "), old = moved === undefined ? undefined : nameIn(moved), path = moved === undefined ? side("\\+\\+\\+ ") || side("--- ") || twice : nameIn(has("rename to ") ?? "");
    const binary = /^(Binary files |GIT binary patch)/m.test(head), hidden = isSecret(path) || isSecret(old ?? ""), of = (sign: string) => lines.split("\n").filter((l) => l.startsWith(sign)).length;
    return { path, ...(old && { old }), kind: old ? "renamed" : has("new file mode ") !== undefined ? "added" : has("deleted file mode ") !== undefined ? "deleted" : "changed", plus: of("+"), minus: of("-"), binary, hidden, text: hidden || !lines ? null : shorten(lines) };
  });
}
export const readFiles = async (at: At, link: PrLink): Promise<PrFile[]> => toFiles(String((await run(at, "getBitbucketRepoPullRequestDiff", { ...inRepo(link.repo), prId: link.number }))?.diff ?? ""));
export const shownFiles = (files: PrFile[]) => files.slice(0, MAX_FILES);

/** The pull request of a branch: the open one, or else the last one. */
export async function findPull(at: At, { repo, branch }: Pushed): Promise<PrLink | null> {
  const { values = [] } = await run(at, "listBitbucketRepoPullRequests", { ...inRepo(repo), q: `source.branch.name="${branch}"`, pagelen: 20 }, ["values.id", "values.state"]), all: any[] = values.toSorted((a: any, b: any) => Number(b.state === "OPEN") - Number(a.state === "OPEN") || b.id - a.id);
  return all[0] ? { on: "bitbucket", repo, number: Number(all[0].id) } : null;
}
