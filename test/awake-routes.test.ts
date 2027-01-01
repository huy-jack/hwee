import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { mkdtempSync, program } from "../scripts/temp.ts";
import { hashPassword } from "../src/login.ts";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { tell } from "../src/windows.ts";

/* Keep awake, through the real page service, with a shell program in the place of the helper. */
const PASSWORD = "test-only-1", dir = mkdtempSync(join(tmpdir(), "hwee-awake-")), helper = join(dir, "helper"), pidFile = join(dir, "pid");
let port = 0, cookie = "", server: ChildProcess;
const api = async (path: string, body?: object, login = cookie) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", cookie: login }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() as any, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" }; };
const lives = () => { try { process.kill(Number(readFileSync(pidFile, "utf8")), 0); return true; } catch { return false; } };
const until = async (ok: () => boolean | Promise<boolean>) => { for (let i = 0; i < 200; i++) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const begin = () => new Promise<void>((done, fail) => {
  server = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], { env: { ...process.env, HOME: dir, USERPROFILE: dir, DASHBOARD_STATE_DIR: dir, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_AWAKE: helper }, stdio: ["ignore", "pipe", "inherit", ...(WINDOWS ? ["ipc" as const] : [])] });
  server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`)));
});
const end = (signal: NodeJS.Signals) => new Promise<void>((done) => { server.removeAllListeners("exit"); server.once("exit", () => done()); if (signal === "SIGTERM") tell(server); else server.kill(signal); });
const state = async () => (await api("/api/sessions?profile=acme")).data.awake.state;

before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  program(helper, `#!/bin/sh\necho "\${PROGRAM_ID:-$$}" > "${pidFile}"\necho held\nexec cat\n`);
  writeFileSync(join(dir, "password"), hashPassword(PASSWORD)); writeFileSync(join(dir, "settings.json"), JSON.stringify({ updates: "off" }));
  writeFileSync(join(dir, "tickets-off.json"), JSON.stringify({ acme: ["Linear", "Jira", "Bitbucket"] })); // so this server starts no Claude Code
  writeFileSync(join(dir, "profiles.json"), JSON.stringify({ profiles: [{ id: "acme", name: "Acme", dir: "~/.claude-acme", colour: "pink" }] }));
  await begin(); cookie = (await api("/api/login", { password: PASSWORD })).cookie;
});
after(() => end("SIGKILL"));

test("it is off until somebody who is logged in turns it on", async () => {
  assert.equal(await state(), "off"); assert.equal(existsSync(pidFile), false);
  assert.equal((await api("/api/settings", { key: "awake", value: true }, "")).status, 401);
  assert.equal((await api("/api/settings", { key: "awake", value: "yes" })).status, 400); assert.equal(await state(), "off");
});

test("on and off: the answer comes when it is true", async () => {
  const r = await api("/api/settings", { key: "awake", value: true }); assert.equal(r.status, 200); assert.equal(r.data.settings.awake, true); assert.equal(await state(), "on"); assert.ok(lives());
  await api("/api/settings", { key: "awake", value: false }); assert.equal(await state(), "off"); assert.ok(await until(() => !lives()));
});

test("the helper ends with Hwee, also after a crash, and your choice comes back", async () => {
  await api("/api/settings", { key: "awake", value: true }); assert.ok(lives());
  await end("SIGTERM"); assert.ok(await until(() => !lives()), "after a stop");
  await begin(); assert.ok(await until(async () => (await state()) === "on"), "on again by itself"); assert.ok(lives());
  await end("SIGKILL"); assert.ok(await until(() => !lives()), "after a crash");
  await begin();
});
