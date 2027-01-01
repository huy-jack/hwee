import { HttpError } from "./http.ts";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join, slash, WINDOWS } from "./path.ts";
import { shellName } from "./windows.ts";
import type { Readable, Writable } from "node:stream";
import { query, type CanUseTool, type EffortLevel, type HookCallbackMatcher, type McpServerConfig, type McpServerStatus, type Options, type PermissionResult, type PermissionUpdate, type Query, type SDKRateLimitInfo, type SDKUserMessage, type SlashCommand } from "@anthropic-ai/claude-agent-sdk";
import type { Uses } from "./door.ts";
import { BROWSER_TOOL, ENDED, Hold, LEAVES, OTHER, PASSWORD } from "./hold.ts";
import { codexCatalog, codexQuery, type CodexModel } from "./codex.ts";
import { chosenFor, rememberChosen, renewChosen, effortOf } from "./chosen.ts";
import { freshName, knownBrowser, MINE, MINE_TOOL, mineServer, ownServers, PROFILES, rememberBrowser, STARTED } from "./own.ts";
import { endedText, groupState, start } from "./contain.ts";
import { CODEX_EFFORTS, EFFORTS, type Effort, type Mode } from "./modes.ts";
import { claudeEnv, dirOf, FILES_DIR, isCodex, sessionEnv, type Profile } from "./profile.ts";
import type { Open } from "./reopen.ts";
import type { Ask, Names, Option, Session } from "./sessions.ts";
import { isGood, stopOf, stopOfRetry, type Stop } from "./stop.ts";
import { runShell, type Shell } from "./shell.ts";
import { readTodos, RUNS_ON, statusLine, toItems, toolDiff, type Item, type Todo } from "./transcript.ts";

export type Pending = {
  requestId: string; tool: string; input: Record<string, unknown>; reason?: string; diff?: string;
  /** What "Always allow in this session" would allow. Empty when Claude Code does not offer it. */
  always: string[];
};
export type Photo = { type: "image/jpeg"; data: string; thumb: string };
/** A subagent or command that runs now. */
export type Work = { id: string; kind: string; title: string; detail: string; background: boolean };
type Limit = { used: number; resets: string | null } | null;
/** The numbers of the terminal's status line. Null means not known yet, or not part of the plan. */
/** Claude Code can stay silent, and then a panel would load for ever. */
const inTime = <T>(answer: Promise<T>): Promise<T> => Promise.race([answer, new Promise<never>((_, no) => setTimeout(() => no(new Error("Claude Code did not answer in 15 seconds. Try again.")), 15_000).unref())]);

