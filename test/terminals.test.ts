import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { socketAt } from "../src/socket.ts";
import { after, before, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { WebSocket } from "ws";
import { fakeTailscale } from "../scripts/fake-tailscale.ts";
import { hashPassword } from "../src/login.ts";
import { parseSize, plain, shellVars, type FromPage, type TerminalInfo, type ToPage } from "../src/terminals.ts";

test("only what belongs to you goes to a shell, and a size is always usable", () => {
  const vars = shellVars("private", { HOME: "/home/a", PATH: "/bin", DASHBOARD_PORT: "1", INVOCATION_ID: "x", npm_config_a: "1", TERM: "dumb", TMUX: "a", NODE_OPTIONS: "-x", EDITOR: "vi" });
  assert.equal(vars.EDITOR, "vi"); assert.equal(vars.PATH, "/bin"); assert.equal(vars.TERM, "xterm-256color");
  for (const name of ["DASHBOARD_PORT", "INVOCATION_ID", "npm_config_a", "TMUX", "NODE_OPTIONS"]) assert.ok(!(name in vars), name);
  assert.deepEqual(parseSize({}), { cols: 80, rows: 24 }); assert.deepEqual(parseSize({ cols: 9_999, rows: 0 }), { cols: 500, rows: 1 }); assert.deepEqual(parseSize({ cols: 1.5, rows: "3" }), { cols: 80, rows: 24 });
  assert.equal(plain("a\r\nb\x1b[201~\x03\tc\n\n"), "a\nb[201~\tc", "nothing in it can end the paste or press a key");
});

/* ---------- the whole way: a browser, the page service, the terminal service and a real shell ---------- */
const PASSWORD = "test-only-1", dir = mkdtempSync(join(tmpdir(), "hwee-terminals-")), home = mkdtempSync(join(tmpdir(), "hwee-home-")), tailscale = fakeTailscale(), HOST = "box.example.ts.net";
let port = 0, cookie = "", page: ChildProcess, shells: ChildProcess;
const run = (file: string, says: string) => new Promise<ChildProcess>((done, fail) => {
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", file)], { env: { ...process.env, HOME: home, USERPROFILE: home, DASHBOARD_STATE_DIR: dir, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_NO_GROUPS: "1", DASHBOARD_STUCK_MS: "2000", DASHBOARD_TAILSCALE: tailscale.command }, stdio: ["ignore", "pipe", "inherit"] });
  child.stdout!.on("data", (d) => { if (String(d).includes(says)) done(child); }); child.once("exit", (code) => fail(new Error(`${file} ended: ${code}`)));
});
const startPage = async () => { page = await run("server.ts", "Hwee on"); }, startShells = async () => { shells = await run("terminals.ts", "Terminal service"); };
const ended = (child: ChildProcess, signal: NodeJS.Signals) => new Promise<void>((done) => { child.once("exit", () => done()); child.kill(signal); });
const post = async (path: string, body: object, more: Record<string, string> = {}) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, ...more }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() as any, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" }; };
const login = async () => (await post("/api/login", { password: PASSWORD })).cookie;
const open = async (more: object = {}) => { const r = await post("/api/terminals/open", { session: "s1", profile: "main", cwd: home, cols: 80, rows: 24, ...more }); assert.equal(r.status, 200, r.data.error); return r.data as TerminalInfo; };
const list = async () => ((await (await fetch(`http://127.0.0.1:${port}/api/terminals`, { headers: { cookie } })).json()) as { terminals: TerminalInfo[] }).terminals;
const shut = async () => { for (const t of await list()) await post("/api/terminals/close", { id: t.id }); await until(async () => !(await list()).length, "all closed"); };
async function until(is: () => unknown, what: string, ms = 8_000): Promise<void> { for (const end = Date.now() + ms; !(await is()); ) { if (Date.now() > end) assert.fail(`Not in time: ${what}`); await new Promise((r) => setTimeout(r, 25)); } }

