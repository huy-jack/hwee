import { HttpError } from "./http.ts";
import type { ChildProcess } from "node:child_process";
import type { ModelInfo, Options, PermissionUpdate, Query, SDKMessage, SDKUserMessage, SlashCommand } from "@anthropic-ai/claude-agent-sdk";
import { accessSync, constants } from "node:fs";
import { delimiter, join, WINDOWS } from "./path.ts";
import { placesOf } from "./windows.ts";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { callOf, kindOf, messagesOf, plainCommand, resultOf, stepOf } from "./codex-lines.ts";
import { start } from "./contain.ts";
import { effortOf } from "./chosen.ts";
import { CODEX_EFFORTS, type Mode } from "./modes.ts";
import { HOME } from "./paths.ts";

/*
 * Codex behind the calls of the Claude SDK that live.ts uses, so a session of Codex is a LiveSession like every other one.
 * It talks to `codex app-server`, the way that Codex has for other programs: one line of JSON for each message, in both directions.
 */

export function codexBin(env = process.env): string | null {
  const runs = (path: string) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
  if (env.DASHBOARD_CODEX_BIN) return env.DASHBOARD_CODEX_BIN;
  if (WINDOWS) return placesOf(env).map((d) => join(d, "codex.exe")).find(runs) ?? null;
  return [...(env.PATH ?? "").split(delimiter).filter(Boolean).map((d) => join(d, "codex")), `${HOME}/.local/bin/codex`, "/opt/homebrew/bin/codex", "/usr/local/bin/codex"].find(runs) ?? null;
}
/** The word for a no without a reason. A reason goes to Codex as a message, because its answer has no place for one. */
export const DENIED = "The user denied this action.";

/** What each mode allows. "auto_review" is Codex's own check of the risk. The others name "user", because for some accounts that check is the usual one. */
const MODES: Record<Mode, { approvalPolicy: string; approvalsReviewer: string; reads?: true }> = {
  default: { approvalPolicy: "untrusted", approvalsReviewer: "user" },
  acceptEdits: { approvalPolicy: "on-request", approvalsReviewer: "user" },
  plan: { approvalPolicy: "never", approvalsReviewer: "user", reads: true },
  auto: { approvalPolicy: "on-request", approvalsReviewer: "auto_review" },
};
const COMMANDS: SlashCommand[] = [["clear", "Start a new conversation"], ["compact", "Summarize the conversation to free context"], ["model", "Change the model", "<model>"], ["effort", "Change the effort level", "<level>"], ["rename", "Rename this conversation", "<name>"]]
  .map(([name, description, argumentHint = ""]) => ({ name, description, argumentHint }));

/** Enough of a message to know which one it is. */
const startOf = ({ message: { content } }: SDKUserMessage): string => { const text = typeof content === "string" ? content : content.map((p) => (p.type === "text" ? p.text : "[image]")).join(" "); return text.length > 80 ? `${text.slice(0, 80)}…` : text; };

