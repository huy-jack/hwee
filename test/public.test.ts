import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { funnelOf, isPublic } from "../src/gate.ts";
import { privateWords } from "../scripts/private.ts";
import { hashPassword } from "../src/login.ts";
import { cookieOf, deviceName, endLogins, findLogin, LASTS, logins, startLogin, UNUSED, whoIs } from "../src/logins.ts";
import { askLogin, isOurs } from "../src/passkeys.ts";

test("what comes from the open internet is known, also without the mark of Tailscale", () => {
  assert.equal(isPublic({}), false, "straight to the port");
  for (const near of ["127.0.0.1", "100.64.0.0", "fd7a:115c:a1e0::1", "192.168.0.0", "::1", "::ffff:10.0.0.1", "10.0.0.1, 100.64.0.0"]) assert.equal(isPublic({ "x-forwarded-for": near }), false, near);
  for (const far of ["8.8.8.8", "100.128.0.1", "100.63.255.255", "172.32.0.1", "2001:db8::1", "::ffff:8.8.8.8", "8.8.8.8, 127.0.0.1", "127.0.0.1, 8.8.8.8", "", "nonsense", "1.2.3.4:80"]) assert.equal(isPublic({ "x-forwarded-for": far }), true, far || "(empty)");
  assert.equal(isPublic({ "tailscale-funnel-request": "?1", "x-forwarded-for": "100.64.0.0" }), true);
  assert.equal(isPublic({ "tailscale-funnel-request": "" }), true);
});

test("the look for private words lets through the name of a network, and no address in it", () => {
  const near = (last: number) => ["100.64.0", last].join("."), home = (last: number) => ["192.168.0", last].join(".");
  assert.deepEqual(privateWords(`${near(0)} ${home(0)}`), []); assert.deepEqual(privateWords(`${near(7)} ${home(12)}`), [near(7), home(12)]);
});

test("the doctor sees a Funnel, and the kind that hides who comes", () => {
  const at = "box.example.ts.net:443", Web = { [at]: { Handlers: { "/": { Proxy: "http://100.64.0.0:5197" } } } }, AllowFunnel = { [at]: true };
  assert.equal(funnelOf({}, 5197), "off"); assert.equal(funnelOf({ Web }, 5197), "off", "only your own devices");
  assert.equal(funnelOf({ Web, AllowFunnel }, 5197), "web"); assert.equal(funnelOf({ Web, AllowFunnel }, 519), "off", "another port"); assert.equal(funnelOf({ Web, AllowFunnel: { [at]: false } }, 5197), "off");
  const raw = { TCP: { 443: { TCPForward: "127.0.0.1:5197" } }, AllowFunnel };
  assert.equal(funnelOf(raw, 5197), "raw"); assert.equal(funnelOf({ TCP: raw.TCP }, 5197), "off");
  assert.equal(funnelOf({ Web, Foreground: { a: raw } }, 5197), "raw", "one that runs in a terminal");
});

test("a login ends after 90 days, or after 30 days without use, and only its hash is saved", () => {
  const DAY = 86_400_000, t = Date.now(), { login, secret } = startLogin({ name: "a", https: true }, t);
  assert.ok(!readFileSync(join(process.env.DASHBOARD_STATE_DIR!, "logins.json"), "utf8").includes(secret));
  assert.equal(findLogin(secret, true, t)!.id, login.id); assert.equal(findLogin(secret, false, t), null, "made over HTTPS: only there"); assert.equal(findLogin("", true, t), null); assert.equal(findLogin(`${secret}x`, true, t), null);
  assert.equal(findLogin(secret, true, t + UNUSED), null, "not used");
  for (let day = 20; day < 90; day += 20) assert.ok(findLogin(secret, true, t + day * DAY), `day ${day}`);
  assert.equal(findLogin(secret, true, t + LASTS), null, "90 days, also when it is used");
  const header = (cookie: string, https = true) => ({ cookie, ...(https ? { "x-forwarded-proto": "https" } : {}) }), fresh = startLogin({ name: "b", https: true });
  const cookie = cookieOf(fresh.secret, true); assert.match(cookie, /^__Host-hwee=[\w-]{43}; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=7776000$/);
  assert.equal(whoIs(header(`a=b; ${cookie.split(";")[0]}`))!.id, fresh.login.id); assert.equal(whoIs(header(cookie.split(";")[0], false)), null); assert.equal(whoIs(header(`hwee=${fresh.secret}`)), null);
  for (let i = 0; i < 25; i++) startLogin({ name: `n${i}`, https: false }, Date.now() + i);
  assert.equal(logins(Date.now() + 30).length, 20); endLogins(() => true); assert.equal(logins().length, 0);
});