/** The same things in the shell of each system: bash, and PowerShell on Windows. */
const say = WINDOWS
  ? { ready: "PS ", sum: 'echo "$(40+2)-$env:TERM"', size: '"$($Host.UI.RawUI.WindowSize.Height) $($Host.UI.RawUI.WindowSize.Width)"', from: 'echo "from-$(1+1)"', make: "New-Item", keep: "$KEEP='yes'; echo set", kept: 'echo "it-is-$KEEP"', still: 'echo "still-$(5)"',
      much: `& '${process.execPath}' -e "for (let i = 0; i < 1e5; i++) console.log('0123456789012345678901234567890123456789012345678901234567' + i)"; echo the-end` }
  : { ready: "ready> ", sum: "echo $((40+2))-$TERM", size: "stty size", from: "echo from-$((1+1))", make: "touch", keep: "KEEP=yes; echo set", kept: "echo it-is-$KEEP", still: "echo still-$((5))", much: "yes 0123456789012345678901234567890123456789 | head -c 6000000; echo the-end" };
/** PowerShell colours each word that you type. */
const bare = (text: string) => (WINDOWS ? text.replace(/\x1b\[[?\d;]*[A-Za-z]/g, "") : text);
/** What the frame in the page does, without a picture. */
class Screen {
  text = ""; told: ToPage[] = []; closed = 0; got = 0; readonly ws: WebSocket;
  constructor(id: string, { draws = true, query = "?cols=80&rows=24", headers = {} as Record<string, string> } = {}) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/api/terminals/${id}/ws${query}`, { headers: { origin: `http://127.0.0.1:${port}`, cookie, ...headers } });
    this.ws.on("message", (d) => {
      const all = String(d), rest = all.slice(1);
      if (all[0] === "0") { this.text = (this.text + rest).slice(-200_000); this.got += rest.length; if (draws) this.tell({ type: "drawn", n: rest.length }); return; }
      const m = JSON.parse(rest) as ToPage; this.told.push(m); if (m.type === "screen") this.text = m.data;
    });
    this.ws.on("close", (code) => { this.closed = code; }); this.ws.on("error", () => {});
  }
  tell(m: FromPage) { this.ws.send(`1${JSON.stringify(m)}`); }
  type(text: string) { this.ws.send(`0${text}`); }
  has = (what: string | RegExp) => until(() => (typeof what === "string" ? bare(this.text).includes(what) : what.test(bare(this.text))), `${what} in ${JSON.stringify(this.text.slice(-300))}`);
  said = async <K extends ToPage["type"]>(type: K) => { await until(() => this.told.some((m) => m.type === type), type); return this.told.findLast((m) => m.type === type) as Extract<ToPage, { type: K }>; };
}
const see = async (id: string, o?: ConstructorParameters<typeof Screen>[1]) => { const s = new Screen(id, o); await s.said("screen"); return s; };

before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  writeFileSync(join(dir, "password"), hashPassword(PASSWORD)); writeFileSync(join(dir, "settings.json"), JSON.stringify({ updates: "off" }));
  for (const rc of [".bashrc", ".bash_profile", ".zshrc"]) writeFileSync(join(home, rc), "PS1='ready> '\n");
  await Promise.all([startShells(), startPage()]); cookie = await login();
});
after(() => { for (const p of [page, shells]) { p.removeAllListeners("exit"); p.kill("SIGTERM"); } });

test("a shell that you type in, and the same screen on a second device", async () => {
  const t = await open(), a = await see(t.id);
  await a.has(say.ready); a.type(`${say.sum}\r`); await a.has("42-xterm-256color");
  a.tell({ type: "size", cols: 100, rows: 30 }); await a.said("size"); a.type(`${say.size}\r`); await a.has("30 100");
  const b = await see(t.id, { query: "" }), first = await b.said("screen");
  assert.deepEqual([first.cols, first.rows], [100, 30], "one that says no size changes none"); assert.match(first.data, /42-xterm-256color/);
  b.type(`${say.from}\r`); await a.has("from-2"); await b.has("from-2");
  // Windows does not say what runs in a shell, so there the page asks before it closes one.
  if (WINDOWS) { const [t] = await list(); assert.match(t.name, /^(powershell|pwsh)$/); assert.deepEqual([t.busy, t.unsure], [false, true]); }
  else { a.type("sleep 30\r"); await until(async () => (await list())[0]?.busy, "it works"); await until(async () => (await a.said("name")).name === "sleep", "its name: the list and the screen have a connection each, so this can come later"); a.type("\x03");
  await until(async () => !(await list())[0].busy, "it waits again"); }
  a.type("exit 3\r"); assert.equal((await a.said("exit")).code, 3); assert.equal((await b.said("exit")).code, 3); await until(() => a.closed === 1000 && b.closed === 1000, "closed"); assert.deepEqual(await list(), []);
});

