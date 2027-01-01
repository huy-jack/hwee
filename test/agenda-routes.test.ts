import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { delimiter, join, tmpdir } from "../src/path.ts";
import { after, before, test } from "node:test";
import { mkdtempSync, program } from "../scripts/temp.ts";
import type { Agenda } from "../src/agenda.ts";
import { hashPassword } from "../src/login.ts";

/* The to-do list through the real page service: its routes, what it keeps, and the list in the answer that the page reads every 5 seconds. */
const PASSWORD = "test-only-1", S = "00000000-0000-4000-8000-000000000001", dir = mkdtempSync(join(tmpdir(), "hwee-agenda-")), bin = mkdtempSync(join(tmpdir(), "hwee-agenda-gh-")), calls = join(bin, "calls");
const pull = { number: 7, title: "Search page", url: "https://github.com/acme/shop/pull/7", isDraft: false, updatedAt: "2026-12-23T09:00:00Z", reviewDecision: "APPROVED", mergeable: "MERGEABLE", author: { login: "me" }, repository: { nameWithOwner: "acme/shop" }, latestReviews: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] } };
writeFileSync(join(bin, "answer.json"), JSON.stringify({ data: { viewer: { login: "me" }, mine: { nodes: [pull] }, asked: { nodes: [] }, issues: { nodes: [] } } }));
program(join(bin, "gh"), `#!/bin/sh\nprintf x >> "${calls}"\ncat "${join(bin, "answer.json")}"\n`);
const asked = () => { try { return readFileSync(calls, "utf8").length; } catch { return 0; } };
let port = 0, cookie = "", server: ChildProcess;
const api = async (path: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", cookie }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() as any, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" }; };
const list = async (profile = "acme") => (await api(`/api/sessions?profile=${profile}`)).data.agenda as Agenda;
const own = async (profile = "acme") => (await list(profile)).rows.filter((r) => r.kind === "own").map((r) => r.title);
const post = async (what: string, body: object, profile = "acme") => { const r = await api(`/api/agenda/${what}`, { profile, ...body }); assert.equal(r.status, 200, `${what}: ${r.data.error}`); };