test("with a full disk you still come in, and stay in", () => {
  const dir = process.env.DASHBOARD_STATE_DIR!, t = Date.now(), first = startLogin({ name: "a", https: true }, t);
  chmodSync(dir, 0o500);
  try {
    assert.throws(() => writeFileSync(join(dir, "x"), ""), "nothing can be written");
    assert.equal(findLogin(first.secret, true, t + 2 * 3_600_000)!.seen, t + 2 * 3_600_000);
    const next = startLogin({ name: "b", https: true }, t, first.login.id); assert.ok(findLogin(next.secret, true, t)); assert.equal(findLogin(first.secret, true, t), null, "the same device: once in the list");
    assert.throws(() => endLogins(() => true), "it does not say that they ended");
  } finally { chmodSync(dir, 0o700); }
  endLogins(() => true);
});

test("the name of a device", () => {
  const apple = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.equal(deviceName(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) ${apple} Version/26.0 Mobile/15E148 Safari/604.1`), "iPhone, Safari");
  assert.equal(deviceName(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) ${apple} Mobile/15E148`), "iPhone, app");
  assert.equal(deviceName("Mozilla/5.0 (Windows NT 10.0) Chrome/150.0 Safari/537.36 Edg/150.0"), "Windows, Edge"); assert.equal(deviceName("curl/8"), "Unknown device"); assert.equal(deviceName(), "Unknown device");
});