test("a command is typed, and you press Enter", async () => {
  const mark = join(home, "ran"), t = await open({ text: `${say.make} ran\n` }), a = await see(t.id);
  await a.has(`${say.make} ran`); await new Promise((r) => setTimeout(r, 300)); assert.throws(() => readFileSync(mark), "it did not run");
  a.type("\r"); await until(() => { try { readFileSync(mark); return true; } catch { return false; } }, "it runs");
  // A shell that knows no paste would run each line at once, so nothing is typed.
  if (WINDOWS) { const more = await see((await open({ text: "echo one-$(1)\necho two-$(2)" })).id); await more.said("untyped"); assert.ok(!more.text.includes("one-")); return shut(); }
  const more = await see((await open({ text: "echo one-$((1))\necho two-$((2))" })).id); await more.has("two-$((2))"); await new Promise((r) => setTimeout(r, 300)); assert.ok(!more.text.includes("one-1"));
  more.type("\r"); await more.has("one-1"); await more.has("two-2"); await shut();
});

test("a restart of the page ends no shell, and the screen comes back", async () => {
  const t = await open(), a = await see(t.id); a.type(`${say.keep}\r`); await a.has(/set[^]*set/);
  await ended(page, "SIGTERM"); await until(() => a.closed, "cut off"); await startPage();
  const b = await see(t.id); await b.has(say.keep); b.type(`${say.kept}\r`); await b.has("it-is-yes"); await shut();
});

test("a page that draws nothing holds the shell only for a short time", async () => {
  const t = await open(), slow = await see(t.id, { draws: false }), fast = await see(t.id);
  slow.type(`${say.much}\r`);
  await until(() => slow.got > 400_000, "much came"); await new Promise((r) => setTimeout(r, 1_000));
  assert.ok(slow.got < 1_500_000, `the shell waits, and not after ${slow.got}`); assert.ok(!fast.text.includes("\nthe-end"));
  await until(() => slow.closed === 4000, "cut off", 20_000); await until(() => /the-end\r\n/.test(fast.text), "the other one goes on", 20_000); await shut();
});

test("a program that asks the terminal gets one answer, with your colours", { skip: WINDOWS && "Windows itself answers" }, async () => {
  const t = await open(), a = await see(t.id); await see(t.id); a.tell({ type: "colours", text: "rgb:11/22/33", back: "rgb:fa/fb/fc" });
  await a.has("ready> "); a.type("stty -echo; printf '\\033]11;?\\033\\\\\\033[c'; sleep 0.5; read -rs -t 1 -n 60 -d @ all; stty echo; printf %q \"$all\"; echo; echo done-$((1))\r"); await a.has("done-1");
  assert.equal(a.text.split("fa/fb/fc").length, 2, a.text.slice(-300)); assert.equal(a.text.split("[?").filter((x) => /^[\d;]+c/.test(x)).length, 1, "who are you"); await shut();
});

test("eight at most, a folder that is there, and a closed one is gone", async () => {
  const all: TerminalInfo[] = []; for (let i = 0; i < 8; i++) all.push(await open({ session: `s${i}` }));
  const r = await post("/api/terminals/open", { session: "s", profile: "main", cwd: home }); assert.equal(r.status, 409); assert.match(r.data.error, /8 terminals/);
  await shut(); assert.equal((await post("/api/terminals/open", { session: "s", profile: "main", cwd: "/not/there" })).status, 400);
  const gone = new Screen(all[0].id); await until(() => gone.closed, "refused");
});