before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  writeFileSync(join(dir, "password"), hashPassword(PASSWORD)); writeFileSync(join(dir, "settings.json"), JSON.stringify({ updates: "off" }));
  // Linear, Jira and Bitbucket are off in both profiles, so this server starts no Claude Code.
  writeFileSync(join(dir, "tickets-off.json"), JSON.stringify({ acme: ["Linear", "Jira", "Bitbucket"], private: ["Linear", "Jira", "Bitbucket"] }));
  writeFileSync(join(dir, "profiles.json"), JSON.stringify({ profiles: [{ id: "acme", name: "Acme", dir: "~/.claude-acme", colour: "pink" }, { id: "private", name: "Private", dir: null, colour: "teal" }] }));
  await new Promise<void>((done, fail) => {
    server = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], { env: { ...process.env, HOME: dir, USERPROFILE: dir, PATH: `${bin}${delimiter}${process.env.PATH}`, DASHBOARD_STATE_DIR: dir, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1" }, stdio: ["ignore", "pipe", "inherit"] });
    server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`)));
  });
  cookie = (await api("/api/login", { password: PASSWORD })).cookie;
});
after(() => { server.removeAllListeners("exit"); server.kill("SIGTERM"); });

test("the list is in the answer of the sessions, and the routes change it", async () => {
  const first = await list(); assert.equal(first.on, true, "on at first"); assert.deepEqual(first.rows.filter((r) => r.kind === "own"), []);
  await post("add", { text: "Call the bank" }); await post("add", { text: "Write the notes" }); assert.deepEqual((await own()).sort(), ["Call the bank", "Write the notes"]);
  assert.deepEqual(await own("private"), [], "each profile has its own list");
  const row = (await list()).rows.find((r) => r.title === "Call the bank")!; assert.equal(row.group, "new");
  await post("first", { key: row.key, on: true }); const now = (await list()).rows[0]; assert.deepEqual([now.title, now.first, now.group], ["Call the bank", true, "move"], "a row that is first leads Your move");
  await post("remove", { id: row.key.slice(4) }); assert.deepEqual(await own(), ["Write the notes"]); assert.equal((await list()).undo, true);
  await post("undo", {}); assert.deepEqual((await own()).sort(), ["Call the bank", "Write the notes"]); assert.equal((await list()).undo, false);
  assert.ok(JSON.parse(readFileSync(join(dir, "agenda.json"), "utf8")).of.acme.items.length === 2, "it is kept in the state folder");
  const bank = (await list()).rows.find((r) => r.title === "Call the bank")!;
  await post("level", { key: bank.key, level: 3 }); const high = (await list()).rows.find((r) => r.key === bank.key)!;
  assert.deepEqual([high.level, high.priority, high.from, high.state], [3, "High", "you", "Up next"], "a priority on a row of your own, with no service");
  await post("level", { key: bank.key, level: null }); assert.equal((await list()).rows.find((r) => r.key === bank.key)!.level, 0);
});
test("a wrong request changes nothing", async () => {
  for (const [what, body] of [["add", { profile: "nobody", text: "x" }], ["add", { profile: "acme", text: "" }], ["first", { profile: "acme", key: "../etc", on: true }], ["link", { profile: "acme", key: "own:1", session: "../x" }], ["attach", { profile: "acme", key: "own:1", session: "x" }], ["attach", { profile: "acme", key: "../etc", session: S }], ["add", { profile: "acme", text: "x", session: 7 }], ["level", { profile: "acme", key: "own:1", level: 5 }], ["level", { profile: "acme", key: "own:1", level: "high" }], ["level", { profile: "acme", key: "../etc", level: 1 }], ["owner", { profile: "acme", owner: "../etc", here: true }], ["owner", { profile: "acme", owner: "acme", here: "yes" }]] as const) { const r = await api(`/api/agenda/${what}`, body); assert.ok(r.status >= 400 && r.status < 500, `${what} ${JSON.stringify(body)}: ${r.status}`); }
  cookie = ""; const r = await api("/api/agenda/add", { profile: "acme", text: "No login" }); assert.equal(r.status, 401, "not without a login"); cookie = (await api("/api/login", { password: PASSWORD })).cookie;
  assert.ok(!(await own()).includes("No login"));
});
test("a session by hand: a new row for it, then under another row, then under none", async () => {
  const made = await api("/api/agenda/add", { profile: "acme", text: "From a session", session: S }); assert.equal(made.status, 200); assert.match(made.data.key, /^own:/, "Add names the new row");
  const hand = () => JSON.parse(readFileSync(join(dir, "agenda.json"), "utf8")).of.acme.hand;
  assert.deepEqual(hand(), { [S]: made.data.key });
  await post("attach", { session: S, key: "ticket:ENG-12" }); assert.deepEqual(hand(), { [S]: "ticket:ENG-12" }, "a row that is not here now is kept");
  await post("attach", { session: S, key: "" }); assert.deepEqual(hand(), { [S]: "" });
  await post("remove", { id: made.data.key.slice(4) });
});
test("GitHub rows come from the real route, and off means no request to GitHub", async () => {
  await post("look", {}); const rows = (await list()).rows, pr = rows.find((r) => r.kind === "pr");
  assert.deepEqual([pr?.title, pr?.ref, pr?.step, pr?.group], ["Search page", "#7", "ready", "move"]); assert.equal((await list()).sources[0]?.name, "GitHub");
  await post("show", { on: false }); const before = asked(), off = await list(); assert.deepEqual([off.on, off.rows.length, off.sources.length], [false, 0, 0]);
  await post("look", {}); await list(); assert.equal(asked(), before, "no request while it is off");
  assert.equal((await list("private")).on, true, "the other profile is still on");
  await post("show", { on: true }); assert.deepEqual((await own()).sort(), ["Call the bank", "Write the notes"], "your own rows were kept");
});
