/*
 * A made-up Linear, Jira and Bitbucket for the tests, with the answers of the real tools in September 2026, and of Bitbucket in December 2026. They refuse an input that the real ones refuse,
 * so a wrong name of a field fails here and not at your ticket.
 */
export type Ask = { on: string; tool: string; args: any };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, uid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const bad = (why: string): never => { throw new Error(`Input validation error: ${why}`); };
const only = (o: any, must: string[], may: string[] = []) => { for (const k of Object.keys(o)) if (![...must, ...may].includes(k)) bad(`Unrecognized key ${k}`); for (const k of must) if (o[k] === undefined) bad(`${k} is required`); };

/** What the changes made of a ticket. "lose": the change is made, but its answer gets lost. "late": the service shows a change only later. */
export const world: { lose: boolean; late: boolean; state: Record<string, string>; talk: Record<string, { id: string; text: string; at: string; internal?: boolean }[]>; /** So many comments a ticket has at the start. */ many: number; n: number } = { lose: false, late: false, state: {}, talk: {}, many: 2, n: 0 };
export const PLACES = { space: "shop", teams: ["ENG", "OPS"], site: "acme.atlassian.net", cloud: uid(77), projects: [["SHOP", "software"], ["HELP", "service_desk"]] };

/* ---------- Linear ---------- */
export const STATES = [["s-done", "Done", "completed", 1], ["s-dup", "Duplicate", "duplicate", 1], ["s-review", "In Review", "started", 2], ["s-doing", "In Progress", "started", 1], ["s-triage", "Triage", "triage", 0], ["s-back", "Backlog", "backlog", 0]].map(([, name, stateType, position], i) => ({ id: uid(i + 1), name: name as string, stateType: stateType as string, position: position as number }));
export const stateId = (name: string) => STATES.find((s) => s.name === name)!.id;
/** The id of a ticket in Linear, and back. */
export const refOf = (id: string) => uid(id.split("").reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 90_000_000, 7)); const byRef = new Map<string, string>();
const linearTalk = (id: string) => [...(world.many === 2 ? [{ id: uid(501), createdAt: "2026-12-21T08:00:00.000Z", author: { id: "u2", type: "user", name: "dev-two" }, authorName: "dev-two", botActor: null, body: "First", replies: [{ id: uid(503), createdAt: "2026-12-22T09:30:00.000Z", author: { id: "u1", type: "user", name: "dev-one" }, body: "An answer", replies: [] }] }, { id: uid(502), createdAt: "2026-12-22T08:00:00.000Z", author: null, authorName: null, botActor: { name: "GitHub" }, body: "Second", replies: [] }]
  : Array.from({ length: world.many }, (_, i) => ({ id: uid(1_000 + i), createdAt: new Date(Date.UTC(2026, 10, 1) + i * 3_600_000).toISOString(), author: { name: "dev-two" }, authorName: "dev-two", botActor: null, body: `Number ${i + 1}`, replies: [] }))), ...(world.late ? [] : world.talk[id] ?? []).map((c) => ({ id: c.id, createdAt: c.at, author: { name: "dev-one" }, authorName: "dev-one", botActor: null, body: c.text, replies: [] }))];
