import { query, type McpServerConfig, type McpServerStatus, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "./path.ts";
import { HOME } from "./paths.ts";
import { findProfile, isCodex, sessionEnv, type Profile } from "./profile.ts";
import { DIR, readState, writeState } from "./state.ts";

/*
 * The connections to Linear, Jira and Bitbucket that Claude Code has already. So Hwee needs no key and no login of its own.
 * One Claude Code for each profile makes the calls. It gets no message, so it uses no tokens, and it ends when nobody needs it.
 */
/** The ones with tickets. */
export type TicketService = "Linear" | "Jira";
export type Service = TicketService | "Bitbucket";
export const TICKETS: TicketService[] = ["Linear", "Jira"], SERVICES: Service[] = [...TICKETS, "Bitbucket"];
/** A connection counts by its address: anybody can give another one the name "linear". */
const ATLASSIAN = process.env.DASHBOARD_JIRA_HOST ?? "mcp.atlassian.com"; // Jira and Bitbucket share one connection
const HOSTS: Record<Service, string> = { Linear: process.env.DASHBOARD_LINEAR_HOST ?? "mcp.linear.app", Jira: ATLASSIAN, Bitbucket: ATLASSIAN };
/** All that Hwee may do. A connection can do much more, such as delete a ticket: what is not here never goes out. */
const MAY: Record<Service, string[]> = {
  Linear: ["ListTeams", "RetrieveEntities", "UpdateIssue", "PostComment"],
  Jira: ["getAccessibleAtlassianResources", "getJiraIssue", "listJiraIssueComments", "searchJiraIssuesUsingJql", "executeRead", "transitionJiraIssue", "addOrEditJiraIssueComment"],
  Bitbucket: ["executeRead"],
};
/** What Hwee also uses when the connection has it: your open tickets, for the to-do list. A connection without these is not odd, the list only shows less. */
const ALSO: Record<Service, string[]> = { Linear: ["GetCurrentUser", "ListIssues"], Jira: [], Bitbucket: [] };
/** One tool of Atlassian runs others by their name, so that name counts too. For Bitbucket they all only read. */
const MAY_RUN: Record<Service, string[]> = {
  Linear: [], Jira: ["listJiraProjects", "listJiraIssueTransitions"],
  Bitbucket: ["listBitbucketWorkspaces", "getBitbucketRepoPullRequest", "listBitbucketRepoPullRequests", "listBitbucketRepoPullRequestComments", "getBitbucketRepoPullRequestMergeability", "getBitbucketRepoPullRequestDiff", "listBitbucketRepoCommits", "listBitbucketRepoPipelines", "listBitbucketRepoCommitReports"],
};

/** "login": it must be connected again. "rights": you may not do this there. "busy": too many requests. "gone": there is no such ticket or pull request. "says": it has a reason of its own. "down": no answer, or one that says nothing. */
export type Trouble = "login" | "rights" | "busy" | "gone" | "says" | "down";
export class ServiceError extends Error {
  kind: Trouble;
  constructor(kind: Trouble, message: string) { super(message); this.kind = kind; }
}

/* ---------- your choice ---------- */
/** The services that Hwee leaves alone in a profile. Claude Code keeps its connection: only Hwee does not use it. In a file of its own, so a look at the connections never changes what you chose. */
const OFF = "tickets-off.json";
let off = readState<Record<Profile, Service[]>>(OFF, {});
export const isOff = (p: Profile, s: Service): boolean => Object.hasOwn(off, p) && off[p].includes(s);
/** The one that runs is connected to it, so it ends. */
export function setOff(p: Profile, some: Service[]): void { off = Object.fromEntries([...Object.entries(off).filter(([x]) => x !== p), ...(some.length ? [[p, some]] : [])]); writeState(OFF, off); endHelper(p); }
export const offText = (s: Service) => `${s} is disconnected in this profile. Connect it again in Settings, Connections.`;

/* ---------- one Claude Code ---------- */
export type Server = { name: string; status: McpServerStatus["status"]; host: string; /** Comes from the Claude account, not from this computer. */ account: boolean; /** Null: not known. */ tools: string[] | null };
export type Helper = { servers(): Promise<Server[]>; call(tool: string, args: object): Promise<any>; close(): void; /** Ends when it is gone. */ over: Promise<unknown> };
const hostOf = (config: object | undefined): string => { try { return new URL((config as { url: string }).url).host; } catch { return ""; } };

/** The connections to these services in the settings of the profile. Only these: the others start programs. They can hold a key, so they are never shown. */
function ownServers(p: Profile): Record<string, McpServerConfig> {
  let conf: any;
  try { conf = JSON.parse(readFileSync(join(findProfile(p)?.dir ?? HOME, ".claude.json"), "utf8")); } catch { return {}; }
  const out: Record<string, McpServerConfig> = {}, taken = new Set<string>();
  // One that you added in a project counts too: that is where Claude Code puts it when you do not say more.
  for (const some of [conf?.mcpServers, ...Object.values<any>(conf?.projects ?? {}).map((x) => x?.mcpServers)]) for (const [name, c] of Object.entries<any>(some ?? {})) {
    const host = hostOf(c);
    if ((c?.type === "http" || c?.type === "sse") && SERVICES.some((s) => HOSTS[s] === host && !isOff(p, s)) && !taken.has(host)) { out[name] = c; taken.add(host); }
  }
  return out;
}
const textOf = (r: any): string => (typeof r?.content === "string" ? r.content : (r?.content ?? []).map((c: any) => c?.text ?? "").join(""));
/** No settings: else it also starts every program that a session has, and those need four times the memory. */
async function startClaude(p: Profile): Promise<Helper> {
  mkdirSync(DIR, { recursive: true, mode: 0o700 }); // it starts there
  let finish = () => {};
  const idle = new Promise<void>((r) => { finish = r; });
  const q = query({ prompt: (async function* (): AsyncGenerator<SDKUserMessage> { await idle; })(), options: { cwd: DIR, env: sessionEnv(p), persistSession: false, settingSources: [], mcpServers: ownServers(p) } });
  const over = (async () => { try { for await (const _ of q); } catch { /* it is gone */ } })(), close = () => { finish(); q.close(); };
  // The SDK has this request in its types and not in its methods. An update of it can take the request away: a test looks for that.
  const request = (q as unknown as { request?: (r: object) => Promise<{ response: any }> }).request;
  try { await limit(q.initializationResult(), 30_000); if (typeof request !== "function") throw new ServiceError("down", "This version of Claude Code cannot lend its connections to Hwee."); } catch (e) { close(); throw e; }
  return {
    over, close,
    servers: async () => (await limit(q.mcpServerStatus(), 10_000)).map((s) => ({ name: s.name, status: s.status, host: hostOf(s.config), account: s.scope === "claudeai", tools: s.tools?.map((t) => t.name) ?? null })),
    call: async (tool, args) => {
      // Without the last word, a long answer is cut to what a model can read.
      const { response } = await request.call(q, { subtype: "mcp_call", tool, arguments: args, result_not_for_model: true });
      if (response?.structuredContent) return response.structuredContent;
      try { return JSON.parse(textOf(response)); } catch { return textOf(response); }
    },
  };
}
const LATE = new Error("no answer in time"), GONE = new Error("Claude Code ended");
const limit = <T>(ask: Promise<T>, ms: number): Promise<T> => { let timer: NodeJS.Timeout; return Promise.race([ask, new Promise<never>((_, no) => { timer = setTimeout(() => no(LATE), ms); })]).finally(() => clearTimeout(timer)); };

/* ---------- the ones that run ---------- */
const IDLE = 5 * 60_000;
let start = startClaude;
/** For the tests: a made-up Claude Code. */
export const startWith = (made: (p: Profile) => Promise<Helper>) => { start = made; };
type Run = { helper: Promise<Helper>; timer?: NodeJS.Timeout; /** Questions that wait for an answer. */ busy: number; /** Nobody new gets it: it ends after its last answer. */ last?: boolean };
const runs = new Map<Profile, Run>();
const close = (run: Run) => { clearTimeout(run.timer); run.helper.then((h) => h.close(), () => {}); };
/** The next question starts a new one: only that sees a new login or a new connection. */
export function endHelper(p: Profile): void {
  const run = runs.get(p);
  if (!run) return;
  runs.delete(p);
  if (run.busy) run.last = true; else close(run);
}
export const endHelpers = () => { for (const run of runs.values()) close(run); runs.clear(); };
/** It ends 5 minutes after the last question. When it dies, the next question starts a new one. */
async function use<T>(p: Profile, ask: (h: Helper) => Promise<T>): Promise<T> {
  let run = runs.get(p);
  if (!run) {
    const made: Run = run = { helper: start(p), busy: 0 }, gone = () => { if (runs.get(p) === made) { runs.delete(p); clearTimeout(made.timer); } };
    runs.set(p, made); made.helper.then((h) => h.over.then(gone, gone), gone);
  }
  clearTimeout(run.timer); run.busy++;
  try { const h = await run.helper; return await Promise.race([ask(h), h.over.then(() => { throw GONE; }, () => { throw GONE; })]); }
  finally { const mine = run; if (!--mine.busy) { if (mine.last) close(mine); else if (runs.get(p) === mine) { mine.timer = setTimeout(() => { if (runs.get(p) === mine) endHelper(p); }, IDLE); mine.timer.unref(); } } }
}

/* ---------- which connection ---------- */
/** "on": it works. "login": you must log in again. "none": Claude has no such connection. "odd": it has none of the tools that Hwee knows. "down": it does not answer now. "off": you disconnected it in Hwee. */
export type State = "on" | "login" | "none" | "odd" | "down" | "off";
const RANK: Server["status"][] = ["connected", "pending", "needs-auth", "failed", "disabled"], STATE: Record<Server["status"], State> = { connected: "on", pending: "down", "needs-auth": "login", failed: "down", disabled: "none" };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type Found = Record<Service, { state: State; server: string }>;
/** Which connection each service has. One of this computer goes before one of the account, and `was`, the one from last time, goes before both: another one can be another workspace. */
export const findServers = async (p: Profile, was: Partial<Record<Service, string>> = {}): Promise<Found> => isCodex(p) ? Object.fromEntries(SERVICES.map((s) => [s, { server: "", state: "none" }])) as Found : use(p, async (h) => {
  // The ones of the account come about a second later than the others, and all together.
  const of = (all: Server[], s: Service) => all.filter((x) => x.host === HOSTS[s]), from = Date.now(), some = SERVICES.filter((s) => !isOff(p, s));
  let all = await h.servers();
  while (Date.now() - from < 12_000 && (all.some((x) => x.status === "pending" && some.some((s) => x.host === HOSTS[s])) || (Date.now() - from < 5_000 && !all.some((x) => x.account) && some.some((s) => !of(all, s).length)))) { await wait(250); all = await h.servers(); }
  return Object.fromEntries(SERVICES.map((s) => {
    const best = of(all, s).sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status) || Number(b.name === was[s]) - Number(a.name === was[s]) || Number(a.account) - Number(b.account))[0];
    return [s, { server: best?.name ?? "", state: !best ? "none" : best.status === "connected" && best.tools && !MAY[s].every((t) => best.tools!.includes(t)) ? "odd" : STATE[best.status] }];
  })) as Found;
});

