#!/usr/bin/env node
/** A made-up `codex app-server` for the tests. What you write decides what it does, and it notes every request in the file FAKE_LOG. */
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const LOG = process.env.FAKE_LOG!, id = process.env.FAKE_ID ?? "01a00000-0000-7000-8000-000000000001";
const put = (m: object): void => { process.stdout.write(`${JSON.stringify(m)}\n`); }, say = (method: string, params: object) => put({ method, params: { threadId: id, turnId: "turn-1", ...params } });
const command = { type: "commandExecution", id: "exec-1", command: "/bin/zsh -lc 'npm test'", cwd: "/", status: "inProgress" }, change = { type: "fileChange", id: "exec-2", changes: [{ path: "/p/a.txt", kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }], status: "inProgress" };
const end = (status = "completed", error: object | null = null) => say("turn/completed", { turn: { id: "turn-1", status, error } });
const waits = new Map<number, (r: any) => void>();
let asked = 0;
const ask = (method: string, params: object) => new Promise<any>((done) => { waits.set(asked, done); put({ id: asked++, method, params: { threadId: id, turnId: "turn-1", ...params } }); });

async function turn(text: string): Promise<void> {
  began = true; say("turn/started", { turn: { id: "turn-1" } });
  say("turn/started", { threadId: "a helper", turn: { id: "turn-of-helper" } });
  if (text === "wait") return; // until it is interrupted
  if (text === "fail") return end("failed", { message: "Usage limit reached." });
  if (text === "slowdie") {
    say("item/agentMessage/delta", { delta: "partial" });
    setTimeout(() => process.exit(3), 300); return;
  }
  if (text === "context") say("thread/tokenUsage/updated", { tokenUsage: { last: { totalTokens: 2400 }, modelContextWindow: 8000 } });
  if (text === "agents" || text === "agentdone") {
    const done = text === "agentdone";
    say("item/completed", { item: { type: "collabAgentToolCall", tool: done ? "wait" : "spawnAgent", id: text, prompt: "Check the build", status: "completed", receiverThreadIds: ["helper"], agentsStates: { helper: done ? { status: "completed", message: "Build passed." } : { status: "running" } } } });
  }
  if (text === "die") process.exit(3);
  if (text === "run") {
    say("item/started", { item: command });
    const { decision } = await ask("item/commandExecution/requestApproval", { itemId: "exec-1", kind: "command", command: command.command, cwd: process.cwd(), reason: null });
    say("item/completed", { item: { ...command, status: decision === "decline" ? "declined" : "completed", exitCode: decision === "decline" ? null : 0, aggregatedOutput: "ok\n" } });
  }
  if (text === "callback") await ask("item/commandExecution/requestApproval", { itemId: "exec-1", command: command.command, cwd: process.cwd(), approvalId: "again" });
  if (text === "retry" || text === "more" || text === "once" || text === "cancel") await ask("item/commandExecution/requestApproval", {
    itemId: "exec-1", command: command.command, cwd: process.cwd(), reason: text === "retry" ? "Command failed. Retry without sandbox?" : null,
    additionalPermissions: text === "more" ? { fileSystem: { write: ["/more"] } } : null,
    availableDecisions: text === "once" ? ["accept", "decline"] : text === "cancel" ? ["cancel"] : null,
  });
  if (text === "helper" || text === "missing" || text === "closed") {
    const threadId = "a helper";
    say("item/started", { item: { ...change, changes: [{ ...change.changes[0], path: "/wrong" }] } });
    if (text !== "missing") say("item/started", { threadId, item: change });
    if (text === "closed") say("thread/closed", { threadId });
    await ask("item/fileChange/requestApproval", { threadId, itemId: change.id, reason: "Please check." });
    say("item/completed", { threadId, item: change });
  }
  if (text === "verify") await ask("mcpServer/elicitation/request", { serverName: "docs", mode: "openai/userVerification", title: "Verify", description: "Please verify." });
  if (text === "mcp" || text === "standalone") await ask("mcpServer/elicitation/request", { turnId: text === "standalone" ? null : "turn-1", serverName: "docs", mode: "form", message: "Look up?", requestedSchema: { properties: {} } });
  if (text === "net") await ask("item/commandExecution/requestApproval", { itemId: "exec-3", kind: "command", command: "/bin/zsh -lc 'curl a.b'", cwd: "/elsewhere", reason: "It needs the web.", networkApprovalContext: { host: "a.b", protocol: "https" } });
  if (text === "edit") { say("item/started", { item: change }); await ask("item/fileChange/requestApproval", { itemId: "exec-2", reason: null, grantRoot: null }); say("item/completed", { item: { ...change, status: "completed" } }); }
  if (text === "secret") await ask("item/tool/requestUserInput", { itemId: "q", questions: [{ id: "k", header: "Key", question: "Key?", isSecret: true, options: null }] });
  if (text === "question") await ask("item/tool/requestUserInput", { itemId: "q", questions: [{ id: "c", header: "Colour", question: "Which colour?", isSecret: false, options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }] });
  if (text === "late") { say("item/started", { item: command }); await ask("item/commandExecution/requestApproval", { itemId: "exec-1", kind: "command", command: command.command, cwd: process.cwd() }); }
  if (text === "bad") await ask("item/tool/requestUserInput", { itemId: "q" });
  if (text === "patch") { const two = { ...change, id: "exec-5", changes: [change.changes[0], { path: "/p/b.txt", kind: { type: "add" }, diff: "x".repeat(5_000) + "\nlast" }] }; say("item/started", { item: two }); await ask("item/fileChange/requestApproval", { itemId: "exec-5", reason: "Outside the project.", grantRoot: null }); }
  if (text === "gone") { void ask("item/commandExecution/requestApproval", { itemId: "exec-4", kind: "command", command: "ls", cwd: process.cwd() }); setTimeout(() => { say("serverRequest/resolved", { requestId: asked - 1 }); end(); }, 50); return; }
  if (text === "unknown") await ask("something/new", {});
  say("item/agentMessage/delta", { delta: "do" });
  say("item/completed", { threadId: "a helper", item: { type: "agentMessage", id: "msg-helper", text: "not yours" } });
  say("item/completed", { item: { type: "agentMessage", id: "msg-1", text: "done", phase: "final_answer" } });
  end();
}
let refuses = true, began = false;
const answers: Record<string, (p: any) => object> = {
  initialize: () => ({}), "config/read": () => ({ config: { model: process.env.FAKE_DEFAULT, developer_instructions: "Yours.", sandbox_workspace_write: { writable_roots: ["/more"], network_access: true } } }),
  "model/list": (p) => p.cursor ? { data: [{ model: "gpt-b", displayName: "GPT B", description: "", supportedReasoningEfforts: [{ reasoningEffort: "high" }] }, { model: "gpt-c", hidden: true }] }
    : { data: [{ model: "gpt-a", displayName: "GPT A", description: "", isDefault: true, supportedReasoningEfforts: ["low", "high", "ultra"].map((reasoningEffort) => ({ reasoningEffort })) }], nextCursor: "more" },
  "mcpServerStatus/list": (p) => p.cursor ? { data: [{ name: "tickets", runtimeStatus: "failed", toolsError: "See https://user:pw@example.com/api?key=secret" }, { name: "notes", runtimeStatus: "disabled" }] }
    : { data: [{ name: "search", runtimeStatus: "connected", tools: { lookup: {}, find: {} } }, { name: "issues", authStatus: "notLoggedIn" }, { name: "chat", runtimeStatus: "starting" }], nextCursor: "more" },
  "thread/start": (p) => ({ thread: { id }, model: p.model ?? "gpt-a", reasoningEffort: "high" }), "thread/resume": (p) => ({ thread: { id: p.threadId }, model: "gpt-b", reasoningEffort: null }), "thread/fork": () => ({ thread: { id }, model: "gpt-a", reasoningEffort: null }),
  "turn/start": (p) => { setImmediate(() => void turn(p.input[0].text)); return { turn: { id: "turn-1" } }; }, "turn/interrupt": () => { setImmediate(() => end("interrupted")); return {}; },
  "account/rateLimits/read": () => ({ rateLimits: { primary: { usedPercent: 45, windowDurationMins: 10_080, resetsAt: 1_800_000_000 }, secondary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_800_000_000 } } }),
};
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  appendFileSync(LOG, `${l}\n`);
  if (!m.method) { waits.get(m.id)?.(m.result ?? m.error); waits.delete(m.id); return; }
  if (m.id === undefined) return;
  if (m.method === "turn/start" && m.params.input[0].text === "refuse" && refuses) { refuses = false; return put({ id: m.id, error: { code: -32600, message: "not now" } }); }
  if (m.method === "turn/steer" && m.params.input[0].text === "Too late.") return put({ id: m.id, error: { code: -32600, message: "no active turn" } });
  if (m.method === "turn/start" && m.params.input[0].text === "before-ack") process.exit(3);
  if (m.method === "turn/start") began = false;
  if (m.method === "turn/start" && m.params.input[0].text === "slow") { put({ id: m.id, result: { turn: { id: "turn-1" } } }); return void setTimeout(() => void turn("wait"), 100); }
  if (m.method === "turn/interrupt" && !began) return put({ id: m.id, error: { code: -32600, message: "no active turn to interrupt" } });
  if (m.method === "thread/resume" && process.env.FAKE_HELD) return put({ id: m.id, error: { code: -32600, message: `thread ${m.params.threadId} already has an active writer` } });
  put({ id: m.id, result: answers[m.method]?.(m.params) ?? {} });
});