export function issue(id: string, more: object = {}): any {
  const ref = refOf(id), now = STATES.find((s) => s.name === (world.late ? "In Review" : world.state[id] ?? "In Review"))!; byRef.set(ref, id);
  return { id: ref, identifier: id, url: `https://linear.app/shop/issue/${id}/make-the-total-right`, title: "Make the total right", description: `It is **wrong**, see <issue id="${uid(9)}" label="ENG-9" href="https://linear.app/shop/issue/ENG-9/other" />.`, status: now.name, statusType: now.stateType, priority: "High", assignee: { id: uid(8), name: "dev-one" }, team: { id: uid(7), key: id.split("-")[0], issueStates: STATES }, updatedAt: "2026-12-22T09:00:00.000Z",
    attachments: [{ title: "Fix the total", url: "https://github.com/me/shop/pull/42" }, { title: "A page", url: "https://example.com/pull/1x" }, { title: "Bad", url: "javascript:alert(1)//pull/1" }], ...more };
}
/** The tickets of the one who is logged in: one that is worked on, one with low priority that waits, one without a priority, an urgent one that nobody started. And three that are not work for now: in the backlog, in triage, and finished. */
export const MINE: [id: string, more: object][] = [["ENG-1", { title: "Make the total right", status: "In Progress", statusType: "started", priority: "High", updatedAt: "2026-12-22T09:00:00.000Z" }], ["ENG-2", { title: "Tidy the notes", status: "Todo", statusType: "unstarted", priority: "Low", updatedAt: "2026-12-21T09:00:00.000Z" }], ["OPS-4", { title: "Renew the certificate", status: "Todo", statusType: "unstarted", priority: "No priority", updatedAt: "2026-12-20T09:00:00.000Z" }], ["ENG-6", { title: "Some day", status: "Backlog", statusType: "backlog", priority: "High" }], ["OPS-5", { title: "Not looked at yet", status: "Triage", statusType: "triage", priority: "High" }], ["OPS-7", { title: "Pay the invoice", status: "Todo", statusType: "unstarted", priority: "Urgent", updatedAt: "2026-12-19T09:00:00.000Z" }], ["ENG-3", { title: "An old one", status: "Done", statusType: "completed", priority: "Urgent" }]];
const ME = uid(8);
const linear: Record<string, (a: any) => unknown> = {
  GetCurrentUser: (a) => { only(a, [], ["select"]); return { user: { id: ME } }; },
  ListIssues: (a) => {
    only(a, ["view"], ["limit", "skip", "orderBy", "select"]); only(a.view, ["type", "userId", "facet"]); if (a.view.type !== "User" || a.view.userId !== ME || a.view.facet !== "assigned") bad("view");
    for (const k of Object.keys(a.select ?? {})) if (!(k in issue("ENG-1"))) bad(`Unknown field ${k}`);
    const all = MINE.map(([id, more]) => { const whole = issue(id, more), out: any = { id: whole.id }; for (const k of Object.keys(a.select ?? { identifier: true, title: true })) out[k] = whole[k]; return out; }), from = a.skip ?? 0, some = all.slice(from, from + (a.limit ?? 25));
    return { page: { offset: from, count: some.length, hasMore: from + some.length < all.length }, issues: some };
  },
  ListTeams: (a) => { only(a, [], ["limit", "skip", "select"]); const all = PLACES.teams.map((key, i) => ({ id: uid(60 + i), key, url: `https://linear.app/${PLACES.space}/team/${key}/all` })), from = a.skip ?? 0; return { totalCount: all.length, page: { offset: from, count: all.length - from, hasMore: false }, teams: all.slice(from) }; },
  RetrieveEntities: (a) => {
    only(a, ["entities"], ["selectByType"]); if (a.entities.length > 10) bad("Too many entities");
    const pick = a.selectByType.Issue; for (const k of Object.keys(pick)) if (!(k in issue("ENG-1")) && k !== "comments") bad(`Unknown field ${k}`);
    return { entities: a.entities.map((e: any) => (only(e, ["type", "id"]), e.id)).filter((id: string) => !/-(404|9)$/.test(id)).map((id: string) => {
      const all = issue(id), out: any = { id: all.id }; for (const k of Object.keys(pick)) out[k] = all[k];
      if (pick.comments) { const talk = linearTalk(id), { offset, limit } = pick.comments; out.comments = { page: { offset, count: Math.min(limit, talk.length - offset), totalCount: talk.length, hasMore: talk.length > offset + limit }, items: talk.slice(offset, offset + limit) }; }
      return out;
    }) };
  },
  UpdateIssue: (a) => { only(a, ["issue"], ["state"]); if (!UUID.test(a.issue.id) || !UUID.test(a.state.id)) bad("Invalid uuid"); world.state[byRef.get(a.issue.id)!] = STATES.find((s) => s.id === a.state.id)!.name; return { ok: true }; },
  // It writes the address of a ticket in its own way, as the real one does.
  PostComment: (a) => { only(a, ["body", "target"]); only(a.target, ["type", "id"]); if (a.target.type !== "Issue" || !UUID.test(a.target.id)) bad("Invalid target"); (world.talk[byRef.get(a.target.id)!] ??= []).push({ id: uid(2_000 + ++world.n), at: new Date().toISOString(), text: a.body.replace(/https:\/\/linear\.app\/shop\/issue\/([A-Z]+-\d+)\S*/g, '<issue id="x" label="$1" href="$&" />') }); return { ok: true }; },
};