/* ---------- the whole server, and a passkey made in code ---------- */
const PASSWORD = "test-only-1", HOST = "box.example.ts.net", state = mkdtempSync(join(tmpdir(), "dashboard-public-"));
let port = 0, server: ReturnType<typeof spawn>;
before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  writeFileSync(join(state, "password"), hashPassword(PASSWORD)); writeFileSync(join(state, "settings.json"), JSON.stringify({ updates: "off" }));
  server = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], { env: { ...process.env, DASHBOARD_STATE_DIR: state, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((done, fail) => { server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`))); });
});
after(() => { server.removeAllListeners("exit"); server.kill("SIGKILL"); });

type Way = "home" | "tailnet" | "funnel";
const HEADERS: Record<Way, Record<string, string>> = {
  home: {}, tailnet: { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.0" },
  funnel: { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.7", "tailscale-funnel-request": "?1" },
};
/** Not fetch: that one does not let a test choose the Host header. */
const send = (way: Way, method: string, path: string, { body, cookie = "", ...more }: { body?: unknown; cookie?: string; [name: string]: unknown } = {}) => new Promise<{ status: number; data: any; cookie: string }>((done, fail) => {
  const req = request({ host: "127.0.0.1", port, method, path, headers: { ...HEADERS[way], ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...(more as Record<string, string>) } }, (res) => {
    let text = ""; res.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => done({ status: res.statusCode!, data: text.startsWith("{") ? JSON.parse(text) : text, cookie: res.headers["set-cookie"]?.[0].split(";")[0] ?? "" }));
  }).on("error", fail);
  req.end(body === undefined ? undefined : JSON.stringify(body));
});
const login = async (way: Way) => { const r = await send(way, "POST", "/api/login", { body: { password: PASSWORD } }); assert.equal(r.status, 200); return r.cookie; };
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url"), sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest();
class Phone {
  id = randomBytes(16); pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  /** 1: you touched it. 4: it saw your face. */ flags = 5;
  #said(type: string, challenge: string, origin: string) { return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false })); }
  #head(site: string, more = 0) { return Buffer.concat([sha(site), Buffer.from([this.flags | more, 0, 0, 0, 0])]); }
  add(challenge: string, site = HOST) {
    const { x, y } = this.pair.publicKey.export({ format: "jwk" }), part = (v: string) => Buffer.concat([Buffer.from([0x58, 32]), Buffer.from(v, "base64url")]);
    const cose = Buffer.concat([Buffer.from([0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21]), part(x!), Buffer.from([0x22]), part(y!)]), data = Buffer.concat([this.#head(site, 0x40), Buffer.alloc(16), Buffer.from([0, 16]), this.id, cose]);
    const text = (t: string) => Buffer.concat([Buffer.from([0x60 + t.length]), Buffer.from(t)]), attestation = Buffer.concat([Buffer.from([0xa3]), text("fmt"), text("none"), text("attStmt"), Buffer.from([0xa0]), text("authData"), Buffer.from([0x58, data.length]), data]);
    return { id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(this.#said("webauthn.create", challenge, `https://${site}`)), attestationObject: b64(attestation), transports: ["internal"] } };
  }
  use(challenge: string, origin = `https://${HOST}`, site = HOST) {
    const said = this.#said("webauthn.get", challenge, origin), data = this.#head(site);
    return { id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(said), authenticatorData: b64(data), signature: b64(sign("sha256", Buffer.concat([data, sha(said)]), this.pair.privateKey)) } };
  }
}
const ask = async (way: Way = "funnel") => (await send(way, "POST", "/api/passkey/ask", { body: {} })).data.challenge as string;
async function newPasskey(phone = new Phone()) {
  const cookie = await login("tailnet"), { data } = await send("tailnet", "POST", "/api/passkeys/new", { body: {}, cookie });
  assert.equal((await send("tailnet", "POST", "/api/passkeys/add", { body: { answer: phone.add(data.challenge) }, cookie })).status, 200);
  return { phone, cookie };
}

test("the password never works from the internet, and tries there do not stop you at home", async () => {
  for (const password of [PASSWORD, ...Array(7).fill("wrong")]) { const r = await send("funnel", "POST", "/api/login", { body: { password } }); assert.deepEqual([r.status, r.cookie], [403, ""]); assert.match(r.data.error, /Turn on Tailscale/); }
  assert.equal((await send("tailnet", "POST", "/api/login", { body: { password: PASSWORD }, "x-forwarded-for": "8.8.8.8" })).status, 403, "also without the mark");
  assert.deepEqual((await send("funnel", "GET", "/api/login")).data, { password: false, passkey: false });
  assert.ok(await login("home")); assert.ok(await login("tailnet"));
});

/** Written by hand: a visitor can send what no browser sends. */
const raw = (head: string[], body = "") => new Promise<string>((done, fail) => { let text = ""; const s = connect(port, "127.0.0.1", () => s.write(`${head.join("\r\n")}\r\n\r\n${body}`)); s.setEncoding("utf8").on("data", (d) => { text += d; }).on("close", () => done(text)).on("error", fail); });
test("many headers do not hide the mark of Funnel, and an odd body is no error of the server", async () => {
  const body = JSON.stringify({ password: PASSWORD }), mark = Object.entries(HEADERS.funnel).filter(([n]) => n !== "host").map(([n, v]) => `${n}: ${v}`);
  const answer = await raw(["POST /api/login HTTP/1.1", `host: ${HOST}`, "connection: close", `content-length: ${body.length}`, ...Array.from({ length: 1500 }, () => "a: b"), ...mark], body);
  assert.match(answer, /^HTTP\/1.1 403 /); assert.doesNotMatch(answer, /set-cookie/i);
  for (const odd of [null, 5, "x", []]) assert.equal((await send("funnel", "POST", "/api/passkey/login", { body: odd })).status, 403, JSON.stringify(odd));
});

test("a request that waits with its body ends together with its login", async () => {
  const thief = await login("tailnet"), me = await login("tailnet"), id = (await send("tailnet", "GET", "/api/logins", { cookie: thief })).data.logins.find((l: any) => l.here).id;
  const held = raw(["POST /api/logout-others HTTP/1.1", ...Object.entries(HEADERS.tailnet).map(([n, v]) => `${n}: ${v}`), `cookie: ${thief}`, "content-type: application/json", "content-length: 2"]);
  await new Promise((done) => setTimeout(done, 300)); // the server has the headers now
  assert.equal((await send("tailnet", "POST", "/api/logins/end", { body: { id }, cookie: me })).status, 200);
  // Node itself ends it after 5 minutes, and that is too late.
  assert.equal(await Promise.race([held, new Promise((done) => setTimeout(done, 5_000, "it still waits").unref())]), "", "cut at once, without an answer"); assert.equal((await send("tailnet", "GET", "/api/logins", { cookie: me })).status, 200);
});

test("a stranger sees the login page and nothing else", async () => {
  assert.equal((await send("funnel", "GET", "/")).status, 200);
  for (const path of ["/api/sessions", "/api/logins", "/api/profiles", "/api/files?q=a"]) assert.equal((await send("funnel", "GET", path)).status, 401, path);
  for (const path of ["/api/sessions", "/api/logout-others", "/api/logins/end", "/api/passkeys/remove", "/api/push/on"]) assert.equal((await send("funnel", "POST", path, { body: {} })).status, 401, path);
  for (const path of ["/api/passkeys/new", "/api/passkeys/add", "/api/password"]) assert.equal((await send("funnel", "POST", path, { body: {} })).status, 403, path);
  assert.equal((await send("funnel", "POST", "/api/passkey/login", { body: { answer: { id: "x".repeat(30_000) } } })).status, 413);
  for (const answer of [undefined, null, "x", {}, { id: 1 }]) assert.equal((await send("funnel", "POST", "/api/passkey/login", { body: { answer } })).status, 403);
  assert.equal((await send("funnel", "POST", "/api/passkey/ask", { body: {}, origin: "null" })).status, 403); assert.equal((await send("funnel", "GET", "//")).status, 400);
});

test("the cookie of an older version, and one from plain HTTP, open nothing", async () => {
  const token = readFileSync(join(state, "token"), "utf8").trim(), home = await login("home");
  assert.equal((await send("home", "GET", "/api/logins", { cookie: `dash=${token}` })).status, 401);
  assert.equal((await send("home", "GET", "/api/logins", { cookie: home })).status, 200);
  assert.equal((await send("funnel", "GET", "/api/logins", { cookie: home })).status, 401); assert.equal((await send("funnel", "GET", "/api/logins", { cookie: `__Host-${home}` })).status, 401);
});

test("a login made through Tailscale goes on without it, but it cannot add a passkey there", async () => {
  const cookie = await login("tailnet"), { status, data } = await send("funnel", "GET", "/api/logins", { cookie });
  assert.equal(status, 200); assert.deepEqual([data.open, data.can], [true, false]);
  assert.equal((await send("funnel", "POST", "/api/passkeys/new", { body: {}, cookie })).status, 403);
  assert.equal((await send("home", "POST", "/api/passkeys/new", { body: {}, cookie: await login("home") })).status, 409, "no HTTPS, no passkey");
});

test("a passkey logs in from the internet, once for each question", async () => {
  const { phone } = await newPasskey(); assert.deepEqual((await send("funnel", "GET", "/api/login")).data, { password: false, passkey: true });
  const use = (answer: unknown) => send("funnel", "POST", "/api/passkey/login", { body: { answer } }), answer = phone.use(await ask()), good = await use(answer);
  assert.equal(good.status, 200); assert.match(good.cookie, /^__Host-hwee=/); assert.equal((await send("funnel", "GET", "/api/logins", { cookie: good.cookie })).status, 200);
  assert.equal((await use(answer)).status, 403, "the same answer again");
  const twice = phone.use(await ask()); assert.deepEqual((await Promise.all([use(twice), use(twice)])).map((r) => r.status).sort(), [200, 403], "two at the same moment");
  const bad: Record<string, unknown> = { "a false page": phone.use(await ask(), "https://box.example.ts.net.evil.test"), "another address": phone.use(await ask(), undefined, "evil.test"), "a question of its own": phone.use(b64(randomBytes(56))), "the key of somebody else": Object.assign(new Phone(), { id: phone.id }).use(await ask()), "a passkey that is not known": new Phone().use(await ask()) };
  phone.flags = 1; bad["no face, finger or PIN"] = phone.use(await ask()); phone.flags = 5;
  for (const [what, one] of Object.entries(bad)) { const r = await use(one); assert.deepEqual([r.status, r.cookie], [403, ""], what); }
  const cookie = await login("tailnet"), { data } = await send("tailnet", "POST", "/api/passkeys/new", { body: {}, cookie });
  assert.equal((await use(phone.use(data.challenge))).status, 403, "a question for a new passkey does not log in");
  assert.equal((await send("tailnet", "POST", "/api/passkeys/add", { body: { answer: new Phone().add(await ask("tailnet")) }, cookie })).status, 400, "and the other way round");
});

test("a question is good for 5 minutes, for one address and one use", async () => {
  const site = { name: HOST, origin: `https://${HOST}` }, t = Date.now(), { challenge } = (await askLogin(site)) as { challenge: string }, MINUTE = 60_000;
  assert.equal(isOurs("login", site, challenge, t + 4 * MINUTE), true); assert.equal(isOurs("login", site, challenge, t + 6 * MINUTE), false); assert.equal(isOurs("login", site, challenge, t - MINUTE), false);
  assert.equal(isOurs("add", site, challenge), false); assert.equal(isOurs("login", { ...site, origin: `${site.origin}:8443` }, challenge), false); assert.equal(isOurs("login", site, ""), false);
});

test("a removed passkey, and a device that you log out, are out at once", async () => {
  const { phone, cookie } = await newPasskey(), enter = async () => (await send("funnel", "POST", "/api/passkey/login", { body: { answer: phone.use(await ask()) } })), list = async () => (await send("tailnet", "GET", "/api/logins", { cookie })).data;
  const lost = (await enter()).cookie, works = async (c: string) => (await send("funnel", "GET", "/api/logins", { cookie: c })).status === 200; assert.ok(await works(lost));
  const { passkeys } = await list(); assert.equal((await send("tailnet", "POST", "/api/passkeys/remove", { body: { id: b64(phone.id) }, cookie })).status, 200);
  assert.equal(await works(lost), false); assert.equal((await enter()).status, 403); assert.equal((await list()).passkeys.length, passkeys.length - 1); assert.ok(await works(cookie), "you stay");
  const other = await login("tailnet"), id = (await send("tailnet", "GET", "/api/logins", { cookie: other })).data.logins.find((l: any) => l.here).id;
  assert.equal((await send("tailnet", "POST", "/api/logins/end", { body: { id }, cookie: other })).status, 400, "not yourself");
  assert.equal((await send("tailnet", "POST", "/api/logins/end", { body: { id }, cookie })).status, 200); assert.equal(await works(other), false);
  const third = await login("home"); assert.equal((await send("tailnet", "POST", "/api/logout-others", { body: {}, cookie })).status, 200);
  assert.equal((await send("home", "GET", "/api/logins", { cookie: third })).status, 401); assert.deepEqual((await list()).logins.map((l: any) => l.here), [true]);
});

test("notifications go to a device until you log it out", async () => {
  const push = (n: number) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: b64(Buffer.concat([Buffer.from([4]), randomBytes(64)])), auth: b64(randomBytes(16)) } }), saved = () => JSON.parse(readFileSync(join(state, "push.json"), "utf8")).devices.map((d: any) => d.endpoint.slice(-1));
  const [a, b, c] = [await login("tailnet"), await login("tailnet"), await login("home")];
  for (const [n, way, cookie] of [[1, "tailnet", a], [2, "tailnet", b], [3, "home", c]] as const) assert.equal((await send(way, "POST", "/api/push/on", { body: { subscription: push(n) }, cookie })).status, 200);
  const id = (await send("tailnet", "GET", "/api/logins", { cookie: b })).data.logins.find((l: any) => l.here).id;
  await send("tailnet", "POST", "/api/logins/end", { body: { id }, cookie: a }); assert.deepEqual(saved(), ["1", "3"]);
  await send("tailnet", "POST", "/api/logout-others", { body: {}, cookie: a }); assert.deepEqual(saved(), ["1"]);
});

test("5 wrong passwords at home still stop the tries there", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await send("home", "POST", "/api/login", { body: i ? { password: "wrong" } : null })).status, 401);
  assert.equal((await send("tailnet", "POST", "/api/login", { body: { password: PASSWORD } })).status, 429);
});
