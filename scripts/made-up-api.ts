import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtempSync, program } from "./temp.ts";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve, tmpdir, WINDOWS } from "../src/path.ts";
import { socketAt } from "../src/socket.ts";
import { tell } from "../src/windows.ts";

/*
 * The real session service and the real Claude Code, with a made-up Anthropic API on this computer. No account is used: each
 * test has a home folder of its own, a made-up key, and a proxy that is not there, so nothing can leave the computer.
 */
export type Seen = { at: string; model: string; text: string; system: string; /** The names of the tools that Claude can call. */ tools: string[] };
/** "read:<path>" reads that file with the Read tool, then answers. "write:<path>" writes to it. "run:<command>" runs it in the background. "call:<tool> <input>" calls any other tool. */
export type Says = `read:${string}` | `write:${string}` | `run:${string}` | `call:${string} ${string}` | "ok" | "tool" | "403" | "429" | "long" | "hang" | "busy";
/** Each profile has a path of its own, so the API knows who asks and can answer each in another way. */
export async function madeUpApi() {
  const seen: Seen[] = [], says: Record<string, Says> = {}, held: (() => void)[] = [];
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const [, at, path] = req.url!.match(/^\/(\w+)(\/.*)$/) ?? [], error = (status: number, type: string, message: string, more = {}) => void res.writeHead(status, { "content-type": "application/json", "x-should-retry": "false", ...more }).end(JSON.stringify({ type: "error", error: { type, message } }));
    if (!path?.startsWith("/v1/messages") || path.includes("count_tokens")) return error(404, "not_found_error", "no");
    const b = JSON.parse(raw);
    if (!b.tools?.length) return error(400, "invalid_request_error", "only the main conversation is answered"); // for example the name of a session
    seen.push({ at, model: b.model, text: JSON.stringify(b.messages), system: JSON.stringify(b.system ?? ""), tools: b.tools.map((t: { name: string }) => t.name) });
    const asked = says[at] ?? "ok", did = JSON.stringify(b.messages.slice(b.messages.findLastIndex((m: any) => m.role === "assistant") + 1)).includes('"tool_result"'), say = did && /^(read|write|run|call):/.test(asked) ? "ok" : asked;
    if (say === "hang") await new Promise<void>((go) => held.push(go));
    if (say === "403") return error(403, "permission_error", "This organization is refused.");
    if (say === "429") return error(429, "rate_limit_error", "The limit is reached.");
    if (say === "long") return error(400, "invalid_request_error", "prompt is too long: 300000 tokens > 200000 maximum");
    if (say === "busy") return error(529, "overloaded_error", "Overloaded");
    const id = `msg_${randomUUID().replaceAll("-", "")}`, usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 5 };
    const call = say.match(/^call:(\S+) (.*)$/s), input = call ? JSON.parse(call[2]) : say === "tool" ? { command: "touch made-by-tool" } : say.startsWith("read:") ? { file_path: say.slice(5) } : say.startsWith("write:") ? { file_path: say.slice(6), content: "changed" } : say.startsWith("run:") ? { command: say.slice(4), description: "Run the long test", run_in_background: true } : null;
    const part = input ? { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name: call ? call[1] : say === "tool" || say.startsWith("run:") ? "Bash" : say.startsWith("write:") ? "Write" : "Read", input: {} } : { type: "text", text: "" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, o: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
    send("message_start", { message: { id, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    send("content_block_start", { index: 0, content_block: part });
    send("content_block_delta", { index: 0, delta: input ? { type: "input_json_delta", partial_json: JSON.stringify(input) } : { type: "text_delta", text: `Answer ${seen.length} from ${at}.` } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: input ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop", {}); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen,
    set: (at: string, how: Says) => { says[at] = how; }, go: () => held.splice(0).forEach((f) => f()),
    of: (at: string) => seen.filter((s) => s.at === at), stop: () => { server.closeAllConnections(); server.close(); },
  };
}
/** What Claude read from its tools, in order. Claude Code also sends requests of its own after an answer, so the last request is not always the one of a step. */
export const readBy = (all: Seen[]): string[] => (all.length ? JSON.parse(all.at(-1)!.text) as { content: unknown }[] : []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((x) => x.type === "tool_result").map((x) => JSON.stringify(x.content));
type Api = Awaited<ReturnType<typeof madeUpApi>>;
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ;) {
    const v = await look(); if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000} s for: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
/** A home folder with the profiles "a" and "b", and more when `sends` names them, and the session service on it. */
export async function home(api: Api, sends: Record<string, string[]> = { a: ["b"], b: ["a"] }, /** A real one only for a test with the page service. */ port = 1) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mv-"))), state = join(root, "state"), work = join(root, "work"), dir = (p: string) => join(root, p), bin = join(root, "claude");
  for (const d of [state, work, join(root, "run")]) mkdirSync(d);
  const all = [...new Set(["a", "b", ...Object.keys(sends)])];
  for (const p of all) { mkdirSync(dir(p)); writeFileSync(join(dir(p), "settings.json"), JSON.stringify({ env: { ANTHROPIC_BASE_URL: `${api.url}/${p}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CODE_MAX_RETRIES: "0" } })); }
  const profiles = (more: Record<string, object> = {}, to = sends) => writeFileSync(join(state, "profiles.json"), JSON.stringify({ profiles: all.map((id) => ({ id, name: id.toUpperCase(), dir: dir(id), folders: [], colour: "pink", keys: true, sendsTo: to[id] ?? [], ...more[id] })) }));
  profiles();
  // `claude agents --json`: nothing runs outside this service. `claude auth status --json`: every profile has a login.
  program(bin, "#!/bin/sh\n[ \"$1\" = auth ] && echo '{\"loggedIn\":true}' || echo '[]'\n");
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, ...(WINDOWS ? { NODE_OPTIONS: process.env.NODE_OPTIONS, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } : {}), HOME: root, USERPROFILE: root, XDG_RUNTIME_DIR: join(root, "run"), DASHBOARD_STATE_DIR: state, DASHBOARD_FILES_DIR: join(root, "files"), DASHBOARD_PORT: String(port), DASHBOARD_CLAUDE_BIN: bin, ANTHROPIC_API_KEY: "sk-ant-made-up", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_AUTOUPDATER: "1", HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1" };
  let host: ChildProcess, log = "";
  const socket = socketAt(state, port, join(root, "run"));
  const ask = (method: string, path: string, body?: object) => new Promise<{ status: number; body: any }>((done, fail) => {
    const up = request({ socketPath: socket, agent: false, method, path, headers: { "x-link": "1", "content-type": "application/json" } }, async (res) => { let t = ""; for await (const c of res.setEncoding("utf8")) t += c; done({ status: res.statusCode!, body: JSON.parse(t || "{}") }); });
    up.on("error", fail); up.end(body && JSON.stringify(body));
  });
  const start = async () => {
    host = spawn(process.execPath, [resolve(import.meta.dirname, "../host.ts")], { env, stdio: ["ignore", "pipe", "pipe", ...(WINDOWS ? ["ipc" as const] : [])] });
    for (const s of [host.stdout!, host.stderr!]) s.setEncoding("utf8").on("data", (d) => { log += d; });
    await until("the session service", () => ask("GET", "/live").then((r) => r.status === 200, () => false));
  };
  const stop = (signal: NodeJS.Signals = "SIGTERM") => new Promise<void>((r) => { host.once("exit", () => r()); if (signal === "SIGTERM") tell(host); else host.kill(signal); });
  await start();
  let front: ChildProcess | undefined;
  /** The page service too, as a browser sees it. Gives the way to ask it, logged in with a made-up password. */
  const page = async () => {
    const password = "made-up-password-of-a-test"; writeFileSync(join(state, "token"), password);
    const settings = Object.assign({}, env, { DASHBOARD_SPLIT: "1" });
    front = spawn(process.execPath, [resolve(import.meta.dirname, "../server.ts")], { env: settings, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [front.stdout!, front.stderr!]) s.setEncoding("utf8").on("data", (d) => { log += d; });
    const url = `http://127.0.0.1:${port}`, json = { "content-type": "application/json" };
    const res = await until("the page service", () => fetch(`${url}/api/login`, { method: "POST", headers: json, body: JSON.stringify({ password }) }).catch(() => null)), cookie = res.headers.get("set-cookie")!.split(";")[0];
    return { url, cookie, ask: async (method: string, path: string, body?: object): Promise<{ status: number; body: any }> => { const r = await fetch(`${url}${path}`, { method, headers: { ...json, cookie }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; } };
  };
  const post = (id: string, action: string, body: object = {}) => ask("POST", `/api/sessions/${id}/${action}`, body);
  const list = async (): Promise<any[]> => (await ask("GET", "/live")).body.sessions;
  /** Every id that a profile has a conversation of. */
  const ids = (p: string) => { const at = join(dir(p), "projects"); return existsSync(at) ? readdirSync(at).flatMap((d) => (statSync(join(at, d)).isDirectory() ? readdirSync(join(at, d)) : [])).filter((f) => f.endsWith(".jsonl")).map((f) => f.slice(0, -6)) : []; };
  /** The first event of the stream, which is the whole state, and all later ones as they come. */
  const watch = (p: string, id: string) => new Promise<{ first: any; events: any[]; close(): void }>((done, fail) => {
    const events: any[] = [], up = request({ socketPath: socket, agent: false, path: `/api/sessions/${id}/stream?profile=${p}`, headers: { "x-link": "1" } }, (res) => {
      let t = ""; res.setEncoding("utf8").on("data", (d) => { t += d; const parts = t.split("\n\n"); t = parts.pop()!; for (const e of parts) if (e.startsWith("data: ")) { events.push(JSON.parse(e.slice(6))); if (events.length === 1) done({ first: events[0], events, close: () => up.destroy() }); } });
    });
    up.on("error", (e) => { if (!events.length) fail(e); }); up.end();
  });
  return {
    root, work, dir, state, page, ask, post, list, ids, watch, start, stop, profiles, log: () => log,
    project: (p: string) => join(dir(p), "projects", work.replace(/[^a-zA-Z0-9]/g, "-")),
    idle: (id: string) => until(`${id} to be idle`, async () => (await list()).some((s) => s.id === id && s.status === "idle")),
    /** A session in `p` that has one answer. */
    session: async (p: string, text: string, cwd = work): Promise<string> => {
      const { status, body } = await ask("POST", "/api/sessions", { profile: p, cwd, text, mode: "default", model: "claude-haiku-5-5" });
      if (status !== 201) throw new Error(body.error);
      await until("its answer", async () => (await list()).some((s) => s.id === body.id && s.status === "idle" && s.answeredAt));
      return body.id;
    },
    notes: (): any[] => { const f = join(state, `moves-${port}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).list : []; },
    end: async () => { front?.kill("SIGKILL"); if (host.exitCode === null && host.signalCode === null) await stop(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); },
  };
}
