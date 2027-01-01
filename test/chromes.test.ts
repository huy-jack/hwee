import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join, tmpdir } from "../src/path.ts";
import { after, before, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { WebSocket } from "ws";
import { lineOf, newerOf, nextWait, parseLine, SPEAKS as THEIRS, ENDS as THEIR_ENDS } from "../extension/src/shared.ts";
import { fakeTailscale, serving, status } from "../scripts/fake-tailscale.ts";
import { ENDS, NEWEST, SPEAKS } from "../src/chromes.ts";
import { hashPassword } from "../src/login.ts";

test("the extension and Hwee mean the same", () => {
  assert.equal(THEIRS, SPEAKS); assert.deepEqual(THEIR_ENDS, ENDS);
  const token = "0123456789abcdef".repeat(4);
  assert.deepEqual(parseLine(` https://box.example.ts.net/#/chrome/${token}\n`), { site: "https://box.example.ts.net", line: token });
  for (const bad of ["", token, `https://box.example.ts.net/#/phone/${token}`, `https://box.example.ts.net/#/chrome/${token}0`, `javascript://x/#/chrome/${token}`, `https://a b/#/chrome/${token}`]) assert.equal(parseLine(bad), null, bad);
  assert.equal(lineOf("https://box.example.ts.net"), "wss://box.example.ts.net/api/chrome/ws"); assert.equal(lineOf("http://127.0.0.1:5197"), "ws://127.0.0.1:5197/api/chrome/ws");
  let wait = 500; for (let i = 0; i < 10; i++) wait = nextWait(wait); assert.equal(wait, 30_000);
});

const PASSWORD = "test-only-1", HOST = "box.example.ts.net", EXT = `chrome-extension://${"a".repeat(32)}`, dir = mkdtempSync(join(tmpdir(), "hwee-chromes-")), tailscale = fakeTailscale(), NEAR = { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.0" };
let port = 0, cookie = "", server: ChildProcess;
const start = () => new Promise<void>((done, fail) => {
  server = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], { env: { ...process.env, HOME: dir, USERPROFILE: dir, DASHBOARD_STATE_DIR: dir, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_TAILSCALE: tailscale.command, DASHBOARD_QUIET_MS: "300" }, stdio: ["ignore", "pipe", "inherit"] });
  server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`)));
});
const stop = () => new Promise<void>((done) => { server.removeAllListeners("exit"); server.once("exit", () => done()); server.kill("SIGTERM"); });
const api = async (path: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", cookie }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() as any, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" }; };
const list = async () => (await api("/api/chromes")).data as { left: number; chromes: { id: string; name: string; on: boolean }[] };
const newLine = async () => { const r = await api("/api/chromes/new", {}); assert.equal(r.status, 200, r.data.error); return parseLine(r.data.line)!; };
async function until(is: () => unknown, what: string, ms = 5_000): Promise<void> { for (const end = Date.now() + ms; !(await is()); ) { if (Date.now() > end) assert.fail(`Not in time: ${what}`); await new Promise((r) => setTimeout(r, 20)); } }
/** What the extension does. `code` is why the line ended, `status` that it was never open. */
class Line {
  got: any[] = []; pings = 0; code = 0; status = 0; readonly ws: WebSocket;
  constructor(first: object | string | null, { headers = NEAR as Record<string, string>, origin = EXT, signs = true } = {}) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/api/chrome/ws`, { headers, origin }); const alive = setInterval(() => { if (signs && this.got.length && this.ws.readyState === 1) this.ws.send('{"alive":1}'); }, 50).unref();
    this.ws.on("open", () => { if (first !== null) this.ws.send(typeof first === "string" ? first : JSON.stringify({ speaks: SPEAKS, ...first })); });
    this.ws.on("message", (d) => this.got.push(JSON.parse(String(d)))); this.ws.on("close", (code) => { this.code = code; clearInterval(alive); }); this.ws.on("ping", () => { this.pings++; }); this.ws.on("error", () => {});
    this.ws.on("unexpected-response", (_, res) => { this.status = res.statusCode!; res.resume(); });
  }
  welcome = async () => { await until(() => this.got.length || this.code || this.status, "an answer"); assert.equal(this.code || this.status, 0, "it is let in"); return this.got[0] as { welcome: string; id: string; secret: string }; };
  ends = async () => { await until(() => this.code || this.status, "the end"); return this.code || this.status; };
}
const connected = async (name = "Mac, private") => { const { line } = await newLine(), l = new Line({ line, name }); return { line, l, me: await l.welcome() }; };

