import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createServer, request, type RequestListener, type Server } from "node:http";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { forward, openSessions } from "../src/link.ts";
import { pins, setPin } from "../src/marks.ts";
import { loads, sessionPart, terminalPart } from "../src/part.ts";
import { LINK, SOCKET } from "../src/socket.ts";

const ROOT = join(import.meta.dirname, "..");
const names = (entry: string) => [...loads(join(ROOT, entry)).keys()].map((f) => f.slice(ROOT.length + 1));

test("the page service never loads the sessions, and the session service never loads your marks or settings", () => {
  assert.ok(!names("server.ts").some((f) => f === "src/live.ts" || f === "host.ts" || f === "src/reopen.ts" || f === "terminals.ts" || f === "src/terminals.ts"));
  assert.ok(!names("host.ts").some((f) => /marks|settings|push|prompts|login|link|terminals|src\/(files|filetext|named|secrets)/.test(f)));
  assert.ok(!names("terminals.ts").some((f) => /marks|settings|push|prompts|login|link|host|live|server/.test(f)));
});

test("the name of the session part changes only with a file it loads", () => {
  const copy = mkdtempSync(join(tmpdir(), "dashboard-part-"));
  for (const f of ["host.ts", "server.ts", "terminals.ts", "src", "units", "package-lock.json"]) if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(copy, f), { recursive: true });
  const now = sessionPart(copy);
  assert.equal(now, sessionPart(ROOT));
  mkdirSync(join(copy, "units"), { recursive: true }); // the public source has none
  for (const f of ["server.ts", "src/work.ts", "src/link.ts", "units/claude-dashboard.service"]) appendFileSync(join(copy, f), "\n");
  assert.equal(sessionPart(copy), now);
  for (const f of ["src/transcript.ts", "units/claude-dashboard-sessions.service"]) { const before = sessionPart(copy); appendFileSync(join(copy, f), "\n"); assert.notEqual(sessionPart(copy), before, f); }
  assert.notEqual(sessionPart(copy, "v0"), sessionPart(copy));
  const sessions = sessionPart(copy), shells = terminalPart(copy); assert.notEqual(shells, sessions);
  appendFileSync(join(copy, "host.ts"), "\n"); assert.equal(terminalPart(copy), shells, "the terminals go on when only the sessions change");
  const after = sessionPart(copy); for (const f of ["terminals.ts", "src/terminals.ts"]) { const before = terminalPart(copy); appendFileSync(join(copy, f), "\n"); assert.notEqual(terminalPart(copy), before, f); }
  assert.equal(sessionPart(copy), after, "and the sessions when only the terminals change"); assert.notEqual(terminalPart(copy, "v0"), terminalPart(copy));
  rmSync(copy, { recursive: true });
});

const start = (where: string | number, on: RequestListener) => new Promise<Server>((done) => { const s = createServer(on); s.listen(where, () => done(s)); });
/** A page service that only hands over. */
const front = async () => { const s = await start(0, (req, res) => void forward(req, res).catch((e) => res.writeHead(e.status).end(e.message))); return { s, url: `http://127.0.0.1:${(s.address() as { port: number }).port}` }; };

test("a request and its answer go through unchanged, and your login stays here", async () => {
  let seen: Record<string, unknown> = {};
  const host = await start(SOCKET, async (req, res) => { let body = ""; for await (const c of req) body += c; seen = { method: req.method, url: req.url, link: req.headers["x-link"], cookie: req.headers.cookie, body }; res.writeHead(409, { "content-type": "application/json", "x-inside": "1" }).end('{"error":"ớ"}'); });
  const { s, url } = await front();
  const r = await fetch(`${url}/api/sessions/x/message?a=1`, { method: "POST", headers: { "content-type": "application/json", cookie: "dash=secret" }, body: '{"text":"chào"}' });
  assert.deepEqual([r.status, await r.text(), r.headers.get("x-inside")], [409, '{"error":"ớ"}', null]);
  assert.deepEqual(seen, { method: "POST", url: "/api/sessions/x/message?a=1", link: LINK, cookie: undefined, body: '{"text":"chào"}' });
  s.close(); await new Promise((r) => host.close(r));
});

test("when you leave a page, the session service hears it; when that service ends, the page hears it", async () => {
  let left = () => {}; const gone = new Promise<void>((r) => { left = r; });
  const host = await start(SOCKET, (req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.write("data: 1\n\n"); req.on("close", left); });
  const { s, url } = await front();
  await new Promise<void>((done) => { const r = request(url, (a) => a.once("data", () => { r.destroy(); done(); })); r.on("error", () => {}); r.end(); });
  await gone;
  const cut = new Promise<void>((done) => { const r = request(url, (a) => { a.once("data", () => host.closeAllConnections()); a.on("close", done); a.on("error", () => {}); }); r.end(); });
  await cut;
  s.close(); await new Promise((r) => host.close(r));
  const { s: again, url: next } = await front();
  const r = await fetch(next);
  assert.equal(r.status, 503); assert.match(await r.text(), /is not running/);
  await assert.rejects(openSessions(), /is not running/);
  again.close();
});

test("a broken answer of the session service is an error, not the end of the page service", async () => {
  const host = await start(SOCKET, (_, res) => res.end("<html>"));
  await assert.rejects(openSessions(), /is not running/);
  await new Promise((r) => host.close(r));
});

test("after /clear a pin moves once, and the session service forgets the move only when told", async () => {
  setPin("acme", "old", true);
  let moves = [{ n: 3, from: "old", to: "new" }]; const told: number[] = [];
  const host = await start(SOCKET, async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    if (req.url === "/moved") { told.push(JSON.parse(body).n); moves = []; }
    res.end(JSON.stringify({ sessions: [], limits: [], moves, part: "", started: 0 }));
  });
  await openSessions();
  assert.deepEqual([pins("acme"), told], [["new"], [3]]);
  setPin("acme", "old", true); // the earlier conversation, pinned by you
  await openSessions();
  assert.deepEqual([pins("acme"), told], [["new", "old"], [3]]);
  await new Promise((r) => host.close(r));
});
