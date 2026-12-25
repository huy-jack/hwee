import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import { test } from "node:test";
import { relay, wholeBody } from "../src/link.ts";
import { isKey, once, type Answer } from "../src/once.ts";
import { SOCKET } from "../src/socket.ts";
import { rest } from "../web/src/text.ts";

const answer = (status: number, text = "ok"): Answer => ({ status, headers: {}, body: Buffer.from(text) }), key = (n: number) => `key-${String(n).padStart(20, "0")}`, HOUR = 60 * 60_000;

test("two with one key get one answer, and only what worked is kept", async () => {
  let runs = 0; const run = (status: number) => async () => { runs++; await new Promise((r) => setTimeout(r, 5)); return answer(status, String(runs)); };
  const [a, b] = await Promise.all([once(key(1), run(200)), once(key(1), run(200))]);
  assert.equal(runs, 1); assert.equal(a, b); assert.equal(await once(key(1), run(200)), a);
  await once(key(2), run(409)); assert.equal((await once(key(2), run(200))).body.toString(), "3", "a refused message goes again");
  await assert.rejects(once(key(3), async () => { throw new Error("cut off"); })); assert.equal((await once(key(3), run(200))).body.toString(), "4");
  assert.equal((await once(key(1), run(200), Date.now() + 2 * HOUR)).body.toString(), "5", "after an hour it is new");
});
test("it keeps the last 500", async () => {
  let runs = 0; const run = async () => { runs++; return answer(200); };
  for (let i = 100; i < 700; i++) await once(key(i), run);
  await once(key(699), run); await once(key(250), run); assert.equal(runs, 600); await once(key(100), run); assert.equal(runs, 601);
});
test("only a key of the page is a key", () => assert.deepEqual([key(1), "0123456789abcdef0123456789abcdef", "short", "a b".repeat(9), undefined, ["x"]].map(isKey), [true, true, false, false, false, false]));

test("the page goes away in the middle of a send: the message goes out once, and the next request gets its answer", async () => {
  const seen: string[] = []; let go = () => {};
  const listen = (s: Server, where: string | number) => new Promise<void>((r) => { s.listen(where, () => r()); });
  const host = createServer(async (req, res) => { let t = ""; for await (const c of req) t += c; seen.push(t); await new Promise<void>((r) => { go = r; }); res.writeHead(200, { "content-type": "application/json" }).end('{"n":1}'); });
  const front = createServer(async (req, res) => { const body = await wholeBody(req), a = await once(String(req.headers["idempotency-key"]), () => relay(req.url!, body)); res.writeHead(a.status, a.headers).end(a.body); });
  await listen(host, SOCKET); await listen(front, 0);
  const port = (front.address() as { port: number }).port, send = () => request({ port, method: "POST", path: "/api/sessions/x/message", headers: { "idempotency-key": key(9) } }), until = async (ok: () => boolean) => { while (!ok()) await new Promise((r) => setTimeout(r, 5)); };
  const first = send(); first.on("error", () => {}); first.end('{"text":"hé"}'); await until(() => seen.length === 1); first.destroy();
  const second = new Promise<string>((done) => { const r = send(); r.on("response", async (x) => { let t = ""; for await (const c of x) t += c; done(t); }); r.end('{"text":"hé"}'); });
  await new Promise((r) => setTimeout(r, 30)); go();
  assert.equal(await second, '{"n":1}'); assert.deepEqual(seen, ['{"text":"hé"}']);
  host.close(); front.close();
});
test("what you wrote after the message stays", () => {
  assert.deepEqual([rest("Fix it. And test", "Fix it."), rest("Fix it.\n\nnext", "Fix it."), rest("Fix it.", "Fix it."), rest("Fix all", "Fix it."), rest('Fix it.\n@"/a b/c.txt"\nmore', "Fix it.", ["/a b/c.txt"])], ["And test", "next", "", "Fix all", "more"]);
});