/* ---------- questions ---------- */
/** A service said to wait: until then it gets no more requests from this profile. */
const waits = new Map<string, number>();
const AGAIN = (s: Service) => `Claude is not connected to ${s} any more. Connect it again.`, BUSY = (s: Service) => `${s} got too many requests. Try again in a minute.`;
/** `tool` runs on `server`. An error never holds what was asked. */
export async function ask(p: Profile, service: Service, server: string, tool: string, args: Record<string, unknown>): Promise<any> {
  if (!(MAY[service].includes(tool) || ALSO[service].includes(tool)) || (tool === "executeRead" && !MAY_RUN[service].includes(String(args.name)))) throw new Error(`Hwee may not use ${tool}.`);
  if (isOff(p, service)) throw new ServiceError("down", offText(service));
  const name = `${p} ${service}`;
  if ((waits.get(name) ?? 0) > Date.now()) throw new ServiceError("busy", BUSY(service));
  try { return await use(p, (h) => limit(h.call(`mcp__${server.replace(/[^\w-]/g, "_")}__${tool}`, args), 30_000)); } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (e === LATE || e === GONE) throw new ServiceError("down", `${service} did not answer.`);
    const is = await use(p, (h) => h.servers()).then((all) => all.find((x) => x.name === server)?.status, () => undefined);
    if (is === "needs-auth" || is === "disabled") throw new ServiceError("login", AGAIN(service));
    const error = read(e as Error, service);
    if (error.kind === "busy") waits.set(name, Date.now() + 60_000);
    throw is === "connected" || error.kind !== "says" ? error : new ServiceError("down", `${service} did not answer.`);
  }
}
/** The services give a number, or only words. */
function read(e: Error, service: Service): ServiceError {
  let text = e?.message ?? "", code = 0;
  const from = text.indexOf("{"); // Claude Code can put its own words before the answer
  if (from >= 0) try { const body = JSON.parse(text.slice(from)); code = Number(body.statusCode ?? body.status) || 0; text = String(body.message ?? body.error ?? text); } catch { /* only words */ }
  if (/^Tool\b.*\bnot found/i.test(text)) return new ServiceError("down", `The connection to ${service} has other tools now. Look again in Settings, Connections.`);
  const is = (n: number, words: RegExp) => code === n || (!code && words.test(text));
  if (is(429, /rate.?limit|too many requests/i)) return new ServiceError("busy", BUSY(service));
  if (is(401, /unauthori[sz]ed|authentication|re-?auth|token (has )?expired/i)) return new ServiceError("login", AGAIN(service));
  if (is(403, /forbidden|permission/i)) return new ServiceError("rights", `${service} does not let you do this.`);
  if (code === 404) return new ServiceError("gone", `${service} has no such ${service === "Bitbucket" ? "pull request" : "ticket"}, or you cannot see it.`);
  if (code >= 500 || /timed? ?out|fetch failed|network|socket|ECONN|not connected|connection closed|aborted/i.test(text)) return new ServiceError("down", `${service} did not answer.`);
  const line = text.replace(/\s+/g, " ").trim();
  return line ? new ServiceError("says", `${service} says: ${line.length > 200 ? `${line.slice(0, 200)}…` : line}`) : new ServiceError("down", `${service} answered with an error.`);
}