/* ---------- Bitbucket: a part of the connection of Jira ---------- */
const HASH = (c: string) => c.repeat(40), ann = { display_name: "Ann", account_id: "1:a" }, bob = { display_name: "Bob", account_id: "1:b" };
export const DIFF = `diff --git a/src/total.ts b/src/total.ts\nindex 1..2 100644\n--- a/src/total.ts\n+++ b/src/total.ts\n@@ -1,2 +1,2 @@\n const a = 1;\n-old\n+new\ndiff --git a/docs/new.md b/docs/new.md\nnew file mode 100644\n--- /dev/null\n+++ b/docs/new.md\n@@ -0,0 +1 @@\n+Hello\n`;
const pull = (id: number, more: object = {}) => ({ id, title: `Number ${id}`, state: "OPEN", draft: false, author: ann, summary: { raw: "Fixes it. Ask @{1:b}, see [a page](https://example.com){: data-inline-card='' }" }, source: { branch: { name: `fix-${id}` }, commit: { hash: HASH("a").slice(0, 12) }, repository: { full_name: "acme/shop" } }, destination: { branch: { name: "main" }, commit: { hash: HASH("b").slice(0, 12) } },
  created_on: "2026-12-20T08:00:00+00:00", updated_on: "2026-12-22T08:00:00+00:00", task_count: 0, participants: [], links: { html: { href: `https://bitbucket.org/acme/shop/pull-requests/${id}` } }, ...more });
/** `fails`: what one question answers instead. `gone`: the branches were deleted after the merge. */
export const bucket: { workspaces: string[]; pulls: Record<number, any>; talk: any[]; runs: any[]; reports: any[]; clean: string; gone: boolean; fails: Record<string, Error> } = { workspaces: ["acme"], clean: "PASSED", gone: false, fails: {}, reports: [],
  pulls: { 7: pull(7, { task_count: 2, participants: [{ state: "approved", participated_on: "2026-12-21T10:00:00+00:00", user: bob }, { state: null, user: ann }] }), 8: pull(8, { state: "MERGED", closed_by: bob, merge_commit: { hash: HASH("c").slice(0, 12) } }), 9: pull(9, { state: "DECLINED", participants: [{ state: "changes_requested", participated_on: "2026-12-21T10:00:00+00:00", user: bob }] }), 10: pull(10, { draft: true, source: { branch: { name: "main" }, commit: { hash: "e".repeat(12) }, repository: { full_name: "someone/shop" } } }), 11: pull(11, { state: "SUPERSEDED" }) },
  talk: [{ id: 1, created_on: "2026-12-21T09:00:00+00:00", deleted: false, pending: false, content: { raw: "Is this right, @{1:a} and @{9:z}?" }, inline: { path: "src/total.ts", to: 12 }, user: bob }, { id: 2, deleted: true, created_on: "2026-12-21T09:01:00+00:00", content: { raw: "gone" }, user: bob }, { id: 3, pending: true, created_on: "2026-12-21T09:01:00+00:00", content: { raw: "not sent" }, user: bob }, { id: 4, created_on: "2026-12-21T11:00:00+00:00", content: { raw: "Yes" }, user: null }],
  runs: [["pull-requests", "**", 5, "COMPLETED", "SUCCESSFUL"], ["pull-requests", "**", 4, "COMPLETED", "FAILED"], ["branches", "fix-*", 3, "IN_PROGRESS", ""], ["custom", "nightly", 2, "COMPLETED", "STOPPED"]].map(([type, pattern, n, name, result]) => ({ build_number: n, state: { name, ...(result && { result: { name: result } }) }, created_on: `2026-12-22T08:0${n}:00Z`, duration_in_seconds: 60, target: { selector: { type, pattern } } })) };