/** The status of the answer when no line is made, else 101. */
const knock = (id: string, headers: Record<string, string | undefined>, path = `/api/terminals/${id}/ws`) => new Promise<number>((done) => {
  const clean = Object.fromEntries(Object.entries({ origin: `http://127.0.0.1:${port}`, cookie, ...headers }).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: clean }); ws.on("error", () => {}); ws.on("open", () => { done(101); ws.terminate(); }); ws.on("unexpected-response", (_, res) => { done(res.statusCode!); res.resume(); });
});
/** Not fetch: that one does not let a test choose the Host header. */
const sendFar = (path: string, body: object | null, headers: Record<string, string | undefined>) => new Promise<{ status: number; text: string; cookie: string }>((done, fail) => {
  const q = request({ host: "127.0.0.1", port, method: body ? "POST" : "GET", path, headers: { "content-type": "application/json", ...(headers as Record<string, string>) } }, async (res) => { let text = ""; for await (const c of res) text += c; done({ status: res.statusCode!, text, cookie: res.headers["set-cookie"]?.[0].split(";")[0] ?? "" }); });
  q.on("error", fail); q.end(body ? JSON.stringify(body) : undefined);
});
test("only this page, with a login, and never at the public address", async () => {
  const { id } = await open(), far = { host: HOST, origin: `https://${HOST}`, "x-forwarded-proto": "https" };
  assert.equal(await knock(id, {}), 101); assert.equal(await knock(id, { origin: undefined }), 403, "no origin"); assert.equal(await knock(id, { origin: "https://evil.example" }), 403, "another site"); assert.equal(await knock(id, { origin: "null" }), 403);
  assert.equal(await knock(id, { cookie: undefined }), 401, "no login"); assert.equal(await knock(id, { cookie: "hwee=wrong" }), 401); assert.equal(await knock(id, { host: "evil.example", origin: "http://evil.example" }), 403, "a name that is not ours");
  assert.equal(await knock(id, {}, "/api/sessions"), 404, "nothing else has a line"); assert.equal(await knock("0".repeat(36), {}), 404);
  const near = { ...far, "x-forwarded-for": "100.64.0.0" }, there = { ...far, "x-forwarded-for": "203.0.113.7", "tailscale-funnel-request": "?1" }, phone = (await sendFar("/api/login", { password: PASSWORD }, near)).cookie;
  assert.equal(await knock(id, { ...near, cookie: phone }), 101, "through Tailscale");
  assert.equal(await knock(id, { ...there, cookie: phone }), 403, "the same login, from the open internet"); assert.equal(await knock(id, { ...there, "tailscale-funnel-request": undefined, cookie: phone }), 403, "also without the mark");
  for (const path of ["open", "close"]) { const r = await sendFar(`/api/terminals/${path}`, { session: "s", profile: "main", cwd: home, id }, { ...there, cookie: phone }); assert.equal(r.status, 403, path); assert.match(r.text, /Turn on Tailscale/); }
  assert.equal((await sendFar("/api/terminals", null, { ...there, cookie: phone })).status, 403); assert.equal((await list()).length, 1);
  await shut();
});

test("a logout cuts the line, and the shell goes on", async () => {
  const t = await open(), a = await see(t.id), old = cookie;
  await post("/api/logout", {}); await until(() => a.closed, "cut off"); assert.equal(await knock(t.id, { cookie: old }), 401);
  cookie = await login(); assert.equal((await list())[0].id, t.id); await shut();
});

test("an old version of the service goes on until the last shell ends", async () => {
  const { terminalPart } = await import("../src/part.ts"); assert.match(terminalPart(), /^[0-9a-f]{12}$/);
  const t = await open();
  shells.removeAllListeners("exit"); const exits = new Promise<number | null>((r) => shells.once("exit", r));
  const renew = () => new Promise<any>((done, fail) => { const q = request({ socketPath: socketAt(dir, port, undefined, "term"), method: "POST", path: "/renew", headers: { "x-link": "1", "content-type": "application/json" } }, async (res) => { let s = ""; for await (const c of res) s += c; done(JSON.parse(s)); }); q.on("error", fail); q.end("{}"); });
  assert.deepEqual(await renew(), { waits: 1 }); const a = await see(t.id); a.type(`${say.still}\r`); await a.has("still-5");
  a.type("exit\r"); assert.equal(await exits, 0); await startShells(); assert.deepEqual(await list(), []);
});