export type McpServer = { name: string; status: McpServerStatus["status"]; error: string; from: string; tools: number; names?: string[] };
/** Never the config: it can hold keys. An error text can quote an address with a key in it, so addresses lose what follows "?" and any login. */
export function toMcpServer(s: McpServerStatus): McpServer {
  const error = (s.error ?? "").replace(/(\w+:\/\/)[^\s/@]*@/g, "$1").replace(/(\w+:\/\/[^\s?#"']*)[?#][^\s"']*/g, "$1").replace(/\s+/g, " ").trim().slice(0, 300);
  return { name: s.name, status: s.status, error, from: s.source ?? s.scope ?? "", tools: s.tools?.length ?? 0 };
}

/** How a session that comes from another profile begins. Only an answer of Claude proves that its account works. */
export type First = { ok: true } | { ok: false; why: string; stop: Stop | null; cancelled?: true };
/** What a restart cut off: the messages Claude had not read yet. Null when nothing was. */
export type Halted = { unsent: string[]; codex?: true } | null;
export type Meter = { model: string; context: number | null; cost: number | null; fiveHour: Limit; sevenDay: Limit };
export type LiveEvent =
  | { type: "item"; item: Item }
  | { type: "delta"; text: string }
  | { type: "pending"; pending: Pending[] }
  | { type: "status"; status: Session["status"]; mode: Mode; model: string; effort: string; title: string; cwd: string; halted: Halted; /** Not there from an older session service. */ stop: Stop | null }
  | { type: "delivered"; uuid: string; mid?: boolean } | { type: "takenback"; uuid: string }
  | { type: "work"; work: Work[] }
  | { type: "todos"; todos: Todo[] }
  | { type: "meter"; meter: Meter }
  | { type: "output"; id: string; /** What came since the last one. */ text: string }
  | { type: "shell"; id: string; output: string; failed: boolean }
  | { type: "suggestion"; text: string }
  | { type: "moved"; id: string }
  | { type: "closed" };

/** For 24 GB: 1 heavy session at 6 GB and 19 light ones at 0.3 GB (measured) need 12 of the 16 GB of units/dashboard.slice. With 2 heavy ones it is 17.4 GB, and part of it goes to swap. */
export const MAX_LIVE = 20;
/** A message waits this long for a command that runs: most commands end by then, and Claude reads the output first. */
const SHELL_WAIT_MS = 5_000;
export const live = new Map<string, LiveSession>();

/** Each /clear, until the page service has moved your marks to the new id. It alone writes them. */
export let moves: { n: number; from: string; to: string }[] = [];
let moved = 0;
export function dropMoves(upTo: number): void { moves = moves.filter((m) => m.n > upTo); }

/** Nothing runs or waits, and nothing happened for so long. */
export const isUnused = (s: { status: string; work: unknown[]; updatedAt: number }, hours: number, at = Date.now()) => hours > 0 && s.status === "idle" && !s.work.length && at - s.updatedAt >= hours * 3_600_000;

export type Stops = { status: Session["status"]; /** What runs in the background, by name. */ work: string[] };
/** What ends when this session closes. Null: nothing, so it can close without a question. */
export const whatStops = (s: { status: Session["status"]; workNow: Work[] }): Stops | null => (s.status === "idle" && !s.workNow.length ? null : { status: s.status, work: s.workNow.map((w) => w.title) });

/** The suggested rules, limited to this session. Settings files are never changed from the dashboard. */
export function sessionRules(suggestions: PermissionUpdate[] = []): { updates: PermissionUpdate[]; labels: string[] } {
  const updates: PermissionUpdate[] = [];
  const labels: string[] = [];
  for (const s of suggestions) {
    if (s.type === "addRules" && s.behavior === "allow") labels.push(...s.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : `every ${r.toolName} call`)));
    else if (s.type === "addDirectories") labels.push(...s.directories.map((d) => `files in ${d}`));
    else if (s.type === "setMode" && s.mode === "acceptEdits") labels.push("all file edits");
    else continue;
    updates.push({ ...s, destination: "session" });
  }
  return { updates, labels };
}

/** The choices of a question that a card of the list can show completely. Undefined: it needs the full view, for more than one answer, or for something that is long, hidden or not known here. */
function listOptions(questions: unknown): Option[] | undefined {
  if (!Array.isArray(questions) || questions.length !== 1) return undefined;
  const { question, multiSelect, options } = (questions[0] ?? {}) as { question?: unknown; multiSelect?: unknown; options?: unknown };
  const isPlain = (t: unknown): t is string => typeof t === "string" && !/[^\P{C}\n\t]/u.test(t);
  if (multiSelect || !isPlain(question) || !question.trim() || question.length > 300 || !Array.isArray(options) || options.length < 2 || options.length > 4) return undefined;
  const all = options.map((o) => (o ?? {}) as Record<string, unknown>).map(({ label, description = "", ...rest }) => (!Object.keys(rest).length && isPlain(label) && label.trim() && label.length <= 80 && isPlain(description) ? { label, description } : null));
  const fit = all.filter((o) => o !== null);
  return fit.length === all.length && new Set(fit.map((o) => o.label)).size === fit.length && fit.reduce((n, o) => n + o.label.length + o.description.length, 0) <= 600 ? fit : undefined;
}

/** The first open request, short enough for the session list. */
export function listAsk(pending: Pending[]): Ask | undefined {
  const p = pending[0];
  if (!p) return undefined;
  const { command, file_path, questions } = p.input as { command?: unknown; file_path?: unknown; questions?: { question?: unknown }[] };
  const text = [command, file_path, questions?.[0]?.question].find((t) => typeof t === "string") as string | undefined ?? "";
  // Only a short, plain command can be judged from the list. An option or a hidden character needs the full view.
  const plain = Object.keys(p.input).every((k) => ["command", "description", "timeout"].includes(k)) && !/[^\P{C}\n\t]/u.test(text);
  const whole = (p.tool === "Bash" || p.tool === "PowerShell") && command === text && plain && text.trim() !== "" && text.length <= 300 && text.split("\n").length <= 8;
  const options = p.tool === "AskUserQuestion" ? listOptions(questions) : undefined;
  return { requestId: p.requestId, tool: p.tool, text: text.slice(0, 300), whole, more: pending.length - 1, ...(options && { options }) };
}

/** The page puts a Run button on every such block, so a block must be ready to run as it is. */
const SHELL = shellName() || "bash";
const RUN_RULE = `The user reads your answers in a web page. Each fenced block marked ${SHELL} has a Run button there: it runs the whole block with ${{ bash: WINDOWS ? "Git Bash" : "bash", powershell: "PowerShell" }[SHELL]} on this computer, in this session's folder, for at most 2 minutes. So when you give the user a command to run, put it in its own ${SHELL} block, complete and ready to run: one task for each block, without a prompt sign, output or explanation in it. Write a part that the user must fill in as <name>. Mark a block as text when it is an example, output, or a command for another computer.`;
/** Claude cannot log in for you, and must not ask for a password in the conversation: that is saved. */
const BROWSER_RULE = `The user can see and use the browser of your Playwright tools from this web page, with the Browser button. When a page needs something that only the user can do (log in, a password, a code, a captcha, a payment), never ask for the secret itself. Leave the browser open on that page, then call AskUserQuestion: one question, with exactly the options "Done" and "Skip this". Say in one short sentence which site it is and what it needs, for example "shop.example.com needs your login." Do not explain any buttons: the page shows them. After the answer, look at the page again before you go on. While the user has control of the browser, your browser tools are refused: do not work around it, but wait with AskUserQuestion. Nobody tells you when the browser is free: after each new answer or message of the user, try your step again. The user can also let you work in their own Chrome, with their logins: then you have the browser tools of a server named my-chrome, and the other browser tools are refused. There you can only open the sites that the user allows, in a window of that Chrome.`;
/** The page draws these (web/src/drawing.tsx). A terminal does not, so this is only for sessions of the dashboard. */
const DRAW_RULE = `The page draws a fenced block marked mermaid as a picture. When you show the user a diagram in an answer or a plan (boxes with arrows, a flow, a sequence, states, or tables with their relations), write it as a mermaid block, not as text characters. This replaces every other instruction to draw ASCII diagrams, because this page shows pictures. It is not for files, commit messages, tickets or posts: those keep their own rules. Prefer a flow that goes down (flowchart TB) and short labels, because the page is narrow. Do not set colours or a theme: the page has its own. Put a label with special characters in double quotes. Keep a plain text block for a folder tree or a field-by-field list.`;
/** A path with "\\" would lose some of them in Markdown. */
const [FULL, ROOT_OF] = WINDOWS ? ["with its drive and with / between its parts", "C:/"] : ["from the first /", "/"];
/** The page shows these files in the answer (web/src/media.tsx). Each session has its own folder, so a second "after.png" never takes the place of another one. */
const showRule = (id: string) => `The page shows images, videos and sound files right in your answer. When a result can be seen or heard, show the user the few files that prove it: one Markdown image for each, on its own line, as ![short caption](${ROOT_OF}full/path/file.png). Videos and sound files use the same form. Always write the full path, ${FULL}, never shortened. Put the most important first, and "before" directly in front of "after". Do not show what you only looked at for yourself. When you make a new file only to show it and you can choose its place, save it in ${join(FILES_DIR, "shown", id.slice(0, 8))} (make the folder first), not in the project. Else give the path where it is, and do not copy it. This is for your answers here, not for files, commit messages, pull requests, tickets or posts.`;
/** The words make a card (web/src/cards.tsx). Without them the files of an answer still open: this only asks for a full path on a line of its own. */
const FILE_RULE = `The user can open and download files from your answer, also on a phone. When you made a file for the user, such as a PDF, a spreadsheet or a report, name it in your last answer as a Markdown link on its own line, with the full path ${FULL}: \`[report.pdf](<${ROOT_OF}full/path/report.pdf>)\`. Name only the files that the user needs. This is for your answers here, not for files, commit messages, pull requests, tickets or posts.`;
export type Catalog = { commands: SlashCommand[]; models: CodexModel[] };
const catalogs = new Map<string, { at: number; value: Promise<Catalog> }>();

/** Commands, skills and models for a folder. Starts Claude Code without a prompt, so it uses no tokens. */
export function catalog(profile: Profile, cwd: string): Promise<Catalog> {
  const key = JSON.stringify([profile, dirOf(profile), isCodex(profile), cwd]);
  const hit = catalogs.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.value;
  const value = isCodex(profile) ? codexCatalog(cwd, claudeEnv(profile)) : (async () => {
    let finish = () => {};
    const idle = new Promise<void>((resolve) => { finish = resolve; });
    const q = query({ prompt: (async function* (): AsyncGenerator<SDKUserMessage> { await idle; })(), options: { cwd, env: sessionEnv(profile), persistSession: false } });
    try {
      const { commands, models } = await q.initializationResult();
      return { commands, models };
    } finally { finish(); q.close(); }
  })();
  catalogs.set(key, { at: Date.now(), value });
  value.catch(() => catalogs.delete(key));
  return value;
}

const WORK_KIND: Record<string, string> = { local_bash: "Command", local_agent: "Subagent", local_workflow: "Workflow", monitor: "Monitor" };
/** What runs after one event of the SDK. */
export function workStep(work: Work[], m: any): Work[] {
  const patch = (p: (w: Work) => Partial<Work>) => work.map((w) => (w.id === m.task_id ? { ...w, ...p(w) } : w));
  switch (m.subtype) {
    case "task_started":
      if (m.ambient || m.skip_transcript) return work;
      return [...work.filter((w) => w.id !== m.task_id), { id: m.task_id, kind: WORK_KIND[m.task_type] ?? "Task", title: m.description, detail: m.subagent_type ?? "", background: m.is_backgrounded === true }];
    case "task_progress":
      return patch(() => ({ detail: [m.summary ?? m.last_tool_name, `${m.usage.tool_uses} tool calls`, `${Math.round(m.usage.duration_ms / 1000)} s`].filter(Boolean).join(" · ") }));
    case "task_updated":
      if (["completed", "failed", "killed"].includes(m.patch.status)) return work.filter((w) => w.id !== m.task_id);
      return patch((w) => ({ title: m.patch.description ?? w.title, background: m.patch.is_backgrounded ?? w.background }));
    case "task_notification": return work.filter((w) => w.id !== m.task_id);
    case "background_tasks_changed": {
      const now = new Set(m.tasks.map((t: any) => t.task_id));
      return work.filter((w) => !w.background || now.has(w.id));
    }
    default: return work;
  }
}

type Start = { profile: Profile; cwd: string; title: string; mode: Mode; model?: string; effort?: Effort; resume?: string; history?: Item[]; answeredAt?: number; halted?: Halted; stop?: Stop | null;
  /** A new conversation that starts as a copy of another one, up to one answer or whole. */ copy?: { of: string; upTo?: string; before?: string };
  /** For a new conversation whose id must be known before. */ id?: string; /** The title stays, as with a copy. */ named?: boolean;
  /** It comes from another profile: `first` says if its account works. */ first?: boolean;
  /** More rules for what it may do without a question. */ allow?: string[];
  /** Claude Code makes a worktree with this name and works in it. */ worktree?: string };

/** As Claude Code itself saves a "!" command. */
const shellText = (command: string, output: string, reason: string) => `<bash-input>${command}</bash-input>\n<bash-stdout>${output}</bash-stdout><bash-stderr>${reason}</bash-stderr>`;

/**
 * One Claude Code process owned by this server. Browsers only watch it, so a phone that drops its
 * connection loses nothing: an unanswered approval stays pending until somebody answers it.
 */
export class LiveSession {
  id: string;
  profile: Profile;
  cwd: string;
  title: string;
  /** The name in the saved conversation, as last seen. */
  #savedName: string;
  /** The title is yours, or says that this is a copy. A name that Claude makes does not replace it. */
  #named: boolean;
  mode: Mode;
  items: Item[];
  partial = "";
  busy = false;
  updatedAt = Date.now();
  answeredAt: number;
  #line = "";
  init: { skills: string[]; apiKeySource: string; model: string } | null = null;
  model: string;
  effort: string;
  work: Work[] = [];
  meter: Meter = { model: "", context: null, cost: null, fiveHour: null, sevenDay: null };
  #meterAt = 0;
  todos: Todo[] = [];
  /** What Claude Code thinks you write next. Empty when it has no idea, and as soon as something new starts. */
  suggestion = "";
  #shells = new Map<string, Shell & { command: string; /** The output that Claude has already. */ told: string | null }>();
  /** Written while a shell command runs: they wait a moment, so Claude reads its output first. */
  #held: { uuid: string; go: () => void }[] = [];
  #heldUntil: ReturnType<typeof setTimeout> | undefined;
  /** What Claude has not read yet, with its photos: you can take it back until then. */
  #queued = new Map<string, Photo[]>();
  /** This turn: the message of yours that started it, and if Claude has answered something. */
  #turn = { uuid: "", said: false };
  /** Claude Code ended its last turn and did not start another one. */
  #over = true;
  #waiting = new Map<string, { pending: Pending; toolUseId: string; rules: PermissionUpdate[]; settle: (r: PermissionResult) => void }>();
  #listeners = new Set<(e: LiveEvent) => void>();
  #queue: SDKUserMessage[] = [];
  #wake: (() => void) | null = null;
  #ended = false;
  halted: Halted;
  /** Why it cannot go on. The next good answer ends it. */
  stopped: Stop | null;
  /** The last news about the limits of the account. */
  #limits: SDKRateLimitInfo | null = null;
  #inWorktree: boolean;
  /** Only for a session that comes from another profile. */
  readonly first: Promise<First> | null = null;
  #settleFirst: ((r: First) => void) | null = null;
  /** The last refusal, until an answer or the end of the turn. */
  #refused: { why: string; stop: Stop | null } | null = null;
  /** The name under which Playwright shares the browsers of this session, and of the folder with its logins. */
  readonly browser: string;
  #hold = new Hold();
  /** Tools of the servers that have a profile of this session. */
  #ownTools: string[] = [];
  /** Those servers. Each change of the list must name them all. */
  #servers: Record<string, McpServerConfig> = {};
  #own: Promise<void>;
  /** Your own Chrome, while this session uses it. */
  chrome: Uses | null = null;
  /** The sites that you allowed there. */
  #sites: string[] = [];
  /** In your Chrome, a password that Claude did not type is in the tab where Claude works. */
  #password = false;
  /** When Claude last did a step in a browser. */
  browserUsed = 0;
  /** A restart of the dashboard closed its browser. */
  #lost = false;
  /** Claude Code itself, in its own memory group. `ended` and `full` are the last counts from Linux, `said` is the end of its error output. */
  #process: { child: ChildProcess; limitGb: number; ended: number; full: number; said: string } | null = null;
  #query: Query;
  readonly #codex: boolean;

  constructor(o: Start) {
    if (live.size >= MAX_LIVE) throw new Error(`${MAX_LIVE} sessions are already open here, in all profiles together. Close one first.`);
    this.id = o.resume ?? o.id ?? randomUUID();
    if (o.first) this.first = new Promise((r) => { this.#settleFirst = r; });
    this.profile = o.profile;
    this.cwd = o.cwd;
    this.title = this.#savedName = o.title;
    this.#named = o.copy !== undefined || o.named === true;
    this.mode = o.mode;
    this.model = o.model ?? "default";
    this.effort = o.effort ?? "";
    this.items = o.history ?? [];
    this.halted = o.halted ?? null;
    this.stopped = o.stop ?? null;
    this.#inWorktree = o.worktree !== undefined;
    this.answeredAt = o.answeredAt ?? 0;
    // After /clear the old conversation has the same browser. Open at the same time, the second one gets another.
    const was = o.resume ? knownBrowser(o.resume) : undefined, mine = was && ![...live.values()].some((s) => s.browser === was.name);
    this.browser = mine ? was.name : freshName();
    this.#lost = Boolean(mine && was.open && was.used < STARTED);
    this.chrome = (mine && was.chrome) || null; // the extension still says no when it ended meanwhile
    const last = this.items.findLast((i) => i.kind === "text");
    if (last?.kind === "text") this.#line = statusLine(last.text);
    const codex = (this.#codex = isCodex(o.profile)), how: Parameters<typeof query>[0] & { prompt: AsyncIterable<SDKUserMessage>; options: Options } = {
      prompt: this.#input(),
      options: {
        cwd: o.cwd,
        env: { ...(codex ? claudeEnv : sessionEnv)(o.profile), PLAYWRIGHT_MCP_BIND: this.browser, PLAYWRIGHT_MCP_IDLE_TIMEOUT: "0" }, // Playwright would close it after an hour, also while you log in. src/tidy.ts closes it.
        ...(o.copy ? { resume: o.copy.of, forkSession: true, sessionId: this.id, ...(o.copy.upTo ? { resumeSessionAt: o.copy.upTo } : {}), title: o.title } : o.resume ? { resume: o.resume } : { sessionId: this.id, ...(o.named ? { title: o.title } : {}) }),
        ...(o.model ? { model: o.model } : {}),
        ...(!codex && o.effort && EFFORTS.includes(o.effort as EffortLevel) ? { effort: o.effort as EffortLevel } : {}),
        // Echoes each message when Claude Code reads it, which is what ends its "Queued" state.
        extraArgs: { "replay-user-messages": null, ...(o.worktree ? { worktree: o.worktree } : {}) },
        permissionMode: o.mode,
        systemPrompt: { type: "preset", preset: "claude_code", append: (codex ? [RUN_RULE, DRAW_RULE, FILE_RULE] : [RUN_RULE, BROWSER_RULE, DRAW_RULE, showRule(this.id), FILE_RULE]).join("\n\n") },
        tools: { type: "preset", preset: "claude_code" },
        // Without their names here, an SDK session has no task list.
        allowedTools: ["TaskCreate", "TaskUpdate", "TaskList", "TaskGet", ...(o.allow ?? [])],
        // The files you attach are here. Without this, Claude asks before it reads one.
        additionalDirectories: [FILES_DIR],
        includePartialMessages: true,
        promptSuggestions: true,
        hooks: this.#browserHooks(),
        canUseTool: (tool, input, ctx) => this.#ask(tool, input, ctx),
        spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
          const { child, limitGb } = start(command, args, { cwd, env, signal, stdio: ["pipe", "pipe", "pipe"] }), own = (this.#process = { child, limitGb, ended: 0, full: 0, said: "" });
          child.stderr!.setEncoding("utf8").on("data", (d: string) => { own.said = (own.said + d).slice(-500); });
          return child as ChildProcess & { stdin: Writable; stdout: Readable };
        },
      },
    };
    const known = (id: string) => { this.id = id; live.set(id, this); rememberChosen(id, o); };
    if (codex) this.#query = codexQuery({
      ...how, effort: o.effort, beforeTurnId: o.copy?.before, named: known, lost: (uuid) => this.#lostCodex(uuid),
      updateContext: (context, model) => { this.meter = { ...this.meter, context, model }; this.#emit({ type: "meter", meter: this.meter }); },
    }); // it gives the id
    else { this.#query = query(how); known(this.id); }
    this.#own = this.#ownProfile();
    void this.#read();
    void this.#readTodos();
    void this.#readMeter();
  }

  get pending(): Pending[] { return [...this.#waiting.values()].map((w) => w.pending); }
  get status(): Session["status"] { return this.#waiting.size || this.halted ? "needs-you" : this.busy || this.#shells.size ? "busy" : "idle"; }
  summary(): Session {
    return { id: this.id, profile: this.profile, title: this.title, cwd: this.cwd, control: "full", status: this.status, updatedAt: this.updatedAt, answeredAt: this.answeredAt, ask: listAsk(this.pending), line: this.#line, prs: [], ...(this.stopped ? { stop: this.stopped } : {}), ...(this.halted ? { halted: true } : {}), ...(this.workNow.length ? { runs: this.workNow.map((w) => w.title.slice(0, 200)) } : {}), ...(this.#lost ? { lost: STARTED } : {}) };
  }
  /** For the next start of the dashboard. */
  saved(): Open {
    const unsent = this.items.flatMap((i) => (i.kind === "user" && i.uuid && this.#queued.has(i.uuid) ? [i.photos ? `${i.text}\n(${i.photos.length} photos were not kept)`.trim() : i.text] : []));
    return { id: this.id, profile: this.profile, mode: this.mode, model: this.model, effort: CODEX_EFFORTS.find((e) => e === this.effort) ?? "", busy: this.status !== "idle", unsent: this.halted?.unsent ?? unsent };
  }
  /** In MB, with the commands you started. Null when it has no group of its own. */
  memory(): { id: string; pid: number; mb: number | null; limitGb: number } | null {
    const p = this.#process;
    if (!p?.child.pid) return null;
    const own = groupState(p.child.pid), more = [...this.#shells.values()].reduce((n, { child }) => n + (groupState(child.pid)?.mb ?? 0), 0);
    return { id: this.id, pid: p.child.pid, mb: own && own.mb + more, limitGb: p.limitGb };
  }
  /** Says it in the conversation when Linux ended a command here, else a test would just stop without a reason. */
  tellEnded(): void {
    const p = this.#process, now = groupState(p?.child.pid);
    if (!p || !now || now.ended <= p.ended) return;
    const own = now.full > p.full;
    p.ended = now.ended; p.full = now.full;
    this.#push({ kind: "note", text: endedText(own, p.limitGb) });
  }
  /** Claude Code runs and can take a message. A new conversation of Codex has its id only then. */
  async ready(): Promise<void> { await inTime(this.#query.initializationResult()); }

  /** Starts Playwright's server again with a profile of this session. Its tools keep their names, and so your permissions. */
  async #ownProfile(): Promise<void> {
    if (this.#codex) return;
    try {
      const own = (this.#servers = ownServers(await inTime(this.#query.mcpServerStatus()), join(PROFILES, this.browser)));
      if (!Object.keys(own).length && !this.chrome) return;
      const errors = await this.#putServers();
      this.#ownTools = Object.keys(own).map((name) => `mcp__${name.replace(/[^a-zA-Z0-9_-]/g, "_")}__`);
      for (const [name, why] of Object.entries(errors)) console.error(`Session ${this.id.slice(0, 8)}: ${name} did not start with its own profile: ${why.slice(0, 200)}`);
    } catch (e) { if (!this.#ended) console.error(`Session ${this.id.slice(0, 8)} shares the browser profile of its folder: ${(e as Error).message}`); }
  }
  async #putServers(): Promise<Record<string, string>> { return (await inTime(this.#query.setMcpServers({ ...this.#servers, ...(this.chrome && { [MINE]: mineServer(this.browser, this.chrome) }) }))).errors; }
  /** You gave Claude your own Chrome, or took it back. Null: the tools are gone, and a step that runs ends. */
  async useChrome(uses: Uses | null): Promise<void> {
    if (this.#codex && uses) throw new Error("The Hwee Chrome extension requires Claude Code.");
    await this.#own;
    const before = this.chrome;
    if (before?.id === uses?.id && before?.key === uses?.key) return;
    this.chrome = uses; this.#sites = []; this.#password = false; // from now on the hook below looks at it
    this.#hold.giveBack(); // it was control of the other browser
    try {
      const why = (await this.#putServers())[MINE];
      if (why) throw new Error(`Playwright did not start: ${why.slice(0, 200)}`);
    } catch (e) { if (uses) this.chrome = before; throw e; } finally { rememberBrowser(this.id, this.browser, knownBrowser(this.id)?.open ?? false, undefined, this.chrome); }
  }
  /** Of your Chrome. Claude asks "Allow x in Chrome" while a window there asks the same. Your yes in that window answers both. */
  setSites(sites: string[], password: boolean): void {
    this.#sites = sites; this.#password = password;
    for (const p of this.pending) {
      const all = p.tool === "AskUserQuestion" ? (p.input as { questions?: { question?: unknown; options?: { label?: unknown }[] }[] }).questions : undefined, question = all?.length === 1 ? String(all[0].question) : "";
      if (sites.includes(question.match(/^Allow (\S+) in Chrome\??$/)?.[1] ?? "") && all![0].options?.some((o) => o?.label === "Done")) this.answer(p.requestId, { behavior: "allow", updatedInput: { ...p.input, answers: { [question]: "Done" } } });
    }
  }
  /** Why this step in a browser may not run now. */
  #refuses(tool: string, input: unknown): string | null {
    if (tool.startsWith(MINE_TOOL) !== Boolean(this.chrome)) return this.chrome ? OTHER : ENDED;
    return this.#hold.refuses(tool, input) ?? (this.#password && !LEAVES.test(tool) ? PASSWORD : null);
  }
  #stepIsFree(): boolean { return this.#hold.isFree([...this.#waiting.values()].map((w) => w.toolUseId)); }
  /** You take or give back the browser. True when no step of Claude runs in it. */
  hold(on: boolean): boolean {
    if (on) this.#hold.take(); else this.#hold.giveBack();
    this.browserUsed = Date.now(); // you used it
    return this.#stepIsFree();
  }
  /** Before the dashboard closes the browser: Claude's steps in it are refused. True when it may close now. With `quiet`, only when nobody used it for that long, and nobody waits for you. */
  shutBrowser(quiet?: number): boolean {
    if (quiet !== undefined && (Date.now() - this.browserUsed < quiet || this.#waiting.size || this.#hold.isTaken() || !this.#stepIsFree())) return false;
    this.#hold.shut();
    return this.#stepIsFree();
  }
  /** `gone`: every browser of this session is closed, and with them what you typed there. */
  unshutBrowser(gone: boolean): void {
    this.#hold.unshut();
    if (gone) { this.#hold.giveBack(); this.#hold.closed(); this.#note(false); }
  }
  /** Kept only after a first step in a browser: most sessions never use one. */
  #note(open: boolean): void { if (open || knownBrowser(this.id)) rememberBrowser(this.id, this.browser, open, undefined, this.chrome); }
  #browserHooks(): Options["hooks"] {
    const ends: HookCallbackMatcher = { matcher: BROWSER_TOOL, hooks: [async (_, id) => { if (id) this.#hold.end(id); this.browserUsed = Date.now(); return {}; }] };
    return {
      // "block": when this check itself fails, the tool does not run.
      PreToolUse: [{ matcher: BROWSER_TOOL, onFailure: "block", hooks: [async (e, id) => {
        const why = e.hook_event_name === "PreToolUse" ? this.#refuses(e.tool_name, e.tool_input) : null;
        if (why) return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } };
        if (id) this.#hold.begin(id);
        this.browserUsed = Date.now();
        if (e.hook_event_name === "PreToolUse" && this.#ownTools.some((t) => e.tool_name.startsWith(t)) && !e.tool_name.endsWith("__browser_close")) { this.#lost = false; this.#note(true); }
        return {};
      }] }],
      PostToolUse: [ends, { matcher: "mcp__.*__browser_close", hooks: [async (e) => { this.#hold.closed(); if (e.hook_event_name === "PostToolUse" && this.#ownTools.some((t) => e.tool_name.startsWith(t))) this.#note(false); return {}; }] }],
      PostToolUseFailure: [ends],
      // A step that a rule refuses reaches neither of the two above.
      PostToolBatch: [{ hooks: [async (e) => { if (e.hook_event_name === "PostToolBatch") for (const c of e.tool_calls) this.#hold.end(c.tool_use_id); return {}; }] }],
    };
  }

  subscribe(fn: (e: LiveEvent) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #lostCodex(unconfirmed?: string): void {
    const active = this.busy || this.#queued.size > 0 || this.work.length > 0;
    const waiting = new Set([...this.#queue.map((m) => m.uuid), ...this.#held.map((m) => m.uuid)]);
    const unsent: string[] = [];
    for (const i of this.items.slice()) if (i.kind === "user" && i.uuid && this.#queued.has(i.uuid)) {
      if (waiting.has(i.uuid) || i.uuid === unconfirmed) {
        const note = i.uuid === unconfirmed ? "Delivery uncertain. Check before repeating this request: " : "";
        unsent.push(note + (i.photos ? `${i.text} (reattach ${i.photos.length} photos)` : i.text));
        this.items.splice(this.items.indexOf(i), 1);
        this.#emit({ type: "takenback", uuid: i.uuid });
      } else { i.queued = false; this.#emit({ type: "delivered", uuid: i.uuid }); }
    }
    this.#queued.clear(); this.#queue = []; this.#held = [];
    if (this.partial) this.#push({ kind: "text", text: this.partial });
    this.partial = ""; this.#turn = { uuid: "", said: false };
    this.#setWork([]);
    if (active) this.halted = { unsent, codex: true };
    this.#setBusy(false);
    this.#emitStatus();
  }

  /** After a restart cut its work off. Only you decide this: a command can have run already. */
  goOn(): void {
    const unsent = this.halted?.unsent ?? [];
    const stopped = this.halted?.codex ? "The connection to Codex broke." : "The dashboard restarted while you were working, so that work stopped.";
    this.halted = null;
    this.#send([stopped + " Check what is done already, then go on from there.", ...unsent].join("\n\n"), []);
  }
  /** What Claude never read stays on the screen, so you can copy it. */
  leaveIt(): void {
    const unsent = this.halted?.unsent ?? [];
    this.halted = null;
    for (const text of unsent) this.#push({ kind: "note", text: `Not sent before the restart: ${text}` });
    this.#emitStatus();
  }

  async steer(text: string, photos: Photo[]) {
    if (!this.#codex || this.halted || this.#ended || !this.busy) throw new HttpError(409, "There is no active Codex turn.");
    const uuid = randomUUID();
    const agent = this.#query as Query & { steer(id: string, text: string, images: string[]): Promise<void> };
    try { await inTime(agent.steer(uuid, text, photos.map((p) => `data:${p.type};base64,${p.data}`))); }
    catch (e) { throw new HttpError(409, (e as Error).message); }
    this.#push({ kind: "user", uuid, text, mid: true, ...(photos.length ? { photos: photos.map((p) => p.thumb) } : {}) });
  }

  /** What you typed. "!" at the start runs a shell command, as in the terminal. */
  say(text: string, photos: Photo[]): void {
    if (text.startsWith("!") && text.slice(1).trim() && !photos.length) this.#shell(text.slice(1).trim());
    else this.#send(text, photos);
  }
  #send(text: string, photos: Photo[]): void {
    const uuid = randomUUID();
    if (this.halted) this.leaveIt();
    this.#queued.set(uuid, photos);
    const waits = this.#held.length > 0 || [...this.#shells.values()].some((s) => s.told === null); // Claude knows the others already
    this.#push({ kind: "user", text, uuid, queued: this.busy || waits, ...(photos.length ? { photos: photos.map((p) => p.thumb) } : {}) });
    const images = photos.map((p) => ({ type: "image" as const, source: { type: "base64" as const, media_type: p.type, data: p.data } }));
    const go = () => this.#enqueue(images.length ? [...(text ? [{ type: "text" as const, text }] : []), ...images] : text, uuid);
    if (!waits) { this.#tellRunning(); return go(); }
    this.#held.push({ uuid, go });
    this.#heldUntil ??= setTimeout(() => { this.#tellRunning(); this.#sendHeld(); }, SHELL_WAIT_MS);
  }
  #sendHeld(): void {
    clearTimeout(this.#heldUntil); this.#heldUntil = undefined;
    for (const { go } of this.#held.splice(0)) go();
  }
  /** Before your message goes out: what each running command wrote until now, so you can ask about it. */
  #tellRunning(): void {
    if (this.#ended) return;
    for (const s of this.#shells.values()) {
      const output = s.output().trimEnd();
      if (output === s.told) continue;
      s.told = output;
      this.#enqueue(shellText(s.command, output, RUNS_ON), randomUUID(), false);
    }
  }
  /** Takes back a message that Claude has not read. Null: it is too late. Gives its photos, so you can send it again. */
  async takeBack(uuid: string): Promise<{ photos: Photo[] } | null> {
    const photos = this.#queued.get(uuid);
    if (!photos) return null;
    const held = this.#held.findIndex((h) => h.uuid === uuid), here = this.#queue.findIndex((m) => m.uuid === uuid);
    if (held >= 0) this.#held.splice(held, 1);
    else if (here >= 0) this.#queue.splice(here, 1);
    // Claude Code has it already. The SDK has this call, but not in its types.
    else if (!(await inTime((this.#query as Query & { cancelAsyncMessage(uuid: string): Promise<boolean> }).cancelAsyncMessage(uuid)))) return null;
    this.#queued.delete(uuid);
    const at = this.items.findIndex((i) => i.kind === "user" && i.uuid === uuid);
    if (at >= 0) this.items.splice(at, 1);
    this.#emit({ type: "takenback", uuid });
    if (this.#over && !this.#queued.size) this.#setBusy(false); // it waited for this message only
    return { photos };
  }

  /** Runs in the session's folder. Claude sees the output with your next message. */
  #shell(command: string): string {
    const id = randomUUID(), item: Item = { kind: "shell", id, command, output: "", running: true };
    this.#push(item);
    const shell = runShell(command, { cwd: this.cwd, env: claudeEnv(this.profile) }, {
      part: (text) => { item.output = shell.output(); this.#emit({ type: "output", id, text }); }, // who opens the page now gets the item, and the rest as it comes
      end: (output, reason) => {
        this.#shells.delete(id);
        Object.assign(item, { running: false, failed: reason !== "", output: [output, reason].filter(Boolean).join("\n") });
        this.#emit({ type: "shell", id, output: item.output, failed: reason !== "" });
        if (!this.#ended) this.#enqueue(shellText(command, output, reason), randomUUID(), false);
        if (!this.#shells.size) this.#sendHeld();
        this.#emitStatus();
      },
    });
    this.#shells.set(id, { ...shell, command, told: null });
    this.#suggest("");
    this.#emitStatus();
    return id;
  }
  /** From the Run button. The page follows the run by this id. */
  run(command: string): string { return this.#shell(command); }
  stopShell(id: string): boolean {
    const shell = this.#shells.get(id);
    shell?.stop();
    return shell !== undefined;
  }

  /** The CLI's own command, so the new name is saved in the right profile and shows in the terminal too. */
  rename(title: string): void {
    this.title = title;
    this.#named = true;
    this.#emitStatus();
    this.#enqueue(`/rename ${title}`, randomUUID());
  }

  /** /rename also works as a message and in a terminal. Only a new name in the file counts: after `rename` the file has the old one for a moment. */
  takeName({ name: yours, made }: Names): void {
    const name = yours || (this.#named ? "" : made);
    if (!name || name === this.#savedName) return;
    this.#savedName = name;
    if (name === this.title) return;
    this.title = name;
    this.#emitStatus();
  }

  #enqueue(content: SDKUserMessage["message"]["content"], uuid: ReturnType<typeof randomUUID>, shouldQuery = true): void {
    this.#queue.push({ type: "user", uuid, message: { role: "user", content }, parent_tool_use_id: null, ...(shouldQuery ? {} : { shouldQuery }) });
    this.#setBusy(true);
    this.#wake?.();
  }

  answer(requestId: string, result: PermissionResult): boolean {
    const waiting = this.#waiting.get(requestId);
    if (!waiting) return false;
    waiting.settle(result);
    return true;
  }
  allowAlways(requestId: string): boolean {
    const waiting = this.#waiting.get(requestId);
    if (!waiting || !waiting.rules.length) return false;
    if (waiting.rules.some((r) => r.type === "setMode")) this.mode = "acceptEdits";
    waiting.settle({ behavior: "allow", updatedInput: waiting.pending.input, updatedPermissions: waiting.rules });
    return true;
  }

  /** Claude first. A command that you started goes on then, and has a Stop button of its own; without work of Claude, this stops it. */
  async interrupt(): Promise<void> {
    if (this.busy || !this.#shells.size) return void (await this.#query.interrupt());
    for (const s of this.#shells.values()) s.stop();
  }
  isWaiting(uuid: string): boolean { return this.items.some((i) => i.kind === "user" && i.uuid === uuid && i.queued === true); }
  /**
   * Stops everything: what waits would start right after an interrupt, so it comes back to you.
   * One by one, and not with `cancelQueued` of the SDK: that also drops the output of your "!" commands and a new name.
   */
  async stop(): Promise<{ text: string; photos: Photo[] }[]> {
    const mine = this.items.flatMap((i) => (i.kind === "user" && i.queued && i.uuid ? [{ text: i.text, uuid: i.uuid }] : []));
    // All of them first, and without waiting: the end of a shell command sends what it held, and an answer that does not come must not keep Claude going.
    const taken = mine.map((m) => this.takeBack(m.uuid)), [end, ...back] = await Promise.allSettled([inTime(this.interrupt()), ...taken]);
    const texts = back.flatMap((b, n) => (b.status === "fulfilled" && b.value ? [{ text: mine[n].text, photos: b.value.photos }] : []));
    if (end.status === "rejected" && !texts.length) throw end.reason; // else you would lose the texts
    return texts;
  }
  /** Another session takes over from here. Gives what Claude has not read, then closes. */
  async giveUp(): Promise<{ text: string; photos: Photo[] }[]> {
    const back = await this.handOver();
    this.close();
    return back;
  }
  /** Stops the work and gives what Claude has not read. This session stays open. */
  async handOver(): Promise<{ text: string; photos: Photo[] }[]> {
    const texts = () => this.saved().unsent.map((text) => ({ text, photos: [] }));
    if (!this.halted) return this.status === "idle" ? [] : this.stop().catch(texts);
    const back = texts();
    this.halted = { unsent: [] }; // else it would come back twice
    this.#emitStatus();
    return back;
  }
  /** Waits until the stopped turn is saved. */
  async quiet(): Promise<void> {
    if (!this.busy) return;
    for (const end = Date.now() + 5_000; this.busy; await new Promise((r) => setTimeout(r, 100))) if (Date.now() > end) throw new Error("Claude did not stop within 5 seconds.");
    await new Promise((r) => setTimeout(r, 300)); // Claude Code writes a moment later
  }
  #begun(r: First): void { this.#settleFirst?.(r); this.#settleFirst = null; }
  /** False: it has begun already, or it did not work. */
  cancelFirst(): boolean {
    if (!this.#settleFirst) return false;
    this.#begun({ ok: false, why: "You cancelled it.", stop: null, cancelled: true });
    return true;
  }
  /** Closes, and waits until its process has ended: until then it can still write. */
  async end(restart = false): Promise<void> {
    const child = this.#process?.child;
    this.close(restart);
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((done) => {
      const force = setTimeout(() => child.kill("SIGKILL"), 8_000);
      child.once("exit", () => { clearTimeout(force); done(); });
    });
  }
  async stopWork(id: string): Promise<boolean> {
    if (this.#codex || !this.work.some((w) => w.id === id)) return false;
    await this.#query.stopTask(id);
    return true;
  }
  async context() {
    const { totalTokens, maxTokens, percentage, categories } = await inTime(this.#query.getContextUsage());
    return { totalTokens, maxTokens, percentage, parts: categories.filter((c) => c.kind === "used" && c.tokens > 0).map(({ name, tokens }) => ({ name, tokens })) };
  }
  async mcp(): Promise<McpServer[]> { return (await inTime(this.#query.mcpServerStatus())).map((s) => ({
    ...toMcpServer(s), ...(this.#codex && { names: s.tools?.map((t) => t.name).sort() }),
  })); }
  async setMode(mode: Mode): Promise<void> {
    await this.#query.setPermissionMode(mode);
    this.mode = mode;
    this.#emitStatus();
  }
  async setModel(model: string): Promise<void> {
    await this.#query.setModel(model);
    this.model = model;
    if (this.#codex) this.effort = (await this.#appliedSettings()).effort ?? "";
    rememberChosen(this.id, { model, ...(this.#codex && { effort: CODEX_EFFORTS.find((e) => e === this.effort) ?? "" }) });
    this.#emitStatus();
    void this.#readMeter();
  }
  async setEffort(effort: Effort | ""): Promise<void> {
    if (!this.#codex && !EFFORTS.some((e) => e === effort)) throw new Error("Unknown effort level.");
    await this.#query.applyFlagSettings({ effortLevel: (effort || undefined) as EffortLevel | undefined });
    this.effort = effort;
    rememberChosen(this.id, { effort });
    this.#emitStatus();
  }
  async #appliedSettings() {
    return (await inTime((this.#query as Query & { getSettings(): Promise<{ applied: { model: string; effort: string | null } }> }).getSettings())).applied;
  }
  /** You can also type "/model" or "/effort", as in the terminal. Claude Code then says what it uses now. The SDK has this call, but not in its types. */
  async #readTyped(uuid: string): Promise<void> {
    const said = this.items.findLast((i) => i.kind === "user" && i.uuid === uuid), text = said?.kind === "user" ? said.text : "", effort = effortOf(text, this.#codex);
    if (effort === null && !/^\/model\s+\S/.test(text)) return;
    const before = this.init?.model, applied = await this.#appliedSettings();
    if (this.#codex) {
      this.model = applied.model;
      this.effort = applied.effort ?? "";
    } else if (effort !== null) this.effort = effort && (EFFORTS.find((e) => e === applied.effort) ?? effort);
    else if (applied.model === before) return; // no such model, or the same one
    else this.model = (await this.#query.supportedModels()).find((m) => m.resolvedModel === applied.model && m.value !== "default")?.value ?? applied.model;
    rememberChosen(this.id, { ...(effort === null && { model: this.model }), ...((effort !== null || this.#codex) && { effort: CODEX_EFFORTS.find((e) => e === this.effort) ?? "" }) });
    this.#emitStatus();
  }
  /** `restart`: the dashboard stops, and opens this session again. */
  close(restart = false): void { if (!restart && !this.#ended) this.#note(false); this.#ended = true; this.#wake?.(); if (restart) for (const s of this.#shells.values()) s.stop(true); this.#query.close(); }

  async *#input(): AsyncGenerator<SDKUserMessage> {
    await this.#own; // else the first step could open the browser of another session
    while (!this.#ended) {
      const next = this.#queue.shift();
      if (next) yield next;
      else await new Promise<void>((resolve) => { this.#wake = resolve; });
    }
  }

  #ask(tool: string, input: Record<string, unknown>, ctx: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
    return new Promise((resolve) => {
      const settle = (r: PermissionResult) => {
        if (!this.#waiting.delete(ctx.requestId)) return;
        const why = r.behavior === "allow" ? (tool.startsWith(MINE_TOOL) ? this.#refuses(tool, input) : this.#hold.refuses(tool, input)) : null; // you can take control while it waits
        if (why) r = { behavior: "deny", message: why };
        if (r.behavior === "deny") this.#hold.end(ctx.toolUseID);
        resolve(r);
        this.#emitPending();
      };
      const rules = ctx.suppressAlwaysAllowRule || ctx.autoModeUnchecked ? { updates: [], labels: [] } : sessionRules(ctx.suggestions);
      this.#waiting.set(ctx.requestId, { pending: { requestId: ctx.requestId, tool, input, reason: ctx.decisionReason, diff: this.#codex && typeof input.diff === "string" ? input.diff : toolDiff(tool, input), always: rules.labels }, toolUseId: ctx.toolUseID, rules: rules.updates, settle });
      if (this.#sites.length) this.setSites(this.#sites, this.#password); // you were faster than the question
      ctx.signal.addEventListener("abort", () => settle({ behavior: "deny", message: "The request was cancelled." }), { once: true });
      this.#emitPending();
    });
  }

  async #read(): Promise<void> {
    try {
      for await (const m of this.#query) {
        this.updatedAt = Date.now();
        if (m.type === "system" && m.subtype === "init") {
          // After /clear. The id in "conversation_reset" is not the one the conversation is saved under.
          if (m.session_id !== this.id) this.#move(m.session_id);
          if (this.#inWorktree) this.cwd = slash(m.cwd);
          this.init = { skills: m.skills, apiKeySource: m.apiKeySource, model: m.model };
          if (typeof m.effort === "string") this.effort = m.effort;
          this.#emitStatus();
        } else if (m.type === "system" && m.subtype === "local_command_output") {
          this.#push({ kind: "text", text: m.content });
        } else if (m.type === "system" && m.subtype === "informational" && this.#settleFirst) {
          this.#push({ kind: "note", text: m.content }); // what the new account cannot use of the old conversation
        } else if (m.type === "system" && m.subtype === "compact_boundary") {
          toItems(m).forEach((i) => this.#push(i));
        } else if (m.type === "system" && /^(task_|background_tasks_)/.test(m.subtype)) {
          this.#setWork(workStep(this.work, m));
        } else if (m.type === "rate_limit_event") {
          this.#limits = m.rate_limit_info;
        } else if (m.type === "system" && m.subtype === "api_retry") {
          const waits = stopOfRetry(m);
          if (waits) { this.#setStopped(waits); this.#begun({ ok: false, why: "The limit of this account is used up.", stop: waits }); }
        } else if (m.type === "stream_event") {
          // A turn that Claude starts by itself, when background work ends.
          if (m.event.type === "message_start" && !m.parent_tool_use_id) { this.#over = false; this.#setBusy(true); }
          if (m.event.type === "content_block_delta" && m.event.delta.type === "text_delta") {
            this.partial += m.event.delta.text;
            this.#emit({ type: "delta", text: m.event.delta.text });
          }
        } else if (m.type === "assistant") {
          if (!m.parent_tool_use_id) { this.partial = ""; this.#over = false; this.#turn.said = true; this.#setBusy(true); }
          if (Date.now() - this.#meterAt > 10_000) void this.#readMeter(); // a turn can take an hour
          toItems(m).forEach((i) => this.#push(i));
          if (isGood(m)) { this.#setStopped(null); this.#begun({ ok: true }); }
          else {
            const stop = stopOf(m, this.#limits), said = m.message.content.map((b) => (b.type === "text" ? b.text : "")).join("\n").trim();
            if (stop) this.#setStopped(stop);
            if (!m.parent_tool_use_id && m.error) this.#refused = { why: said.slice(0, 600) || m.error, stop };
          }
        } else if (m.type === "user") {
          if ("isReplay" in m) this.#over = false;
          if ("isReplay" in m && m.uuid && this.#queued.delete(m.uuid)) {
            this.#delivered(m.uuid);
            void this.#readTyped(m.uuid).catch((e) => console.error(`The model of a session was not read: ${(e as Error).message}`));
          }
          const results = toItems(m).filter((i) => i.kind === "result");
          results.forEach((i) => this.#push(i));
          if (results.some((r) => this.items.some((i) => i.kind === "tool" && i.id === r.id && /^Task(Create|Update)$/.test(i.name)))) void this.#readTodos();
        } else if (m.type === "prompt_suggestion") {
          // It comes about a second after the answer. You can have sent something already.
          if (this.status === "idle" && !this.#queued.size) this.#suggest(m.suggestion.trim());
        } else if (m.type === "result") {
          this.partial = "";
          // Only here is the number of the error: 403 is an account that may not, and its login is good.
          if ("api_error_status" in m && m.api_error_status === 403 && this.stopped?.why === "login") { const stop: Stop = { ...this.stopped, why: "plan" }; this.#setStopped(stop); if (this.#refused) this.#refused.stop = stop; }
          this.#begun({ ok: false, ...(this.#refused ?? { why: m.subtype === "success" ? "Claude gave no answer." : "It stopped before Claude had answered.", stop: null }) });
          this.#hold.endAll();
          if (m.subtype !== "success") this.#push({ kind: "note", text: m.subtype === "error_during_execution" ? "Stopped." : `Stopped: ${m.subtype}` });
          else if (m.is_error) this.#push({ kind: "note", text: m.result });
          this.#setWork(this.work.filter((w) => w.background));
          this.#over = true;
          if (this.stopped?.waits) { const { waits, ...stop } = this.stopped; this.#setStopped(stop); } // you stopped it while it waited
          renewChosen(this.id);
          this.#turn = { uuid: "", said: false };
          this.#setBusy(this.#queued.size > 0);
          void this.#readMeter();
        }
      }
    } catch (e) {
      const p = this.#process, forced = p?.child.signalCode === "SIGKILL" && p.limitGb > 0;
      if (!this.#ended) this.#push({ kind: "note", text: forced ? `Claude Code was stopped by force. Most likely memory ran out, for this session (${p.limitGb} GB) or for all sessions together. The conversation is saved: your next message opens it again.` : `${this.#codex ? "Codex" : "Claude Code"} ended with an error: ${(e as Error).message}` });
      if (!this.#ended && p?.said) console.error(`Session ${this.id.slice(0, 8)} ended with an error: ${p.said.trim()}`);
    } finally {
      this.#ended = true;
      this.#begun({ ok: false, ...(this.#refused ?? { why: this.#process?.said.trim() || "The new session closed before Claude had answered.", stop: null }) });
      this.#wake?.();
      clearTimeout(this.#heldUntil);
      for (const s of this.#shells.values()) s.stop();
      for (const w of [...this.#waiting.values()]) w.settle({ behavior: "deny", message: "The session was closed." });
      live.delete(this.id);
      this.#emit({ type: "closed" });
    }
  }

  /** Claude has read it. What waited together is saved as one message, and what came during the work belongs to the turn before it: neither has a place of its own in the conversation. */
  #delivered(uuid: string): void {
    const { uuid: first, said } = this.#turn, tell = (uuid: string, mid: boolean) => {
      const item = this.items.find((i) => i.kind === "user" && i.uuid === uuid);
      if (item?.kind === "user") Object.assign(item, { queued: false }, mid ? { mid } : {});
      this.#emit({ type: "delivered", uuid, ...(mid ? { mid } : {}) });
    };
    if (first && !said) tell(first, true);
    if (!first && !said) this.#turn.uuid = uuid;
    tell(uuid, Boolean(first) || said);
  }

  /** /clear starts a new conversation file. The old one stays in the list as a stopped session. */
  #move(id: string): void {
    live.delete(this.id);
    moves.push({ n: ++moved, from: this.id, to: id });
    const browser = knownBrowser(this.id), chosen = chosenFor(this.id);
    this.id = id;
    rememberChosen(id, chosen);
    if (browser?.name === this.browser) rememberBrowser(id, this.browser, browser.open, undefined, this.chrome);
    live.set(id, this);
    this.items = [{ kind: "note", text: "New conversation. The earlier one is saved in the list." }];
    this.todos = [];
    this.answeredAt = 0;
    this.stopped = null;
    this.#line = "";
    this.#suggest("");
    this.#emit({ type: "moved", id });
  }
  async #readTodos(): Promise<void> {
    this.todos = await readTodos(this.profile, this.id);
    this.#emit({ type: "todos", todos: this.todos });
  }
  /** A short foreground command is not listed: Stop already ends it. */
  get workNow(): Work[] { return this.work.filter((w) => w.background || w.kind !== "Command"); }
  #setWork(next: Work[]): void {
    const before = JSON.stringify(this.workNow);
    this.work = next;
    if (JSON.stringify(this.workNow) !== before) this.#emit({ type: "work", work: this.workNow });
  }
  /** Each part on its own: one that fails keeps its last value. */
  async #readMeter(): Promise<void> {
    this.#meterAt = Date.now();
    const put = (part: Partial<Meter>) => { this.meter = { ...this.meter, ...part }; this.#emit({ type: "meter", meter: this.meter }); };
    const limit = (w?: { utilization: number | null; utilization_precise?: number | null; resets_at: string | null } | null): Limit => {
      const used = w?.utilization_precise ?? w?.utilization;
      return typeof used === "number" ? { used, resets: w!.resets_at } : null;
    };
    await Promise.allSettled([
      this.#query.getContextUsage({ detail: "summary" }).then((c) => put({ context: c.percentage, model: c.model })),
      // The same data as /usage. The SDK can change this call; then cost and limits only go missing.
      (async () => this.#query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }))()
        .then((u) => put({ cost: u.session.total_cost_usd, ...(u.rate_limits ? { fiveHour: limit(u.rate_limits.five_hour), sevenDay: limit(u.rate_limits.seven_day) } : {}) })),
    ]);
  }
  #push(item: Item): void { if (item.kind === "text" || item.kind === "user") item.at ??= Date.now(); if (item.kind === "text") { this.answeredAt = Date.now(); this.#line = statusLine(item.text) || this.#line; } this.items.push(item); this.#emit({ type: "item", item }); }
  #suggest(text: string): void { if (this.suggestion !== text) { this.suggestion = text; this.#emit({ type: "suggestion", text }); } }
  #setBusy(busy: boolean): void { if (busy) this.#suggest(""); if (this.busy !== busy) { this.busy = busy; this.#emitStatus(); } }
  #setStopped(stop: Stop | null): void { if (JSON.stringify(stop) !== JSON.stringify(this.stopped)) { this.stopped = stop; this.#emitStatus(); } }
  #emitPending(): void { this.#emit({ type: "pending", pending: this.pending }); this.#emitStatus(); }
  #emitStatus(): void { this.#emit({ type: "status", status: this.status, mode: this.mode, model: this.model, effort: this.effort, title: this.title, cwd: this.cwd, halted: this.halted, stop: this.stopped }); }
  #emit(e: LiveEvent): void { for (const fn of this.#listeners) fn(e); }
}