export type CodexModel = ModelInfo & { codexEfforts?: string[] };
type Asked = { id: number | string; method: string; params: any };
/** One `codex app-server`: questions with their answers, and what it says by itself. */
class Server {
  #child: ChildProcess;
  #next = 0;
  #waits = new Map<number, { ok: (r: any) => void; no: (e: Error) => void }>();
  #said = "";
  /** Null: it ended because you closed it. */
  readonly over: Promise<Error | null>;
  constructor(child: ChildProcess, says: (method: string, params: any) => void = () => {}, asks: (a: Asked) => void = () => {}) {
    this.#child = child;
    child.stderr?.setEncoding("utf8").on("data", (d: string) => { this.#said = (this.#said + d).slice(-500); });
    child.stdin!.on("error", () => {}); // it ended while something was on the way: `over` says so
    createInterface({ input: child.stdout! }).on("line", (l) => {
      let m: any;
      try { m = JSON.parse(l); } catch { return; }
      // One bad line must not end the process: the other sessions live in it too.
      if (m.method) { try { return m.id === undefined ? says(m.method, m.params) : asks(m); } catch (e) { return console.error(`Codex said something that was not understood (${m.method}): ${(e as Error).message}`); } }
      const wait = this.#waits.get(m.id);
      this.#waits.delete(m.id);
      if (m.error) wait?.no(new Error(m.error.message)); else wait?.ok(m.result);
    });
    this.over = new Promise((done) => {
      const end = (why: string) => { const e = new Error(why); for (const w of this.#waits.values()) w.no(e); this.#waits.clear(); done(child.killed ? null : e); };
      child.once("error", (e) => end(e.message)).once("exit", (code, signal) => end(`${signal ?? `exit code ${code}`}${this.#said ? `: ${this.#said.trim()}` : ""}`));
    });
  }
  ask(method: string, params: object = {}): Promise<any> {
    if (this.#child.exitCode !== null || this.#child.signalCode !== null || !this.#child.stdin!.writable) return Promise.reject(new Error("Codex has ended."));
    return new Promise((ok, no) => { this.#waits.set(++this.#next, { ok, no }); this.#write({ id: this.#next, method, params }); });
  }
  reply(id: Asked["id"], result: object): void { this.#write({ id, result }); }
  refuse(id: Asked["id"], message: string): void { this.#write({ id, error: { code: -32601, message } }); }
  async hello(): Promise<void> {
    await this.ask("initialize", { clientInfo: { name: "hwee", title: "Hwee", version: "1" }, capabilities: { experimentalApi: true, requestAttestation: false } });
    this.#write({ method: "initialized" });
  }
  async models(configured?: string): Promise<CodexModel[]> {
    const data: any[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.ask("model/list", { cursor });
      data.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    const usual = configured || data.find((m) => m.isDefault)?.model;
    const levels = (m: any) => m?.supportedReasoningEfforts?.map((e: any) => e.reasoningEffort).filter((e: string) => CODEX_EFFORTS.some((v) => v === e));
    return [{ value: "default", resolvedModel: usual, displayName: "Default", description: usual ?? "", codexEfforts: levels(data.find((m) => m.model === usual)) },
      ...data.filter((m) => !m.hidden).map((m) => ({ value: m.model, displayName: m.displayName, description: m.description, codexEfforts: levels(m) }))];
  }
  async usage() {
    const { rateLimits: r } = await this.ask("account/rateLimits/read");
    const of = (minutes: number) => {
      const w = [r?.primary, r?.secondary].find((x) => x?.windowDurationMins === minutes);
      return typeof w?.usedPercent === "number" ? { utilization: w.usedPercent, resets_at: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null } : null;
    };
    return { session: { total_cost_usd: null }, rate_limits: { five_hour: of(300), seven_day: of(10_080) } };
  }
  close(): void { this.#child.kill(); }
  #write(m: object): void { if (this.#child.stdin!.writable) this.#child.stdin!.write(`${JSON.stringify(m)}\n`); }
}
const ARGS = ["app-server"];
function needBin(): string {
  const bin = codexBin();
  if (!bin) throw Object.assign(new Error("Codex was not found on this computer. Install it from https://developers.openai.com/codex, then try again."), { status: 409 });
  return bin;
}

/** Commands and models. Starts no conversation, so it uses no tokens. */
async function inspect<T>(cwd: string, env: Record<string, string>, read: (server: Server) => Promise<T>): Promise<T> {
  const server = new Server(start(needBin(), ARGS, { cwd, env, stdio: ["pipe", "pipe", "pipe"] }).child);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("Codex did not answer in 15 seconds. Try again.")), 15_000); });
  try { return await Promise.race([late, server.hello().then(() => read(server))]); } finally { clearTimeout(timer); server.close(); }
}

export const codexCatalog = (cwd: string, env: Record<string, string>) => inspect(cwd, env, async (server) => {
  const { config } = await server.ask("config/read", { cwd, includeLayers: false });
  return { commands: COMMANDS, models: await server.models(config.model) };
});
export const codexUsage = (cwd: string, env: Record<string, string>) => inspect(cwd, env, (server) => server.usage());

type Start = { lost: (unconfirmed?: string) => void; updateContext: (percentage: number, model: string) => void; effort?: string; beforeTurnId?: string; prompt: AsyncIterable<SDKUserMessage>; options: Options; /** Codex gives each conversation its id. Called before `initializationResult` has its answer, and again after "/clear" with an init message. */ named: (id: string) => void };
/** The part of the SDK's Query that live.ts uses. */
export const codexQuery = (o: Start): Query => new Codex(o) as unknown as Query;

class Codex {
  #o: Start;
  #server: Server;
  #ready: Promise<{ commands: SlashCommand[]; models: CodexModel[] }>;
  #out: SDKMessage[] = [];
  #wake = () => {};
  #end: { why: Error | null } | null = null;
  #thread = "";
  #canResume = false;
  #restoring = false;
  #turn = "";
  /** Until the turn ends. A message waits for that, so until then you can take it back. */
  #works: Promise<void> | null = null;
  #rests = () => {};
  /** Until Codex says that the turn began, a moment after it took your message. Before that it refuses to stop it. */
  #known: Promise<void> | null = null;
  #knows = () => {};
  /** On its way to Codex. A turn can end so fast that all of it comes together with the answer. */
  #sent: SDKUserMessage | null = null;
  #mode: Mode;
  #model: string | undefined;
  #effort: string | undefined;
  /** What Codex uses when you chose nothing. */
  #usual = { model: "", effort: "" };
  #defaultModel = "";
  #models: CodexModel[] = [];
  #writes: object = {};
  /** Your own instructions for Codex, and those of Hwee. */
  #instructions = "";
  #usage: any = null;
  /** Items that began and did not end: a question about one names only its id. */
  #open = new Map<string, Map<string, NonNullable<ReturnType<typeof stepOf>>>>();
  #asked = new Map<Asked["id"], AbortController>();

  constructor(o: Start) {
    this.#o = o;
    const { options: { model, effort, permissionMode } } = o;
    this.#mode = permissionMode as Mode; this.#model = model === "default" ? undefined : model; this.#effort = o.effort ?? (typeof effort === "string" ? effort : undefined);
    this.#server = this.#start();
    this.#ready = this.#begin();
    this.#ready.then(() => { this.#canResume = true; return this.#feed(); }).catch((e: Error) => { this.#finish(e); this.#server.close(); });
  }

  #start(): Server {
    const { cwd, env, spawnClaudeCodeProcess } = this.#o.options;
    const server = new Server(spawnClaudeCodeProcess!({ command: needBin(), args: ARGS, cwd, env: env!, signal: new AbortController().signal }) as unknown as ChildProcess, (m, p) => { if (server === this.#server && !this.#end) this.#hear(m, p); }, (a) => { if (server === this.#server && !this.#end) void this.#request(a); });
    void server.over.then((why) => {
      if (this.#end || server !== this.#server) return;
      if (!why || !this.#canResume) return this.#finish(why);
      void this.#restore();
    });
    return server;
  }

  /** Reopen the same thread once. Never replay a command or an approval after a broken connection. */
  async #restore() {
    this.#canResume = false;
    this.#restoring = true;
    this.#busy();
    this.#turn = "";
    for (const controller of this.#asked.values()) controller.abort();
    this.#asked.clear(); this.#open.clear();
    this.#o.lost(this.#sent?.uuid);
    this.#sent = null;
    const timer = setTimeout(() => this.#server.close(), 15_000);
    try {
      this.#server = this.#start();
      await this.#server.hello();
      const back = await this.#server.ask("thread/resume", { threadId: this.#thread, excludeTurns: true, ...this.#how() });
      if (this.#end) return;
      if (back.thread.id !== this.#thread) throw new Error("Codex returned a different conversation.");
      this.#init();
      this.#say({ type: "system", subtype: "local_command_output", content: "Codex reconnected. No message or command was repeated." });
    } catch (e) {
      this.#finish(e as Error);
      this.#server.close();
    } finally {
      clearTimeout(timer);
      this.#restoring = false;
      this.#rest();
    }
  }

  /* ---------- the conversation ---------- */
  #rules() { const { reads, ...rules } = MODES[this.#mode]; return { rules, reads }; }
  /** For a new conversation, and for one that goes on. */
  #how(): object { const { rules, reads } = this.#rules(); return { cwd: this.#o.options.cwd, ...rules, sandbox: reads ? "read-only" : "workspace-write", ...(this.#model ? { model: this.#model } : {}), developerInstructions: this.#instructions }; }
  async #begin() {
    const { cwd, resume, forkSession, resumeSessionAt, title, systemPrompt } = this.#o.options;
    await this.#server.hello();
    const { config } = await this.#server.ask("config/read", { cwd, includeLayers: false }), w = config.sandbox_workspace_write ?? {};
    this.#writes = { type: "workspaceWrite", writableRoots: w.writable_roots ?? [], networkAccess: w.network_access === true, excludeTmpdirEnvVar: w.exclude_tmpdir_env_var === true, excludeSlashTmp: w.exclude_slash_tmp === true };
    const more = typeof systemPrompt === "object" && "append" in systemPrompt ? systemPrompt.append : "";
    this.#instructions = [config.developer_instructions, more].filter(Boolean).join("\n\n");
    const how = this.#how();
    const began = forkSession ? await this.#server.ask("thread/fork", { threadId: resume, lastTurnId: resumeSessionAt, beforeTurnId: this.#o.beforeTurnId, excludeTurns: true, ...how })
      : resume ? await this.#server.ask("thread/resume", { threadId: resume, excludeTurns: true, ...how }) : await this.#server.ask("thread/start", how);
    this.#take(began);
    this.#o.named(this.#thread);
    if (title) await this.#name(title);
    const models = this.#models = await this.#server.models(config.model);
    this.#defaultModel = config.model || models[0].resolvedModel || began.model;
    if (!this.#allows(this.#effort)) this.#effort = undefined;
    this.#init();
    return { commands: COMMANDS, models };
  }
  #take(began: any): void { this.#thread = began.thread.id; this.#usual = { model: began.model, effort: began.reasoningEffort ?? "" }; this.#usage = null; }
  #init(): void { this.#say({ type: "system", subtype: "init", session_id: this.#thread, cwd: this.#o.options.cwd, skills: [], apiKeySource: "none", model: this.#model ?? this.#usual.model, effort: this.#effort ?? "" }); }
  #name(name: string) { return this.#server.ask("thread/name/set", { threadId: this.#thread, name }); }

  /** One after the other: the next message is taken only when Codex is free. */
  async #feed(): Promise<void> {
    for await (const m of this.#o.prompt) {
      while (this.#works) await this.#works;
      if (this.#end) return;
      try { await this.#send(m); } catch (e) { if (this.#end) return; if (this.#restoring) continue; this.#read(); this.#result({ is_error: true, result: `Codex did not take ${m.shouldQuery === false ? "the output of your command" : `your message "${startOf(m)}", so it is not in the conversation. Send it again`}. It said: ${(e as Error).message}` }); }
    }
  }
  async #send(m: SDKUserMessage): Promise<void> {
    this.#sent = m;
    const { content } = m.message, parts = typeof content === "string" ? [{ type: "text" as const, text: content }] : content, text = typeof content === "string" ? content : "", threadId = this.#thread;
    const [, word, rest = ""] = text.match(/^\/(clear|compact|model|effort|rename)(?:\s+([\s\S]+))?$/) ?? [];
    if (m.shouldQuery === false) await this.#server.ask("thread/inject_items", { threadId, items: [{ type: "message", role: "user", content: parts.map((p) => ({ type: "input_text", text: (p as { text: string }).text })) }] });
    else if (word === "rename" && rest) await this.#name(rest.trim());
    else if (word === "model" && rest) await this.setModel(rest.trim());
    else if (word === "effort" && rest) {
      const level = effortOf(text, true);
      if (level === null || !this.#allows(level)) this.#say({ type: "system", subtype: "local_command_output", content: "Unknown effort level. The previous level still applies." });
      else this.#effort = level || undefined;
    }
    else if (word === "clear") { this.#take(await this.#server.ask("thread/start", { ...this.#how(), model: this.#model ?? this.#usual.model })); this.#init(); }
    else {
      const { rules, reads } = this.#rules(), input = parts.flatMap((p: any): object[] => (p.type === "text" ? [{ type: "text", text: p.text, text_elements: [] }] : p.type === "image" ? [{ type: "image", url: `data:${p.source.media_type};base64,${p.source.data}` }] : []));
      this.#busy();
      try {
        if (word === "compact") await this.#server.ask("thread/compact/start", { threadId });
        else await this.#server.ask("turn/start", { threadId, input, clientUserMessageId: m.uuid, ...rules, sandboxPolicy: reads ? { type: "readOnly", networkAccess: false } : this.#writes, model: this.#model ?? this.#usual.model, effort: this.#effort ?? (this.#allows(this.#usual.effort) && this.#usual.effort || null) });
      } catch (e) { if (!this.#restoring) this.#rest(); throw e; }
      this.#read();
      return void await this.#works; // its end says the result
    }
    this.#read();
    this.#result({});
  }
  #busy(): void { if (this.#works) return; this.#works = new Promise((done) => { this.#rests = done; }); this.#known = new Promise((done) => { this.#knows = done; }); }
  #rest(): void { this.#turn = ""; this.#works = null; this.#rests(); this.#knows(); }

  /* ---------- what Codex says ---------- */
  #hear(method: string, p: any): void {
    if (method === "serverRequest/resolved") return this.#asked.get(p.requestId)?.abort(); // answered in another place, or its turn ended
    // Helpers ask for approval too. Item ids are local to their thread.
    let opened = this.#open.get(p?.threadId);
    const step = method === "item/started" && (p.threadId === this.#thread || kindOf(p.item) === "fileChange") ? stepOf(p.item) : null;
    if (step) {
      if (!opened) this.#open.set(p.threadId, (opened = new Map()));
      opened.set(p.item.id, step);
    }
    const started = method === "item/completed" && opened?.delete(p.item.id);
    if (method === "turn/completed" || method === "thread/closed" || (started && !opened?.size)) this.#open.delete(p.threadId);
    if (p?.threadId !== this.#thread) return;
    if (method === "item/started" || method === "item/completed") this.#agents(p.item, method === "item/completed");
    switch (method) {
      case "turn/started": this.#canResume = true; this.#busy(); this.#turn = p.turn.id; this.#knows(); this.#read(); return this.#say({ type: "stream_event", event: { type: "message_start" } });
      case "item/agentMessage/delta": return this.#say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: p.delta } } });
      case "item/started": if (step) this.#say(callOf(step)); return;
      case "item/completed": {
        if (kindOf(p.item) === "userMessage") return; // the page has it already
        const step = started ? stepOf(p.item) : null;
        return (step ? [resultOf(step)] : messagesOf(p.item)).forEach((m) => this.#say(m));
      }
      case "thread/tokenUsage/updated": {
        this.#usage = p.tokenUsage;
        const used = p.tokenUsage?.last?.totalTokens, max = p.tokenUsage?.modelContextWindow;
        if (typeof used === "number" && max > 0) this.#o.updateContext(100 * used / max, this.#model ?? this.#usual.model);
        return;
      }
      case "turn/completed": {
        const { status, error } = p.turn;
        this.#result(status === "interrupted" ? { subtype: "error_during_execution" } : status === "failed" ? { is_error: true, result: error?.message ?? "Codex could not finish this turn." } : {});
        return this.#rest();
      }
    }
  }
  #agents(item: any, done: boolean) {
    const activity = kindOf(item) === "subAgentActivity";
    if (!activity && kindOf(item) !== "collabAgentToolCall") return;
    const states = item.agentsStates ?? {};
    const ids = activity ? [item.agentThreadId] : [...new Set([...(item.receiverThreadIds ?? []), ...Object.keys(states)])];
    for (const id of ids) {
      const state = states[id], status = state?.status ?? (activity ? item.kind : item.status === "failed" ? "errored" : "running");
      if (["running", "started", "interacted", "pendingInit"].includes(status)) {
        if (!activity && !state && item.tool !== "spawnAgent") continue;
        this.#say({ type: "system", subtype: "task_started", task_id: id, task_type: "local_agent", description: item.agentPath || item.prompt || id, subagent_type: [item.model, status].filter(Boolean).join(" · "), is_backgrounded: true });
      } else if (done) {
        this.#say({ type: "system", subtype: "task_notification", task_id: id });
        this.#say({ type: "system", subtype: "local_command_output", content: `Subagent ${item.agentPath || id} · ${status}${state?.message ? "\n" + state.message : ""}` });
      }
    }
  }

  /** Codex has read your message: it is no longer "Queued". */
  #read(): void { if (this.#sent) this.#say({ ...this.#sent, isReplay: true }); this.#sent = null; }
  #result(more: object): void { this.#say({ type: "result", subtype: "success", is_error: false, result: "", ...more }); }
  #say(m: object): void { this.#out.push(m as SDKMessage); this.#wake(); }
  #finish(why: Error | null): void { this.#end ??= { why }; this.#rest(); this.#wake(); }
  async *[Symbol.asyncIterator](): AsyncGenerator<SDKMessage> {
    for (;;) {
      const next = this.#out.shift();
      if (next) yield next;
      else if (this.#end) { if (this.#end.why) throw this.#end.why; return; }
      else await new Promise<void>((done) => { this.#wake = done; });
    }
  }

  /* ---------- what Codex asks you ---------- */
  async #request({ id, method, params: p }: Asked): Promise<void> {
    const stop = new AbortController(), server = this.#server;
    this.#asked.set(id, stop);
    /** Null: nobody waits for the answer any more. */
    const ask = async (tool: string, input: Record<string, unknown>, always?: string) => {
      const suggestions: PermissionUpdate[] = always === undefined ? [] : [{ type: "addRules", behavior: "allow", destination: "session", rules: [{ toolName: tool, ruleContent: always }] }];
      const r = await this.#o.options.canUseTool!(tool, input, { signal: stop.signal, suggestions, requestId: randomUUID(), toolUseID: String(p.itemId ?? id) } as Parameters<NonNullable<Options["canUseTool"]>>[2]);
      return stop.signal.aborted ? null : r;
    };
    const explain = async (r: Awaited<ReturnType<typeof ask>>) => {
      if (r?.behavior !== "deny" || r.message === DENIED) return;
      if (p.turnId && await server.ask("turn/steer", { threadId: p.threadId, expectedTurnId: p.turnId, input: [{ type: "text", text: r.message, text_elements: [] }] }).then(() => true, () => false)) return;
      this.#say({ type: "system", subtype: "local_command_output", content: `Codex did not get your reason. Send it as a message: ${r.message}` });
    };
    const decide = async (tool: string, input: Record<string, unknown>, always?: string) => {
      const offered = (decision: string) => p.availableDecisions == null || p.availableDecisions.includes(decision);
      const no = offered("decline") ? "decline" : "cancel";
      if (!offered("accept") || !offered(no)) {
        this.#say({ type: "system", subtype: "local_command_output", content: no === "cancel" && offered(no) ? "Hwee could only cancel the turn. The command was not approved." : "Codex did not offer a choice Hwee can show. The command was not approved." });
        return offered(no) ? server.reply(id, { decision: no }) : server.refuse(id, "Unsupported approval choices.");
      }
      const r = await ask(tool, input, offered("acceptForSession") ? always : undefined);
      if (!r) return;
      server.reply(id, { decision: r.behavior === "deny" ? no : r.updatedPermissions?.length && offered("acceptForSession") ? "acceptForSession" : "accept" });
      await explain(r);
    };
    try {
      switch (method) {
        case "item/commandExecution/requestApproval": {
          const command = p.command ? plainCommand(p.command) : "", net = p.networkApprovalContext, host = net && `${net.protocol}://${net.host}`, away = p.cwd && p.cwd !== this.#o.options.cwd ? p.cwd : "", typing = p.kind === "writeStdin";
          const reason = p.reason || (p.approvalId && "Codex asks for additional approval for this action.");
          const notes = [reason, p.additionalPermissions && `Extra permissions: ${JSON.stringify(p.additionalPermissions)}`, host && `It wants to reach ${host}.`, away && `It runs in ${away}.`, typing && "It types into a program that runs already."].filter(Boolean).join(" ");
          // More than a command: these also keep the short card of the list from allowing it without the note.
          return await decide("Bash", { ...(command ? { command } : {}), ...(notes ? { description: notes } : {}), ...(reason ? { reason } : {}), ...(p.additionalPermissions ? { additionalPermissions: p.additionalPermissions } : {}), ...(host ? { host } : {}), ...(away ? { cwd: away } : {}), ...(typing ? { typing } : {}) }, host || command || undefined);
        }
        case "item/fileChange/requestApproval": {
          const item = this.#open.get(p.threadId)?.get(p.itemId), step = item?.name === "Edit" ? item : null;
          const file = step?.input.file_path, notes = [!file ? "Codex does not say which files." : !step?.input.diff && "Codex did not show the changes.", p.reason, p.grantRoot && `This also allows every later change in ${p.grantRoot}.`].filter(Boolean).join(" ");
          return await decide("Edit", { ...step?.input, ...(notes ? { description: notes } : {}) }, file && step?.input.diff ? String(file) : undefined);
        }
        case "item/permissions/requestApproval": {
          const r = await ask("Permissions", { description: p.reason ?? "Codex asks for more rights in this turn.", permissions: p.permissions });
          if (r) server.reply(id, { permissions: r.behavior === "allow" ? p.permissions : {}, scope: "turn" });
          return await explain(r);
        }
        case "item/tool/requestUserInput": {
          // What you write here is saved in the conversation, so it is no place for a secret.
          if (p.questions.some((q: any) => q.isSecret)) { this.#say({ type: "system", subtype: "local_command_output", content: "Codex asked for a secret. Hwee does not pass one on: give it in a terminal." }); return server.reply(id, { answers: {} }); }
          const r = await ask("AskUserQuestion", { questions: p.questions.map((q: any) => ({ question: q.question, header: q.header, multiSelect: false, options: q.options ?? [] })) });
          if (!r) return;
          const said = (r.behavior === "allow" ? r.updatedInput?.answers ?? {} : {}) as Record<string, string>;
          return server.reply(id, { answers: Object.fromEntries(p.questions.flatMap((q: any) => (said[q.question] ? [[q.id, { answers: [said[q.question]] }]] : []))) });
        }
        case "mcpServer/elicitation/request": {
          // A yes or no, for example before a tool of that server runs. A form or a web page has no place here.
          if (p.mode !== "form" || Object.keys(p.requestedSchema?.properties ?? {}).length) { this.#say({ type: "system", subtype: "local_command_output", content: `${p.serverName} asked for something that Hwee cannot show, so it got a no: ${p.message ?? p.title ?? p.mode}` }); return server.reply(id, { action: "decline", content: null, _meta: null }); }
          const r = await ask(`mcp__${p.serverName}`, { description: p.message, ...(p._meta ? { details: p._meta } : {}) });
          if (r) server.reply(id, { action: r.behavior === "allow" ? "accept" : "decline", content: r.behavior === "allow" ? {} : null, _meta: null });
          return await explain(r);
        }
        default: server.refuse(id, `Hwee does not know ${method}.`);
      }
    } catch (e) { server.refuse(id, `Hwee could not ask: ${(e as Error).message}`); } finally { if (this.#asked.get(id) === stop) this.#asked.delete(id); }
  }

  /* ---------- the calls of live.ts ---------- */
  initializationResult() { return this.#ready; }
  async supportedModels() { return (await this.#ready).models; }
  async steer(uuid: string, text: string, images: string[]) {
    const works = this.#works;
    if (works && !this.#turn && !this.#restoring) await this.#known;
    const turn = this.#turn;
    if (!turn || !works || works !== this.#works || this.#restoring || this.#end) throw new Error("There is no active Codex turn.");
    const input = [...(text ? [{ type: "text", text, text_elements: [] }] : []), ...images.map((url) => ({ type: "image", url }))];
    await this.#server.ask("turn/steer", { threadId: this.#thread, expectedTurnId: turn, clientUserMessageId: uuid, input });
  }
  async interrupt() {
    const works = this.#works;
    await this.#known;
    if (!works || works !== this.#works) return; // it ended by itself
    try { await this.#server.ask("turn/interrupt", { threadId: this.#thread, turnId: this.#turn }); } catch (e) { if (works === this.#works) throw e; }
  }
  /** The next turn uses these. The one that runs keeps its own. */
  async setPermissionMode(mode: Mode) { this.#mode = mode; }
  async setModel(model?: string) {
    await this.#ready;
    this.#model = model === "default" ? undefined : model;
    if (!this.#model) this.#usual.model = this.#defaultModel;
    if (!this.#allows(this.#effort)) this.#effort = undefined;
  }
  #allows(level?: string): boolean {
    const model = this.#models.find((m) => m.value === (this.#model ?? this.#usual.model));
    return !level || (model?.codexEfforts?.includes(level) ?? true);
  }
  async applyFlagSettings(s: { effortLevel?: string }) {
    if (!this.#allows(s.effortLevel)) throw new HttpError(400, "This model does not support that effort level.");
    this.#effort = s.effortLevel;
  }
  async getSettings() { return { applied: { model: this.#model ?? "default", effort: this.#effort ?? null } }; }
  async cancelAsyncMessage() { return false; } // what waits is still in live.ts, and what Codex has it reads at once
  async stopTask() { throw new Error("A Codex helper is controlled by its parent thread."); }
  async mcpServerStatus() {
    const data: any[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.#server.ask("mcpServerStatus/list", { threadId: this.#thread, detail: "toolsAndAuthOnly", cursor });
      data.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    return data.map((s) => {
      const state = s.runtimeStatus;
      const status = state === "disabled" ? "disabled" : s.authStatus === "notLoggedIn" || state === "authenticationRequired" ? "needs-auth"
        : s.toolsError || state === "failed" || state === "cancelled" ? "failed" : state === "starting" || state === "notStarted" ? "pending" : "connected";
      return { name: s.name, status, error: s.toolsError ?? undefined, tools: Object.keys(s.tools ?? {}).map((name) => ({ name })) };
    });
  }
  async getContextUsage() {
    const max = this.#usage?.modelContextWindow, used = this.#usage?.last?.totalTokens;
    if (!max || typeof used !== "number") throw new Error("Codex says this after its first answer here.");
    return { totalTokens: used, maxTokens: max, percentage: (used / max) * 100, categories: [], model: this.#model ?? this.#usual.model };
  }
  async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET() {
    await this.#ready;
    return this.#server.usage();
  }
  /** At once, and not when the process is gone: until then a message would go to a session that nobody reads. */
  close() { this.#finish(null); this.#server.close(); }
}