before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  writeFileSync(join(dir, "password"), hashPassword(PASSWORD)); writeFileSync(join(dir, "settings.json"), JSON.stringify({ updates: "off" }));
  tailscale.put(status(), serving(port)); await start(); cookie = (await api("/api/login", { password: PASSWORD })).cookie;
});
after(stop);

test("a line connects one Chrome, once, and only the hash of its secret is saved", async () => {
  const { line, l, me } = await connected();
  assert.equal(me.welcome, "Mac, private"); assert.match(me.secret, /^[\w-]{43}$/);
  assert.ok(!readFileSync(join(dir, "chromes.json"), "utf8").includes(me.secret));
  assert.deepEqual((await list()).chromes.map((c) => [c.name, c.on]), [["Mac, private", true]]); assert.equal((await list()).left, 0);
  assert.equal(await new Line({ line, name: "again" }).ends(), ENDS.code);
  l.ws.close(); await until(async () => !(await list()).chromes[0].on, "it is gone");
  const back = new Line({ id: me.id, secret: me.secret }); assert.deepEqual(await back.welcome(), { welcome: "Mac, private", newest: NEWEST }, "the secret goes over the line only once"); back.ws.close();
});

test("who does not belong here learns nothing, and is not let in", async () => {
  const { me } = await connected("Strict"), good = { id: me.id, secret: me.secret };
  for (const [what, first] of Object.entries({ "wrong secret": { ...good, secret: `${me.secret.slice(0, -1)}_` }, "no secret": { id: me.id }, "unknown id": { ...good, id: "0" }, "a number": { ...good, secret: 1 }, empty: {} })) assert.equal(await new Line(first).ends(), ENDS.unknown, what);
  assert.equal(await new Line("nonsense").ends(), ENDS.unknown); assert.equal(await new Line("null").ends(), ENDS.old); assert.equal(await new Line({ ...good, speaks: 0 }).ends(), ENDS.old);
  assert.equal(await new Line(good, { origin: `chrome-extension://${"b".repeat(32)}` }).ends(), ENDS.unknown, "another extension with the secret");
  for (const origin of ["https://evil.example.com", `https://${HOST}`, "null", `chrome-extension://${"a".repeat(31)}`]) assert.equal(await new Line(good, { origin }).ends(), 403, origin);
  assert.equal(await new Line(good, { headers: { ...NEAR, "x-forwarded-for": "203.0.113.7", "tailscale-funnel-request": "?1" } }).ends(), 403, "the public address");
  assert.equal(await new Line(good, { headers: { ...NEAR, host: "evil.example.com" } }).ends(), 403, "another name");
  const { line } = await newLine(); assert.equal(await new Line({ line: line.replace(/^./, (c) => (c === "0" ? "1" : "0")), name: "x" }).ends(), ENDS.code);
  await api("/api/chromes/cancel", {}); assert.equal(await new Line({ line, name: "x" }).ends(), ENDS.code, "cancelled");
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/chromes`)).status, 401);
});

test("a stranger cannot hold many lines, and yours still gets in after them", async () => {
  const { me } = await connected("Busy"), many = Array.from({ length: 10 }, () => new Line(null));
  await until(() => many.every((l) => l.ws.readyState === 1), "ten that say nothing");
  assert.equal(await new Line({ id: me.id, secret: me.secret }).ends(), 503);
  many.forEach((l) => l.ws.terminate());
  await until(async () => { const l = new Line({ id: me.id, secret: me.secret }); await until(() => l.got.length || l.status, "an answer"); return l.got.length; }, "it gets in");
});

test("an old extension is named, and hears of the new one", async () => {
  assert.equal(JSON.parse(readFileSync(join(import.meta.dirname, "../extension/public/manifest.json"), "utf8")).version, NEWEST, "Hwee and the extension name the same version");
  for (const [newest, mine, is] of [["1.1.0", "1.0.0", "1.1.0"], ["1.1.0", "1.1.0", ""], ["1.1.0", "1.2.0", ""], ["1.10.0", "1.9.9", "1.10.0"], ["2.0.0", "1.9.0", "2.0.0"], ["<b>", "1.0.0", ""], [undefined, "1.0.0", ""]] as const) assert.equal(newerOf(newest, mine), is, `${newest} ${mine}`);
  const { l, me } = await connected("Old one"), old = async () => ((await list()).chromes.find((c) => c.id === me.id) as any).old; assert.equal(l.got[0].newest, NEWEST); assert.equal(await old(), true, "before 1.1.0 it did not say its version");
  for (const [version, is] of [[NEWEST, false], ["99.0.0", false], ["0.9.0", true], ["x".repeat(50), true]] as const) { const next = new Line({ id: me.id, secret: me.secret, version }); await next.welcome(); assert.equal(await old(), is, version); }
  const { extension } = await list() as any; assert.equal(extension.version, NEWEST); assert.match(extension.url, /^https:\/\/github\.com\/huy-jack\/hwee\/releases\/latest\/download\/hwee-extension\.zip$/);
  assert.equal((await api("/api/chromes/remove", { id: me.id })).status, 200);
});

test("a Chrome that sleeps is seen, a second line takes the place of the first, and a removed one is out at once", async () => {
  const { me } = await connected("Sleeper"), good = { id: me.id, secret: me.secret }, on = async () => (await list()).chromes.find((c) => c.id === me.id)?.on;
  const silent = new Line(good, { signs: false }); await silent.welcome(); assert.equal(await silent.ends(), 1006, "cut off when no sign comes"); await until(async () => !(await on()), "Hwee sees the end too"); // each side sees it for itself
  const first = new Line(good); await first.welcome(); const second = new Line(good); await second.welcome(); assert.equal(await first.ends(), ENDS.twice); assert.equal(await on(), true, "the end of the first one does not count for the second");
  await new Promise((r) => setTimeout(r, 500)); assert.equal(second.code, 0, "with its signs it stays"); assert.ok(second.got.filter((m) => m.alive).length > 3, "each sign has an answer"); assert.equal(second.pings, 0, "Hwee never asks by itself: that wakes a computer that sleeps");
  assert.equal((await api("/api/chromes/remove", { id: me.id })).status, 200); assert.equal(await second.ends(), ENDS.unknown); assert.equal(await new Line(good).ends(), ENDS.unknown); assert.equal((await api("/api/chromes/remove", { id: me.id })).status, 404);
});

test("after a restart of Hwee the same Chrome comes back, and an old line does not work", async () => {
  const { l, me } = await connected("Stays"), { line } = await newLine();
  await stop(); await l.ends(); await start();
  assert.equal((await new Line({ id: me.id, secret: me.secret }).welcome()).welcome, "Stays"); assert.equal(await new Line({ line, name: "x" }).ends(), ENDS.code);
});

test("while a Funnel hides who comes, nobody can connect", async () => {
  tailscale.put(status(), { TCP: { 443: { TCPForward: `127.0.0.1:${port}` } }, AllowFunnel: { "box.example.ts.net:443": true } }); await stop(); await start();
  assert.equal(await new Line({ line: "0".repeat(64), name: "x" }).ends(), 403); assert.equal((await api("/api/chromes/new", {})).status, 403);
});
