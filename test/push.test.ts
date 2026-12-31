import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { getDefaultAutoSelectFamilyAttemptTimeout, type AddressInfo } from "node:net";
import { after, mock, test } from "node:test";
import { addDevice, findDevice, removeDevice, send, waitAfter, type Device } from "../src/push.ts";

/** A push service on this computer. Each request takes the next answer: a status, "cut" for a lost connection, or a function. */
type Answer = number | "cut" | [number, Record<string, string>] | (() => number);
let answers: Answer[] = [], asked = 0;
const service = http.createServer((req, res) => {
  asked++; let next = answers.shift() ?? 201; if (typeof next === "function") next = next();
  if (next === "cut") return void req.socket.destroy();
  const [status, headers] = Array.isArray(next) ? next : [next, {}]; req.resume().on("end", () => res.writeHead(status, headers).end());
});
await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
const { port } = service.address() as AddressInfo, said: string[] = [];
mock.method(https, "request", (to: http.RequestOptions, then: (res: http.IncomingMessage) => void) => http.request({ host: "127.0.0.1", port, path: to.path, method: to.method, headers: to.headers, agent: false }, then));
mock.method(console, "error", (line: string) => said.push(line));
after(() => { mock.restoreAll(); service.close(); });

const note = { title: "Fix login", body: "Has a question", tag: "a-1", url: "/" };
async function rings(...list: Answer[]): Promise<{ problem: string; asked: number; said: string[]; device: Device }> {
  const device: Device = { endpoint: "https://push.example.com/secret-address", keys: { p256dh: createECDH("prime256v1").generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") }, done: true };
  addDevice(device); answers = list; asked = 0; said.length = 0;
  const problem = await send(device, note); return { problem, asked, said: [...said], device };
}

test("each address of a push service gets 2.5 seconds, not the 250 ms of Node", () => assert.equal(getDefaultAutoSelectFamilyAttemptTimeout(), 2_500));

test("a lost connection, a busy service and a broken one get another try, and then it is quiet in the log", async () => {
  for (const list of [["cut"], ["cut", "cut"], [503], [500, 429], [[429, { "retry-after": "0" }]]] as Answer[][]) { const n = list.length, r = await rings(...list); assert.deepEqual([r.problem, r.asked, r.said], ["", n + 1, []], JSON.stringify(list)); }
});

test("after three tries it stops, and the log names the service but not the secret address", async () => {
  const r = await rings("cut", 503, "cut", 201); assert.equal(r.asked, 3); assert.match(r.problem, /did not answer \(ECONNRESET\)/);
  assert.equal(r.said.length, 1); assert.match(r.said[0], /after 3 tries, by push\.example\.com\. /); assert.doesNotMatch(r.said[0], /secret/); assert.ok(findDevice(r.device.endpoint), "the device stays");
});

test("an answer that stays the same gets no other try", async () => {
  for (const status of [400, 403, 413]) { const r = await rings(status, 201); assert.deepEqual([r.asked, r.problem], [1, `The push service answered ${status}.`]); }
  for (const status of [404, 410]) { const r = await rings(status, 201); assert.equal(r.asked, 1); assert.match(r.problem, /no longer subscribed/); assert.equal(findDevice(r.device.endpoint), undefined, "the browser ended it, so it goes"); }
  const slow = await rings([429, { "retry-after": "60" }], 201); assert.equal(slow.asked, 1, "a minute is too long to wait");
});

test("a device that you turn off between two tries hears nothing more", async () => {
  const r = await rings(() => { removeDevice("https://push.example.com/secret-address"); return 503; }, 201); assert.equal(r.asked, 1); assert.match(r.problem, /503/);
});

test("the wait grows, has a random part, and is never shorter than the service asks for", () => {
  assert.deepEqual([waitAfter(1, undefined, undefined, 0), waitAfter(2, undefined, undefined, 0), waitAfter(3, undefined, undefined, 0)], [20, 80, null]);
  assert.equal(waitAfter(1, 503, undefined, 1), 30); assert.equal(waitAfter(1, 429, "5", 0), 5_000); assert.equal(waitAfter(1, 429, "11", 0), null);
  assert.equal(waitAfter(1, 503, "Wed, 21 Oct 2026 07:28:00 GMT", 0), 20, "a date gives the normal wait");
});
