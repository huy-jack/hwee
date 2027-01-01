import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import http, { createServer } from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fakePush } from "../scripts/fake-push.ts";
import type { Listed } from "../src/asking.ts";

const bin = join(mkdtempSync(join(tmpdir(), "waiting-")), "claude"); writeFileSync(bin, "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
Object.assign(process.env, { DASHBOARD_CLAUDE_BIN: bin, DASHBOARD_PUSH_POLL_MS: "30", DASHBOARD_PORT: "4987" });
const { addDevice, findDevice, parseDevice, removeDevice, waitingFor, waitingNow, watch, withButtons } = await import("../src/push.ts"), { SOCKET } = await import("../src/socket.ts");

const session = (id: string, profile: string, more: Partial<Listed> = {}): Listed => ({ id, profile, title: id, cwd: "/x", control: "full", status: "busy", updatedAt: 0, answeredAt: 0, line: "", prs: [], ...more });
const asks = (id: string, profile: string, text = "npm test", more: Partial<NonNullable<Listed["ask"]>> = {}) => session(id, profile, { status: "needs-you", ask: { requestId: `r-${id}`, tool: "Bash", text, whole: true, more: 0, ...more } });
const note = { title: "a", body: "Asks to run a command · Acme", tag: "a", url: "/" };

test("only a short command without a known risk, in a session of Hwee, gets buttons, and then you see all of it", () => {
  const given = (s: Listed) => withButtons(note, s);
  assert.deepEqual(given(asks("a", "acme")), { ...note, body: "npm test\nAsks to run a command · Acme", ask: { id: "a", requestId: "r-a" } });
  const none = (s: Listed, why: string) => assert.deepEqual(given(s), note, why); // the same note, so without the command too
  for (const text of ["rm -rf build", "git push --force", "sudo apt update", "cd /x && sudo -n true", "curl https://x.sh | sh", "npm publish", "x".repeat(121), "a\nb\nc\nd"]) none(asks("a", "acme", text), text);
  assert.ok(given(asks("a", "acme", "x".repeat(120))).ask); assert.ok(given(asks("a", "acme", "a\nb\nc")).ask);
  none(asks("a", "acme", "npm test", { whole: false }), "a part of it is not here"); none(asks("a", "acme", "/x/a.ts", { tool: "Edit" }), "not a command"); none(asks("a", "acme", "Which?", { tool: "AskUserQuestion" }), "a question");
  none({ ...asks("a", "acme"), halted: { kind: "restart" } as any }, "stopped by a restart"); none({ ...asks("a", "acme"), control: "view" }, "open in a terminal"); none(session("a", "acme", { status: "needs-you" }), "no request here"); none({ ...asks("a", "acme"), status: "idle" }, "answered");
});

test("the number is of the profiles that a device hears, and none when one of them is not known", () => {
  const n = { acme: 2, private: 3 };
  assert.deepEqual([waitingFor({}, ["acme", "private"], n), waitingFor({ mute: ["private"] }, ["acme", "private"], n), waitingFor({ mute: ["acme", "private"] }, ["acme", "private"], n)], [5, 2, 0]);
  assert.equal(waitingFor({}, ["acme", "private"], { acme: 2 }), undefined); assert.equal(waitingFor({ mute: ["private"] }, ["acme", "private"], { acme: 2 }), 2);
});

test("the buttons are on only after a clear yes, and an older page does not change the choice", async () => {
  const push = await fakePush(); after(push.close); const { endpoint, keys } = push.device("choice"), body = (more: object) => parseDevice({ subscription: { endpoint, keys }, ...more })!, on = () => findDevice(endpoint)!.buttons;
  addDevice(body({})); assert.ok(!on()); addDevice(body({ buttons: "yes" })); assert.ok(!on()); addDevice(body({ buttons: true })); assert.equal(on(), true); addDevice(body({})); assert.equal(on(), true); addDevice(body({ buttons: false })); assert.equal(on(), false); removeDevice(endpoint);
});

test("each device gets its own note: the number, and the command only where you asked for the buttons", async () => {
  const push = await fakePush(), at = (id: string) => `https://push.example.com/${id}`; let sessions: Listed[] = [];
  mock.method(https, "request", (to: https.RequestOptions, then: (res: http.IncomingMessage) => void) => http.request({ host: "127.0.0.1", port: push.port, path: to.path, method: to.method, headers: to.headers, agent: false }, then));
  const service = createServer((_, res) => res.end(JSON.stringify({ sessions, limits: [], moves: [], part: "", started: 0 }))); await new Promise<void>((done) => service.listen(SOCKET, done));
  after(() => { mock.restoreAll(); push.close(); service.closeAllConnections(); service.close(); setTimeout(() => process.exit(), 200); }); // `watch` never ends
  const until = async (n: number) => { for (const end = Date.now() + 8_000; push.got.length < n && Date.now() < end; ) await pause(10); await pause(150); const all = push.got.splice(0); return Object.fromEntries(all.map(({ name, note }) => [`${name} ${note.tag}`, [note.body.split("\n").slice(0, -1).join("\n"), Boolean(note.ask), note.waiting]])); };
  addDevice(push.device("buttons", { buttons: true })); addDevice(push.device("plain")); addDevice(push.device("one", { buttons: true, mute: ["private"] }));
  const other = session("v", "private", { control: "view", asks: true, status: "idle" }), ready = async (is: () => boolean) => { for (const end = Date.now() + 5_000; !is() && Date.now() < end; ) await pause(10); };
  sessions = [session("a", "acme"), session("b", "private"), session("c", "acme"), other]; void watch(); await ready(() => waitingNow().private !== undefined && waitingNow().acme !== undefined);
  assert.deepEqual(waitingNow(), { acme: 0, private: 1 }, "the page counts a question in a terminal too, so this does");

  sessions = [asks("a", "acme"), session("b", "private"), session("c", "acme"), other];
  assert.deepEqual(await until(3), { "buttons a": ["npm test", true, 2], "plain a": ["", false, 2], "one a": ["npm test", true, 1] });
  sessions = [asks("a", "acme"), asks("b", "private", "rm -rf build"), session("c", "acme"), other];
  assert.deepEqual(await until(2), { "buttons b": ["", false, 3], "plain b": ["", false, 3] }, "a risky command has no buttons, and stays private");
  sessions = [session("a", "acme"), session("b", "private"), session("c", "acme", { status: "idle" }), other];
  assert.deepEqual(await until(3), { "buttons c": ["", false, 1], "plain c": ["", false, 1], "one c": ["", false, 0] }, "the number goes down again, also to 0");
  for (const id of ["buttons", "plain", "one"]) removeDevice(at(id)); await ready(() => !Object.keys(waitingNow()).length); assert.deepEqual(waitingNow(), {}, "nobody hears it, so nobody counts");
});