const missing = (): never => { throw new Error(JSON.stringify({ error: true, message: "Not found", statusCode: 404 })); };
const inRepo = (i: any, must: string[] = [], may: string[] = []) => { only(i, ["workspaceId", "repoId", ...must], may); if (!bucket.workspaces.includes(i.workspaceId)) throw new Error("Bitbucket workspace: {1} isn't explicitly granted by the user."); if (i.repoId !== "shop") missing(); };
const one = (i: any, may: string[] = []) => { inRepo(i, ["prId"], may); if (typeof i.prId !== "number") bad("prId"); return bucket.pulls[i.prId] ?? missing(); };
const commit = (c: string, message: string, date: string) => ({ hash: HASH(c), message: `${message}\n\nMore.`, date, author: c === "a" ? { raw: "Ann <ann@example.com>", user: ann } : { raw: "Build Robot <robot@example.com>" } });
const bitbucket: Record<string, (i: any) => any> = Object.fromEntries(Object.entries<(i: any) => any>({
  listBitbucketWorkspaces: (i) => { only(i, [], ["limit", "page"]); return { values: bucket.workspaces.map((slug) => ({ uuid: "{1}", slug })) }; },
  getBitbucketRepoPullRequest: (i) => one(i),
  listBitbucketRepoPullRequests: (i) => { inRepo(i, [], ["q", "state", "pagelen"]); const branch = /^source\.branch\.name="([^"]+)"$/.exec(i.q)?.[1] ?? bad("q"); return { values: Object.values(bucket.pulls).filter((p) => p.source.branch.name === branch) }; },
  listBitbucketRepoPullRequestComments: (i) => { one(i, ["pagelen", "page"]); return { values: i.prId === 7 ? bucket.talk : [], size: 4 }; },
  getBitbucketRepoPullRequestMergeability: (i) => { one(i); return { values: [{ type: "git_mergeability_check", status: bucket.clean, blocking: true }] }; },
  getBitbucketRepoPullRequestDiff: (i) => { one(i); return { diff: DIFF }; },
  listBitbucketRepoCommits: (i) => { inRepo(i, ["include", "exclude", "pagelen"]); return { values: i.include.startsWith("c") ? [commit("c", "All in one", "2026-12-22T08:00:00+00:00")] : bucket.gone || !i.include.startsWith("a") ? [] : [commit("a", "Second", "2026-12-21T08:00:00+00:00"), commit("d", "First", "2026-12-20T08:00:00+00:00")] }; },
  listBitbucketRepoPipelines: (i) => { inRepo(i, ["targetCommitHash"], ["sort", "pagelen"]); return { values: i.targetCommitHash === HASH("a") ? bucket.runs : [] }; },
  listBitbucketRepoCommitReports: (i) => { inRepo(i, ["commitHash"]); return { values: bucket.reports }; },
}).map(([name, run]) => [name, (i: any) => { if (bucket.fails[name]) throw bucket.fails[name]; return run(i); }]));
/** The real one leaves out what nobody asked for, so a field that is missing in the question is missing here too. */
function fieldsOf(all: any, fields?: string[]): any {
  if (!fields) return all;
  if (fields.length > 50) bad("responseFields");
  const pick = (from: any, paths: string[][]): any => {
    if (Array.isArray(from)) return from.map((x) => pick(x, paths));
    if (from === null || typeof from !== "object") return from;
    const out: any = {}; for (const key of new Set(paths.map((p) => p[0]))) if (key in from) { const deep = paths.filter((p) => p[0] === key); out[key] = deep.some((p) => p.length === 1) ? from[key] : pick(from[key], deep.map((p) => p.slice(1))); }
    return out;
  };
  return pick(all, fields.map((f) => f.split(".")));
}

