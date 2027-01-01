import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join, tmpdir } from "../src/path.ts";
import { after, before, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { hashPassword } from "../src/login.ts";

/* What is new, through the real page service. The project folder has no version, so nothing is new here: the rules for an update are in test/news.test.ts. */
const PASSWORD = "test-only-1", dir = mkdtempSync(join(tmpdir(), "hwee-news-"));
let port = 0, cookie = "", server: ChildProcess;
const api = async (path: string, body?: object, login = cookie) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", cookie: login }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() as any, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" }; };

before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  writeFileSync(join(dir, "password"), hashPassword(PASSWORD)); writeFileSync(join(dir, "settings.json"), JSON.stringify({ updates: "off" }));
  // Linear, Jira and Bitbucket are off in both profiles, so this server starts no Claude Code.
  writeFileSync(join(dir, "tickets-off.json"), JSON.stringify({ acme: ["Linear", "Jira", "Bitbucket"], private: ["Linear", "Jira", "Bitbucket"] }));
  writeFileSync(join(dir, "profiles.json"), JSON.stringify({ profiles: [{ id: "acme", name: "Acme", dir: "~/.claude-acme", colour: "pink" }, { id: "private", name: "Private", dir: null, colour: "teal" }] }));
  await new Promise<void>((done, fail) => {
    server = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], { env: { ...process.env, HOME: dir, USERPROFILE: dir, DASHBOARD_STATE_DIR: dir, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1" }, stdio: ["ignore", "pipe", "inherit"] });
    server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`)));
  });
  cookie = (await api("/api/login", { password: PASSWORD })).cookie;
});
after(() => { server.removeAllListeners("exit"); server.kill("SIGTERM"); });

test("the answer of the sessions says what is new: nothing, without a version", async () => {
  const { status, data } = await api("/api/sessions?profile=acme");
  assert.equal(status, 200); assert.ok("news" in data, "the page reads this field"); assert.equal(data.news, null);
});

test("the route takes the items of a button, and only those that exist", async () => {
  for (const bad of [{}, { ids: [] }, { ids: "to-do" }, { ids: ["nothing"] }, { ids: ["to-do", 7] }]) {
    const r = await api("/api/news/seen", bad); assert.equal(r.status, 400, JSON.stringify(bad)); assert.equal(r.data.error, "These are not items of what is new.");
  }
  assert.equal((await api("/api/news/seen", { ids: ["to-do"] })).status, 200);
  assert.equal(existsSync(join(dir, "news.json")), false, "without a version nothing is kept");
});

test("only somebody who is logged in can answer", async () => {
  assert.equal((await api("/api/news/seen", { ids: ["to-do"] }, "")).status, 401);
});