/* ---------- Jira ---------- */
const JSTATES: Record<string, [name: string, group: string]> = { "11": ["To Do", "new"], "21": ["In Progress", "indeterminate"], "22": ["In Progress", "indeterminate"], "31": ["Done", "done"], "41": ["In Review", "indeterminate"] };
const jstate = (name: string) => { const [, group] = Object.values(JSTATES).find(([n]) => n === name)!; return { id: "1", name, statusCategory: { key: group } }; };
const jnow = (key: string) => jstate(world.late ? "In Review" : world.state[key] ?? "In Review");
const at = (a: any, may: string[], must: string[] = []) => { only(a, ["cloudId", ...must], may); if (a.cloudId !== PLACES.cloud) throw new Error(JSON.stringify({ error: true, message: "Unknown site", statusCode: 404 })); };
const exists = (key: string) => { if (/-404$/.test(key)) throw new Error(JSON.stringify({ error: true, message: `Issue "${key}" not found`, statusCode: 404 })); };
/** The form since 28 December 2026. Only the view "full" has the key of a status group and the kind of project, and then only the fields that you ask for. */
const jnode = (key: string, { view, fields }: { view?: string; fields?: string[] }) => {
  const now = jnow(key), full = view === "full", all: Record<string, unknown> = { summary: "The basket is empty", description: "After **login**", status: full ? now : { name: now.name, statusCategory: { name: "In Progress" } }, priority: { name: "Medium" }, assignee: { displayName: "dev-one" }, updated: "2026-12-22T09:00:00.000+0100", ...(full && { project: { key: key.split("-")[0], projectTypeKey: PLACES.projects.find(([k]) => k === key.split("-")[0])?.[1] ?? "software" } }) };
  return { id: "1", key, fields: Object.fromEntries(Object.entries(all).filter(([k]) => !fields || fields.includes(k))) };
};
/** What Hwee asks for the tickets that are yours. */
export const JQL_MINE = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";
const jira: Record<string, (a: any) => unknown> = {
  getAccessibleAtlassianResources: (a) => { only(a, []); return { data: { resources: [{ cloudId: uid(78), url: "https://docs-only.atlassian.net", products: [{ id: "confluence" }] }, { cloudId: PLACES.cloud, url: `https://${PLACES.site}`, products: [{ id: "jira" }, { id: "confluence" }] }] } }; },
  executeRead: (a) => {
    if (a.name in bitbucket) { only(a, ["name", "inputs"], ["responseFields"]); return { data: fieldsOf(bitbucket[a.name](a.inputs), a.responseFields) }; }
    at(a, [], ["name", "inputs"]);
    if (a.name === "listJiraProjects") { only(a.inputs, [], ["maxResults", "startAt"]); return { data: { values: PLACES.projects.map(([key, projectTypeKey]) => ({ id: "1", key, name: key, projectTypeKey })), isLast: true, total: 2 } }; }
    if (a.name === "listJiraIssueTransitions") { only(a.inputs, ["issueIdOrKey"]); exists(a.inputs.issueIdOrKey); return { data: { transitions: Object.entries(JSTATES).map(([id, [name]]) => ({ id, name: `To ${name}`, to: jstate(name), hasScreen: false, isAvailable: true })) } }; }
    return bad(`Unknown operation ${a.name}`);
  },
  getJiraIssue: (a) => { at(a, ["view", "fields"], ["issueIdOrKey"]); exists(a.issueIdOrKey); return { data: { appliedContentFormat: "markdown", ...jnode(a.issueIdOrKey, a) } }; },
  listJiraIssueComments: (a) => { at(a, ["maxResults", "orderBy"], ["issueIdOrKey"]); exists(a.issueIdOrKey); if (a.orderBy !== "-created") bad("orderBy"); const all = [{ id: "100", author: { displayName: "dev-two" }, body: "I see it too", created: "2026-12-21T08:00:00.000+0100" }, ...(world.late ? [] : world.talk[a.issueIdOrKey] ?? []).map((c) => ({ id: c.id, author: { displayName: "dev-one" }, body: c.text, created: c.at }))].reverse(); return { data: { total: all.length, isLast: true, comments: all.slice(0, a.maxResults) } }; },
  searchJiraIssuesUsingJql: (a) => { at(a, ["maxResults", "fields", "view"], ["jql"]); const keys = a.jql === JQL_MINE ? ["SHOP-5", "HELP-6"] : /^key in \(((?:[A-Z][A-Z0-9_]*-\d+(?:, )?)+)\)$/.exec(a.jql)?.[1].split(", ") ?? bad("jql"); return { data: { isLast: true, appliedContentFormat: "markdown", issues: keys.filter((k) => !/-404$/.test(k)).map((k) => jnode(k, a)) } }; },
  transitionJiraIssue: (a) => { at(a, ["transition"], ["issueIdOrKey"]); only(a.transition, ["id"]); world.state[a.issueIdOrKey] = JSTATES[a.transition.id][0]; return { ok: true }; },
  addOrEditJiraIssueComment: (a) => { at(a, ["jsmCommentType"], ["issueIdOrKey", "commentBody"]); (world.talk[a.issueIdOrKey] ??= []).push({ id: String(200 + ++world.n), at: new Date().toISOString(), text: a.commentBody, internal: a.jsmCommentType === "internalNote" }); return { ok: true }; },
};
export const WRITES = ["UpdateIssue", "PostComment", "transitionJiraIssue", "addOrEditJiraIssueComment"];
/** The answer of the tool, as Claude Code gives it. */
export function claude({ tool, args }: Ask): unknown {
  const run = linear[tool] ?? jira[tool];
  if (!run) throw new Error(`Tool ${tool} not found`);
  const out = run(args);
  if (world.lose && WRITES.includes(tool)) throw new Error("fetch failed");
  return JSON.parse(JSON.stringify(out));
}
/** Every tool, for a server that must have a list. */
export const TOOLS = { linear: Object.keys(linear), jira: Object.keys(jira) };
