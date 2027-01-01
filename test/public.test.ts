import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createECDH, createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import https from "node:https";
import { connect, createServer, type AddressInfo } from "node:net";
import { join, tmpdir } from "../src/path.ts";
import { after, before, mock, test } from "node:test";
import { DISK, fill, mkdtempSync, realpathSync } from "../scripts/temp.ts";
import { funnelOf, isPublic, sourceOf } from "../src/gate.ts";
import { isKnown, nameOf } from "../src/hosts.ts";
import { fakeTailscale, serving, status as tailscaleSays } from "../scripts/fake-tailscale.ts";
import { privateWords } from "../scripts/private.ts";
import { hashPassword } from "../src/login.ts";
import { cancelInvite, askInvite, newInvite, shownInvite, useInvite } from "../src/invites.ts";
import { cookieOf, deviceName, endLogins, findLogin, LASTS, logins, startLogin, UNUSED, whoIs } from "../src/logins.ts";
import { addDevice, removeDevice, tellInvited } from "../src/push.ts";
import { addPasskey, askLogin, askNew, isOurs, passkeys, removePasskey } from "../src/passkeys.ts";
import { KEYS_SAY } from "../src/secrets.ts";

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
  const empty = fill(dir);
  try {
    assert.throws(() => writeFileSync(join(dir, "x"), ""), "nothing can be written");
    assert.equal(findLogin(first.secret, true, t + 2 * 3_600_000)!.seen, t + 2 * 3_600_000);
    const next = startLogin({ name: "b", https: true }, t, first.login.id); assert.ok(findLogin(next.secret, true, t)); assert.equal(findLogin(first.secret, true, t), null, "the same device: once in the list");
    assert.throws(() => endLogins(() => true), "it does not say that they ended");
  } finally { empty(); }
  endLogins(() => true);
});

test("the name of a device", () => {
  const apple = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.equal(deviceName(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) ${apple} Version/26.0 Mobile/15E148 Safari/604.1`), "iPhone, Safari");
  assert.equal(deviceName(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) ${apple} Mobile/15E148`), "iPhone, app");
  assert.equal(deviceName("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36"), "Android, Chrome"); assert.equal(deviceName("Mozilla/5.0 (X11; Linux x86_64) Chrome/150.0 Safari/537.36"), "Linux, Chrome");
  assert.equal(deviceName("Mozilla/5.0 (Windows NT 10.0) Chrome/150.0 Safari/537.36 Edg/150.0"), "Windows, Edge"); assert.equal(deviceName("curl/8"), "Unknown device"); assert.equal(deviceName(), "Unknown device");
});

/* ---------- the whole server, and a passkey made in code ---------- */
const PASSWORD = "test-only-1", HOST = "box.example.ts.net", state = mkdtempSync(join(tmpdir(), "dashboard-public-")), claude = mkdtempSync(join(tmpdir(), "dashboard-claude-"));
const tailscale = fakeTailscale(); let port = 0, server: ReturnType<typeof spawn>;
before(async () => {
  port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  writeFileSync(join(state, "password"), hashPassword(PASSWORD)); writeFileSync(join(state, "settings.json"), JSON.stringify({ updates: "off" }));
  writeFileSync(join(state, "profiles.json"), JSON.stringify({ profiles: [{ id: "main", name: "Claude", dir: claude, colour: "pink" }] })); // never your own conversations
  // Paths in /ill/ are on a disk with an error. Paths in /dead/ have no answer until there is a file "free", and "looked" has each of them and each "queued.pdf". A file that starts with "ILL DISK" opens, and then cannot be read.
  const ill = `import fsp from "node:fs/promises"; import { syncBuiltinESMExports } from "node:module"; import { appendFileSync, existsSync } from "node:fs"; const real = fsp.realpath, state = ${JSON.stringify(state)}; fsp.realpath = (path) => { const at = String(path).replace(/^[A-Z]:/, "").replaceAll("\\\\", "/"), dead = at.startsWith("/dead/"); if (dead || at.endsWith("/queued.pdf")) appendFileSync(state + "/looked", at + "\\n"); return dead ? new Promise((_, no) => { const wait = setInterval(() => { if (existsSync(state + "/free")) { clearInterval(wait); no(Object.assign(new Error("ENOENT"), { code: "ENOENT" })); } }, 20); }) : at.startsWith("/ill/") ? Promise.reject(Object.assign(new Error("EIO"), { code: "EIO" })) : real(path); }; syncBuiltinESMExports(); const one = await fsp.open(process.execPath), handle = Object.getPrototypeOf(one), read = handle.read; await one.close(); handle.read = async function (b, ...more) { const got = await read.call(this, b, ...more), start = String(b.subarray?.(0, 9)); if (start === "ILL DISK ") throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO", errno: -5 }); if (start === "A MISTAKE") throw new TypeError("a mistake"); return got; };`;
  server = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(ill)}`, join(import.meta.dirname, "../server.ts")], { env: { ...process.env, DASHBOARD_STATE_DIR: state, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_TAILSCALE: tailscale.command }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((done, fail) => { server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`))); });
});
after(() => { server.removeAllListeners("exit"); server.kill("SIGKILL"); });

type Way = "home" | "tailnet" | "funnel";
const HEADERS: Record<Way, Record<string, string>> = {
  home: {}, tailnet: { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.0" },
  funnel: { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.7", "tailscale-funnel-request": "?1" },
};
/** Not fetch: that one does not let a test choose the Host header. */
const send = (way: Way, method: string, path: string, { body, cookie = "", ...more }: { body?: unknown; cookie?: string; [name: string]: unknown } = {}) => new Promise<{ status: number; data: any; cookie: string; headers: IncomingHttpHeaders }>((done, fail) => {
  const req = request({ host: "127.0.0.1", port, method, path, headers: { ...HEADERS[way], ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...(more as Record<string, string>) } }, (res) => {
    let text = ""; res.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => done({ status: res.statusCode!, headers: res.headers, data: text.startsWith("{") ? JSON.parse(text) : text, cookie: res.headers["set-cookie"]?.[0].split(";")[0] ?? "" }));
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
  for (const path of ["/api/sessions", "/api/logins", "/api/profiles", "/api/files?q=a", "/api/phone"]) assert.equal((await send("funnel", "GET", path)).status, 401, path);
  for (const path of ["/api/sessions", "/api/logout-others", "/api/logins/end", "/api/passkeys/remove", "/api/push/on", "/api/invite/cancel", "/api/phone/cancel"]) assert.equal((await send("funnel", "POST", path, { body: {} })).status, 401, path);
  for (const path of ["/api/passkeys/new", "/api/passkeys/add", "/api/password", "/api/invite/new", "/api/phone/new"]) assert.equal((await send("funnel", "POST", path, { body: {} })).status, 403, path);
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

test("the routes for Markdown, pictures, video and sound say no to a file that can hold keys", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "dashboard-keys-")), cookie = await login("home"), get = (route: string, path: string) => send("home", "GET", `${route}?${new URLSearchParams({ cwd, path })}`, { cookie });
  mkdirSync(join(cwd, ".ssh")); writeFileSync(join(cwd, "plain.md"), "made up");
  for (const name of ["a.md", "a.png", "a.mp4"]) writeFileSync(join(cwd, ".ssh", name), "made up");
  assert.equal((await get("/api/doc", "plain.md")).status, 200, "the same question for another file is answered");
  for (const [route, name] of [["/api/doc", "a.md"], ["/api/image", "a.png"], ["/api/image/info", "a.png"], ["/api/media", "a.mp4"], ["/api/media/info", "a.mp4"]]) {
    const { status, data } = await get(route, `.ssh/${name}`);
    assert.deepEqual([status, data.error], [403, KEYS_SAY], route);
  }
});

test("a request that went away does not wait for the disk: gone while Tailscale is asked, and gone during the look", { timeout: 30_000 }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), "dashboard-queue-")), folder = join(claude, "projects", "queue"), cookie = await login("home"), pause = (ms: number) => new Promise((done) => setTimeout(done, ms)), path = join(cwd, "queued.pdf"); mkdirSync(folder, { recursive: true }); writeFileSync(path, "made up");
  const says = (text: string) => { const id = randomUUID(); writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: "assistant", uuid: "a1", timestamp: new Date().toISOString(), cwd, message: { stop_reason: "end_turn", content: [{ type: "text", text }] } })}\n`); return id; };
  const well = says("queued.pdf"), file = createHash("sha1").update(realpathSync(path)).digest("hex").slice(0, 16), looked = (end: string) => { const all = join(state, "looked"); return existsSync(all) ? readFileSync(all, "utf8").split("\n").filter((p) => p.endsWith(end)).length : 0; }, until = async (what: string, is: () => boolean) => { for (let i = 0; !is(); i++) { assert.ok(i < 250, what); await pause(20); } };
  /** Three paths without an answer hold all three places of the disk. */
  const full = async (n: number) => { const ill = says([1, 2, 3].map((k) => `${DISK}/dead/${n}${k}.pdf`).join(" ")); void send("home", "GET", `/api/sessions/${ill}/files?profile=main`, { cookie }); await until("three looks", () => looked("1.pdf") + looked("2.pdf") + looked("3.pdf") === 3 * n); };
  const leave = () => { const req = request({ host: "127.0.0.1", port, path: `/api/sessions/${well}/download?profile=main&file=${file}`, headers: { cookie } }).on("error", () => {}); req.end(); return () => req.destroy(); }, free = async () => { writeFileSync(join(state, "free"), ""); await pause(300); rmSync(join(state, "free")); };
  try {
    await full(1); await pause(2_100); // an answer of Tailscale counts for all questions in two seconds
    const asked = tailscale.asked().length; tailscale.slow(true); const early = leave(); await until("Tailscale is asked", () => tailscale.asked().length > asked); early(); await pause(200); tailscale.slow(false); await pause(700);
    await free(); assert.equal(looked("/queued.pdf"), 0, "gone before the look");
    await full(2); const during = leave(); await pause(500); during(); await pause(200);
    await free(); assert.equal(looked("/queued.pdf"), 0, "gone during the look");
    await full(3); const stays = send("home", "GET", `/api/sessions/${well}/download?profile=main&file=${file}`, { cookie }); await pause(500); await free();
    assert.equal((await stays).status, 200); assert.ok(looked("/queued.pdf") > 0, "who stays gets the file");
  } finally { tailscale.slow(false); writeFileSync(join(state, "free"), ""); }
});

test("a file of a session downloads at home, never at the public address, and never while a Funnel hides who comes", async () => {
  const id = randomUUID(), cwd = mkdtempSync(join(tmpdir(), "dashboard-files-")), folder = join(claude, "projects", "made-up"), cookie = await login("tailnet"), later = () => new Promise((done) => setTimeout(done, 2_100));
  const idOf = (name: string) => createHash("sha1").update(realpathSync(join(cwd, name))).digest("hex").slice(0, 16), get = (way: Way, what: string, more: Record<string, string> = {}, as = cookie) => send(way, "GET", `/api/sessions/${id}/${what}?${new URLSearchParams({ profile: "main", ...more })}`, { cookie: as });
  mkdirSync(folder, { recursive: true }); mkdirSync(join(cwd, ".ssh")); for (const name of ["page.html", "data.csv", ".ssh/my.txt"]) writeFileSync(join(cwd, name), "made up");
  symlinkSync(join(cwd, "data.csv"), join(cwd, "report.pdf"));
  writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: "assistant", uuid: "a1", timestamp: new Date().toISOString(), cwd, message: { stop_reason: "end_turn", content: [{ type: "text", text: "page.html report.pdf .ssh/my.txt" }] } })}\n`);
  const file = idOf("page.html");
  for (const way of ["funnel", "tailnet"] as const) for (const what of ["files", "download", "file"]) assert.equal((await get(way, what, { file }, "")).status, 401, `${way} ${what}`);
  try {
    // Before the first good answer of Tailscale: the server believes one for 30 seconds.
    const funnel = { TCP: { 443: { TCPForward: `127.0.0.1:${port}` } }, AllowFunnel: { [`${HOST}:443`]: true } };
    for (const [what, status] of [["it says nothing", null], ["it does not say what it serves", tailscaleSays()]] as const) {
      tailscale.put(status, null); await later(); assert.equal((await get("tailnet", "download", { file })).status, 200, what);
      tailscale.put(tailscaleSays(), funnel); await later(); assert.equal((await get("tailnet", "download", { file })).status, 403, `${what}, and then a Funnel`);
    }
    const hidden = await get("tailnet", "download", { file }); assert.equal(hidden.status, 403); assert.match(hidden.data.error, /plain TCP[^]*nobody can open files/);
    tailscale.put(tailscaleSays()); await later();
    const here = await get("tailnet", "files"), away = await get("funnel", "files");
    assert.deepEqual([here.status, here.data.open, here.data.files.map((f: any) => [f.id, f.path]), here.data.named.a1.map((n: any) => n.state)], [200, true, [[file, join(cwd, "page.html")]], ["file", "keys"]]); assert.equal(here.data.whole, true);
    assert.deepEqual([away.status, away.data], [200, { ...here.data, open: false }]);
    const { status, data, headers } = await get("tailnet", "download", { file });
    assert.deepEqual([status, data, headers["content-type"], headers["content-security-policy"], headers["content-disposition"]], [200, "made up", "application/octet-stream", "sandbox; default-src 'none'", "attachment; filename*=UTF-8''page.html"]);
    const asked = tailscale.asked().length; await later();
    assert.equal((await get("tailnet", "download", { file, v: String(here.data.files[0].changed) })).status, 200); assert.equal(tailscale.asked().length, asked, "a PDF asks for many parts, and Tailscale is slow");
    const no = async (way: Way, more: Record<string, string>, what = "download") => { const r = await get(way, what, more); return [r.status, r.data.error]; };
    assert.deepEqual(await no("funnel", { file }), [403, "This is the public address. Turn on Tailscale on this device to open files."]);
    assert.deepEqual(await no("tailnet", { file, v: "1" }), [409, "This file changed. Open it again."]);
    assert.deepEqual(await no("tailnet", { file: idOf(".ssh/my.txt") }), [403, KEYS_SAY]);
    assert.deepEqual(await no("tailnet", { file: idOf("data.csv") }), [403, "This name leads to a file of another type."]);
    for (const wrong of ["0123456789abcdef", join(cwd, "page.html"), ""]) assert.deepEqual(await no("tailnet", { file: wrong }), [404, "This file is not there any more, or Claude did not name it in this session."]);
    // The text goes through the same door. A line that is no plain number is none.
    for (const [line, got] of [["", 0], ["1", 1], ["7", 1], ["0", 0], ["-1", 0], ["1e0", 0], ["9".repeat(30), 0]] as const) {
      const text = await get("tailnet", "file", { file, line });
      assert.deepEqual([text.status, text.headers["cache-control"], text.data], [200, "no-store", { path: join(cwd, "page.html"), size: 7, changed: here.data.files[0].changed, text: "made up", first: 1, end: null, before: 0, left: 0, line: got }], line);
    }
    assert.deepEqual(await no("funnel", { file }, "file"), [403, "This is the public address. Turn on Tailscale on this device to open files."]);
    assert.deepEqual(await no("tailnet", { file: idOf(".ssh/my.txt") }, "file"), [403, KEYS_SAY]);
    assert.deepEqual(await no("tailnet", { file: idOf("data.csv") }, "file"), [403, "This name leads to a file of another type."]);
    assert.deepEqual(await no("tailnet", { file: "0123456789abcdef" }, "file"), [404, "This file is not there any more, or Claude did not name it in this session."]);
    // The disk fails after the opening: the same words as when it does not answer. A mistake of the code stays one.
    writeFileSync(join(cwd, "ill.txt"), "ILL DISK made up"); writeFileSync(join(cwd, "mistake.txt"), "A MISTAKE made up");
    appendFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: "assistant", uuid: "a3", timestamp: new Date().toISOString(), cwd, message: { stop_reason: "end_turn", content: [{ type: "text", text: "ill.txt mistake.txt" }] } })}\n`);
    assert.deepEqual(await no("tailnet", { file: idOf("ill.txt") }, "file"), [503, "The disk does not answer. Try again."]);
    assert.deepEqual(await no("tailnet", { file: idOf("mistake.txt") }, "file"), [500, "a mistake"]);
    const stays = () => readdirSync(`/proc/${server.pid}/fd`).filter((fd) => { try { return readlinkSync(`/proc/${server.pid}/fd/${fd}`).startsWith(realpathSync(cwd)); } catch { return false; } });
    if (existsSync("/proc/self/fd")) assert.deepEqual(stays(), [], "the text leaves nothing open");
    // The same session names a file on a disk that does not answer.
    appendFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: "assistant", uuid: "a2", timestamp: new Date().toISOString(), cwd, message: { stop_reason: "end_turn", content: [{ type: "text", text: `${DISK}/ill/a.pdf` }] } })}\n`);
    for (const what of ["download", "file"]) assert.deepEqual(await no("tailnet", { file: "0123456789abcdef" }, what), [503, "The disk does not answer. Try again."], what);
    assert.deepEqual([(await get("tailnet", "files")).data.whole, (await get("tailnet", "download", { file })).status], [false, 200]);
  } finally { tailscale.put(null); }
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

/* ---------- invite links ---------- */
const NO_LINK = "This link does not work. It was used already, or it is too old. Ask for a new one.";
const invite = async (cookie: string, name: unknown = "Anna") => { const r = await send("tailnet", "POST", "/api/invite/new", { body: { name }, cookie }); return { ...r, token: String(r.data.link).split("#/invite/")[1] }; };
const guest = (what: "ask" | "add", body: unknown, more: Record<string, string> = {}) => send("funnel", "POST", `/api/invite/${what}`, { body, ...more });
const list = async (cookie: string) => (await send("tailnet", "GET", "/api/logins", { cookie })).data;

test("a person without a login adds one passkey with an invite link, from the internet, and logs in with it", async () => {
  const me = await login("tailnet"), made = await invite(me, "  Anna \u202e B\n"); assert.equal(made.status, 200); assert.match(made.data.link, new RegExp(`^https://${HOST}/#/invite/[0-9a-f]{64}$`));
  const now = await list(me); assert.equal(now.invite.name, "Anna B"); assert.equal(now.invite.made, made.data.made); assert.ok(now.invite.left > 590_000 && now.invite.left <= 600_000); assert.ok(!JSON.stringify(now).includes(made.token), "the link is shown once");
  // Opened more than once, as the preview of a chat app does.
  const phone = new Phone(), asked = await guest("ask", { token: made.token }), again = await guest("ask", { token: made.token }); assert.equal(again.status, 200); assert.notEqual(asked.data.challenge, again.data.challenge);
  assert.equal(asked.data.user.id, again.data.user.id, "a second try takes the place of the first on the device"); assert.equal(asked.data.user.name, "Anna B"); assert.deepEqual(asked.data.excludeCredentials, [], "nothing about your own passkeys");
  const mine = (await send("tailnet", "POST", "/api/passkeys/new", { body: {}, cookie: me })).data; assert.notEqual(mine.user.id, asked.data.user.id);
  const saved = await guest("add", { token: made.token, answer: phone.add(asked.data.challenge) }); assert.deepEqual([saved.status, saved.data, saved.cookie], [200, {}, ""], "it logs nobody in");
  const after = await list(me), key = after.passkeys.find((k: any) => k.id === b64(phone.id)); assert.deepEqual([key.name, key.invited, after.invite], ["Anna B", true, null]);
  for (const what of ["ask", "add"] as const) { const r = await guest(what, { token: made.token, answer: new Phone().add(again.data.challenge) }); assert.deepEqual([r.status, r.data.error], [403, NO_LINK], `used: ${what}`); }
  const entered = await send("funnel", "POST", "/api/passkey/login", { body: { answer: phone.use(await ask()) } }); assert.equal(entered.status, 200);
  assert.equal((await list(me)).logins.find((l: any) => l.key === "Anna B").passkey, true);
  assert.equal((await send("funnel", "POST", "/api/invite/new", { body: { name: "C" }, cookie: entered.cookie })).status, 403, "who was invited cannot invite from the internet");
  assert.equal((await send("tailnet", "POST", "/api/passkeys/remove", { body: { id: key.id }, cookie: me })).status, 200); assert.equal((await send("funnel", "GET", "/api/logins", { cookie: entered.cookie })).status, 401, "the login ends with the passkey");
  for (const file of ["passkeys.json", "logins.json"]) assert.ok(!readFileSync(join(state, file), "utf8").includes(made.token), file);
});

test("a link that is wrong, cancelled, replaced or for another address gives the same answer, and harms nothing", async () => {
  const me = await login("tailnet"), first = await invite(me), second = await invite(me, "Bo"), refused = async (what: string, body: unknown, more = {}) => { for (const step of ["ask", "add"] as const) { const r = await guest(step, body, more); assert.deepEqual([r.status, r.data.error, r.cookie], [403, NO_LINK, ""], `${what}: ${step}`); } };
  await refused("replaced", { token: first.token }); await refused("another address", { token: second.token }, { host: "other.example.ts.net" }); await refused("another port", { token: second.token }, { host: `${HOST}:8443` });
  for (const token of ["", "x", undefined, null, 5, [second.token], { a: 1 }, second.token.slice(1), `${second.token}0`, second.token.toUpperCase() + "X", "y".repeat(19_000)]) await refused(`wrong: ${JSON.stringify(token)?.slice(0, 20)}`, { token });
  for (const odd of [null, 5, "x", []]) await refused(`odd: ${JSON.stringify(odd)}`, odd);
  for (let i = 0; i < 30; i++) await guest("ask", { token: "0".repeat(64) });
  assert.equal((await guest("ask", { token: second.token })).status, 200, "the good one still works"); assert.ok(await login("tailnet"), "and so does your own login");
  assert.equal((await guest("ask", { token: second.token }, { origin: "https://evil.test" })).status, 403); assert.equal((await guest("ask", { token: "x".repeat(30_000) })).status, 413);
  assert.equal((await send("funnel", "POST", "/api/invite/cancel", { body: {}, cookie: me })).status, 200, "you can cancel when you are out"); await refused("cancelled", { token: second.token }); assert.equal((await list(me)).invite, null);
  assert.equal((await send("tailnet", "POST", "/api/invite/cancel", { body: {}, cookie: me })).status, 409, "nothing to cancel");
});

test("who can make a link", async () => {
  const me = await login("tailnet"), home = await login("home");
  assert.equal((await send("tailnet", "POST", "/api/invite/new", { body: { name: "A" } })).status, 401); assert.equal((await send("funnel", "POST", "/api/invite/new", { body: { name: "A" }, cookie: me })).status, 403); assert.equal((await send("tailnet", "POST", "/api/invite/cancel", { body: {} })).status, 401);
  assert.equal((await send("home", "POST", "/api/invite/new", { body: { name: "A" }, cookie: home })).status, 409, "no https"); for (const name of ["", "  ", "x".repeat(41), 5, undefined]) assert.equal((await invite(me, name === undefined ? null : name)).status, 400, String(name));
  // A thief who made a link with your device: it ends when you log that device out.
  const thief = await login("tailnet"), left = await invite(thief); assert.equal((await guest("ask", { token: left.token })).status, 200);
  assert.equal((await send("tailnet", "POST", "/api/logout-others", { body: {}, cookie: me })).status, 200); assert.equal((await guest("ask", { token: left.token })).status, 403);
});

test("only one passkey for each link, also at the same moment, and a bad answer does not use it up", async () => {
  const me = await login("tailnet"), before = (await list(me)).passkeys.length, { token } = await invite(me), question = async (t = token) => (await guest("ask", { token: t })).data.challenge as string;
  const weak = new Phone(); weak.flags = 1;
  const bad: Record<string, unknown> = { "no face, finger or PIN": weak.add(await question()), "another site": new Phone().add(await question(), "evil.test"), "a question of its own": new Phone().add(b64(randomBytes(56))), "a question to log in": new Phone().add(await ask()), "a question of your own Add": new Phone().add((await send("tailnet", "POST", "/api/passkeys/new", { body: {}, cookie: me })).data.challenge), nothing: undefined, odd: { id: 1 } };
  for (const [what, answer] of Object.entries(bad)) assert.equal((await guest("add", { token, answer })).status, 400, what);
  assert.equal((await send("tailnet", "POST", "/api/passkeys/add", { body: { answer: new Phone().add(await question()) }, cookie: me })).status, 400, "and the question of a link is good for nothing else");
  const all = await Promise.all(Array.from({ length: 6 }, async () => new Phone().add(await question()))); assert.deepEqual((await Promise.all(all.map((answer) => guest("add", { token, answer })))).map((r) => r.status).sort(), [200, 403, 403, 403, 403, 403], "6 devices, each with its own question");
  assert.equal((await list(me)).passkeys.length, before + 1);
  const old = await invite(me), late = new Phone().add(await question(old.token)), next = await invite(me); assert.equal((await guest("add", { token: next.token, answer: late })).status, 400, "the question of another link");
});

test("a link ends after 10 minutes, in the middle too, and with the login that made it", async () => {
  const site = { name: HOST, origin: `https://${HOST}` }, t = Date.now(), MINUTE = 60_000, { login: me } = startLogin({ name: "a", https: true }, t), { token } = newInvite(site, "Anna", me.id, t), dead = { status: 403, message: NO_LINK };
  const at = async (when: number) => ((await askInvite(site, token, when)) as { challenge: string }).challenge, last = await at(t + 9 * MINUTE);
  assert.equal(shownInvite(t + 9 * MINUTE)!.left, MINUTE);
  // The question is good for 5 minutes, but the link has only 1 left.
  const clock = [t + 9 * MINUTE + 50_000, t + 9 * MINUTE + 50_000, t + 10 * MINUTE]; await assert.rejects(useInvite(site, token, new Phone().add(last), () => clock.shift()!), dead, "too old while the passkey was looked at"); assert.equal(clock.length, 0);
  assert.equal(shownInvite(t + 10 * MINUTE), null); await assert.rejects(askInvite(site, token, t + 10 * MINUTE), dead);
  const two = newInvite(site, "Bo", me.id), answer = new Phone().add(((await askInvite(site, two.token)) as { challenge: string }).challenge), busy = useInvite(site, two.token, answer);
  cancelInvite(); await assert.rejects(busy, dead, "cancelled while the passkey was looked at");
  const three = newInvite(site, "Cy", me.id); endLogins((l) => l.id === me.id); await assert.rejects(askInvite(site, three.token), dead); assert.throws(() => cancelInvite(), { status: 409 });
});

test("a full disk does not use a link up, and there are never more than 20 passkeys", async () => {
  const dir = process.env.DASHBOARD_STATE_DIR!, site = { name: HOST, origin: `https://${HOST}` }, { login: me } = startLogin({ name: "a", https: true });
  for (const k of [...passkeys()]) removePasskey(k.id);
  const { token } = newInvite(site, "Anna", me.id), add = async () => useInvite(site, token, new Phone().add(((await askInvite(site, token)) as { challenge: string }).challenge));
  const empty = fill(dir); try { await assert.rejects(add()); } finally { empty(); }
  assert.equal(passkeys().length, 0); assert.equal(await add(), "Anna"); assert.deepEqual([passkeys().length, passkeys()[0].invited], [1, true]);
  const own = async () => new Phone().add(((await askNew(site)) as { challenge: string }).challenge); while (passkeys().length < 18) await addPasskey(site, await own(), "x");
  // All of them asked while there was room.
  const link = newInvite(site, "Bo", me.id), late = new Phone().add(((await askInvite(site, link.token)) as { challenge: string }).challenge), waiting = [await own(), await own(), await own()];
  const done = await Promise.allSettled(waiting.map((a) => addPasskey(site, a, "y"))); assert.deepEqual(done.map((d) => d.status).sort(), ["fulfilled", "fulfilled", "rejected"]); assert.equal(passkeys().length, 20);
  await assert.rejects(useInvite(site, link.token, late), { status: 409 }); assert.throws(() => newInvite(site, "Cy", me.id), { status: 409 });
  removePasskey(passkeys()[0].id); assert.equal(await useInvite(site, link.token, new Phone().add(((await askInvite(site, link.token)) as { challenge: string }).challenge)), "Bo", "with room again the same link works");
});

test("an invite that is used rings every device, also one with every choice off, and one that fails stops no other", async () => {
  const curve = createECDH("prime256v1"), device = (n: number) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: b64(curve.generateKeys()), auth: b64(randomBytes(16)) }, done: false, usage: false, server: false, mute: [] }), called: string[] = [];
  addDevice(device(1)); addDevice(device(2));
  const net = mock.method(https, "request", (to: { path: string }) => { called.push(to.path); throw new Error("no network"); });
  try { await tellInvited("Anna"); } finally { net.mock.restore(); for (const n of [1, 2]) removeDevice(device(n).endpoint); }
  assert.deepEqual(called.sort(), ["/1", "/1", "/1", "/2", "/2", "/2"], "three tries for each");
});

test("a device of your own comes in with one scan, and the page that waits sees it", async () => {
  const home = await login("home"), make = () => send("home", "POST", "/api/phone/new", { body: {}, cookie: home }), look = async () => (await send("home", "GET", "/api/phone", { cookie: home })).data, tokenOf = (r: { data: any }) => r.data.link.split("/#/phone/")[1];
  assert.equal((await look()).newer, "", "no newer version is known, and the page is told so");
  tailscale.put(null); assert.equal((await make()).status, 409, "no address yet"); tailscale.put(tailscaleSays(), serving(3000)); assert.equal((await make()).status, 409, "the address shows another program");
  // You press the button at http://127.0.0.1, and the link is for the https address.
  tailscale.put(tailscaleSays(), serving(port, true)); const made = await make(); assert.equal(made.status, 200); assert.match(made.data.link, /^https:\/\/box\.example\.ts\.net\/#\/phone\/[0-9a-f]{64}$/);
  assert.ok(!readFileSync(join(state, "phone-link.json"), "utf8").includes(tokenOf(made)), "the disk has only the hash");
  await new Promise((done) => setTimeout(done, 2_100)); const waits = await look(); assert.deepEqual([waits.tailscale.way, waits.tailscale.address, waits.link.made, waits.came], ["public", `https://${HOST}`, made.data.made, null]); assert.ok(waits.link.left > 590_000); assert.equal(waits.tailscale.command, undefined, "no paths"); assert.equal(waits.tailscale.config, undefined, "and nothing of other programs");
  // The phone, from the open internet.
  const phone = new Phone(), at = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1" }, asks = async (token = tokenOf(made)) => send("funnel", "POST", "/api/phone/ask", { body: { token } });
  const add = (answer: unknown, token = tokenOf(made)) => send("funnel", "POST", "/api/phone/add", { body: { token, answer }, ...at });
  assert.equal((await asks("a".repeat(64))).status, 403); assert.equal((await add(phone.add(await ask()))).status, 400, "the answer to another question");
  const question = (await asks()).data; assert.deepEqual([question.rp.id, question.user.name], [HOST, "Hwee"]);
  const answer = phone.add(question.challenge), came = await add(answer); assert.equal(came.status, 200); assert.match(came.cookie, /^__Host-hwee=/, "one look at your face is enough: it is logged in");
  assert.equal((await add(answer)).status, 403, "once"); assert.equal((await asks()).status, 403);
  const seen = await look(); assert.ok(seen.came.at >= made.data.made && seen.came.at <= seen.now); assert.deepEqual([seen.link.left, seen.came.name, seen.came.app, seen.came.hears], [0, "iPhone, Safari", false, ""]); const mine = (await send("funnel", "GET", "/api/logins", { cookie: came.cookie })).data;
  const key = mine.passkeys.find((k: any) => k.name === "iPhone, Safari"); assert.ok(key.used && !key.invited); assert.equal(mine.logins.find((l: any) => l.here).key, "iPhone, Safari");
  // The app on the Home Screen has its own login, with the same passkey.
  const app = await send("funnel", "POST", "/api/passkey/login", { body: { answer: phone.use(await ask()) }, "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" }); assert.equal(app.status, 200); assert.equal((await look()).came.app, true);
  assert.equal((await send("home", "POST", "/api/push/test", { body: { login: "nobody" }, cookie: home })).status, 409);
  // It has a passkey already, so its browser makes no second one: the login uses the link up.
  const again = await make(); const use = await send("funnel", "POST", "/api/passkey/login", { body: { answer: phone.use(await ask()), token: tokenOf(again) }, ...at }); assert.equal(use.status, 200); assert.ok((await look()).came.at > seen.came.at); assert.equal((await asks(tokenOf(again))).status, 403);
  const third = await make(); assert.equal((await send("funnel", "POST", "/api/phone/cancel", { body: {}, cookie: came.cookie })).status, 200, "you can end it from everywhere"); assert.equal((await asks(tokenOf(third))).status, 403);
  // An invite link for another person and this one do not touch each other.
  const guest = await send("tailnet", "POST", "/api/invite/new", { body: { name: "Bo" }, cookie: await login("tailnet") }); const fourth = await make(), guestToken = guest.data.link.split("/invite/")[1];
  assert.equal((await send("funnel", "POST", "/api/invite/ask", { body: { token: guestToken } })).status, 200); assert.equal((await asks(guestToken)).status, 403); assert.equal((await send("funnel", "POST", "/api/invite/ask", { body: { token: tokenOf(fourth) } })).status, 403);
  await send("home", "POST", "/api/phone/cancel", { body: {}, cookie: home });
});

/* ---------- what the check of 1.24.0 found ---------- */
const lines = (way: Way) => Object.entries(HEADERS[way]).map(([n, v]) => `${n}: ${v}`);
test("a name that a page of another site could own gets no answer, and a name of your own does", async () => {
  for (const name of ["127.0.0.1:5197", "[::1]:5197", "10.0.0.1", "localhost:5197", "app.localhost", "box", "box:5197", "Box.Example.ts.net", "box.example.ts.net.", "box.example.ts.net:8443", "nas.local", "nas.lan:5197", "nas.home", "pc.corp", "nas.home.arpa", "nas.internal"]) assert.ok(isKnown(name), name);
  for (const name of ["evil.example", "evil.example:5197", "ts.net.evil.example", "evilts.net", "nas.home.evil.example", "fritz.box", "127.0.0.1.evil.example", "localhost.evil.example", "a@box.example.ts.net", "box.example.ts.net/x", "", " ", "a b"]) assert.ok(!isKnown(name), name || "(empty)");
  assert.ok(isKnown(undefined), "HTTP 1.0 has no Host, and no browser speaks it"); assert.ok(isKnown("my.example.com", ["my.example.com"])); assert.equal(nameOf("[::1]:80"), "::1");
  const evil = { host: `evil.example:${port}` }, page = await send("home", "GET", "/", evil), asked = await send("home", "GET", "/api/login", evil);
  assert.equal(page.status, 403); assert.match(page.data, /does not know the address "evil\.example"[^]*hosts/); assert.equal(asked.status, 403); assert.match(asked.data.error, /does not know the address/);
  assert.equal((await send("home", "GET", "/api/login", { host: `<script>:${port}` })).status, 403);
  // The page of that site sends its own name as Origin, so the look at the origin alone lets it through.
  for (let i = 0; i < 7; i++) assert.equal((await send("home", "POST", "/api/login", { body: { password: "wrong" }, ...evil, origin: `http://evil.example:${port}` })).status, 403);
  assert.ok(await login("home"), "and its tries did not count");
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `box:${port}`, HOST]) assert.equal((await send("home", "GET", "/api/login", { host })).status, 200, host);
  // A proxy of your own has a name that Hwee cannot know. One line in a file, and no restart.
  assert.equal((await send("home", "GET", "/api/login", { host: "hwee.my.example" })).status, 403);
  writeFileSync(join(state, "hosts"), "# my proxy\nHwee.My.Example\n"); assert.equal((await send("home", "GET", "/api/login", { host: "hwee.my.example" })).status, 200); assert.equal((await send("home", "GET", "/api/login", { host: "other.my.example" })).status, 403);
});

test("the device in use can log itself out, and the browser forgets the cookie", async () => {
  const me = await login("tailnet"), other = await login("tailnet"), out = await raw(["POST /api/logout HTTP/1.1", ...lines("tailnet"), `cookie: ${me}`, "content-type: application/json", "content-length: 2", "connection: close"], "{}");
  assert.match(out, /^HTTP\/1.1 200 /); assert.match(out, /set-cookie: __Host-hwee=; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0/i); assert.match(out, /set-cookie: hwee=; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0/i);
  assert.equal((await send("tailnet", "GET", "/api/logins", { cookie: me })).status, 401); assert.equal((await send("tailnet", "GET", "/api/logins", { cookie: other })).status, 200, "the other device stays");
  assert.equal((await send("tailnet", "POST", "/api/logout", { body: {}, cookie: me })).status, 401, "a second time is nothing");
  assert.equal((await send("tailnet", "POST", "/api/logout", { body: {}, cookie: other, origin: "https://evil.example" })).status, 403, "a page of another site cannot log you out");
});

test("no answer tells the browser to use only HTTPS for the name, because that would count for every port of it", async () => {
  const head = (way: Way) => raw(["GET /api/login HTTP/1.1", ...(way === "home" ? [`host: 127.0.0.1:${port}`] : lines(way)), "connection: close"]);
  for (const way of ["tailnet", "funnel", "home"] as Way[]) { const text = await head(way); assert.match(text, /^HTTP\/1.1 200 /, way); assert.doesNotMatch(text, /strict-transport-security/i, way); }
});

test("a sender without a login who holds the line open is cut after 10 seconds", { timeout: 60_000 }, async () => {
  const start = Date.now(), took = (answer: Promise<string>) => answer.then((text) => ({ text, after: Date.now() - start }));
  // Senders who go away early, or send far too much: the server must still be there when their time is over.
  for (const gone of [`{"token":"${"a".repeat(700_000)}"}`, "{"]) { const s = connect(port, "127.0.0.1", () => { s.write(`POST /api/phone/ask HTTP/1.1\r\n${lines("funnel").join("\r\n")}\r\ncontent-type: application/json\r\ncontent-length: 800000\r\n\r\n${gone}`); if (gone === "{") s.destroy(); }); s.on("error", () => {}).resume(); }
  const [body, head, mine] = await Promise.all([
    took(raw(["POST /api/phone/ask HTTP/1.1", ...lines("funnel"), "content-type: application/json", "content-length: 100"], "{")),
    took(raw(["GET /api/login HTTP/1.1", ...lines("funnel"), "connection: close"])),
    login("tailnet").then(async (cookie) => { const held = raw(["POST /api/logout-others HTTP/1.1", ...lines("tailnet"), `cookie: ${cookie}`, "content-type: application/json", "content-length: 2"]); return Promise.race([held, new Promise<string>((done) => setTimeout(done, 12_000, "still open").unref())]); }),
  ]);
  assert.ok(body.after > 9_000 && body.after < 25_000, `a body that never ends: cut after ${body.after} ms`); assert.doesNotMatch(body.text, /set-cookie/i);
  assert.match(head.text, /^HTTP\/1.1 200 /, "a whole request is answered as always");
  assert.equal(mine, "still open", "a device that is logged in can send as slowly as its network is");
  assert.equal((await send("funnel", "GET", "/api/login")).status, 200, "and the server lives");
});

test("headers that never end are cut too", { timeout: 60_000 }, async () => {
  const start = Date.now(), text = await new Promise<string>((done, fail) => { let t = ""; const s = connect(port, "127.0.0.1", () => s.write("GET /api/login HTTP/1.1\r\nhost: box\r\n")); s.setEncoding("utf8").on("data", (d) => { t += d; }).on("close", () => done(t)).on("error", fail); });
  const after = Date.now() - start; assert.ok(after > 9_000 && after < 35_000, `cut after ${after} ms`); assert.doesNotMatch(text, / 200 /);
});

test("each device has its own count of wrong passwords, and a Funnel that hides who comes closes the password", async () => {
  const from = (n: number) => ({ "x-forwarded-for": `10.0.0.${n}` }), tries = (n: number, password = "wrong") => send("tailnet", "POST", "/api/login", { body: { password }, ...from(n) });
  assert.equal(sourceOf("10.0.0.5", "10.0.0.1", from(9)), "10.0.0.5", "a device that comes straight to the port cannot give another name");
  assert.equal(sourceOf("::ffff:127.0.0.1", "127.0.0.1", from(9)), "10.0.0.9", "a proxy on this computer says for whom it asks");
  assert.equal(sourceOf("10.0.0.1", "10.0.0.1", { "x-forwarded-for": "8.8.8.8, 10.0.0.9" }), "10.0.0.9", "its last word"); assert.equal(sourceOf("127.0.0.1", "127.0.0.1", { "x-forwarded-for": "nonsense" }), "127.0.0.1"); assert.equal(sourceOf("::1", "::1", {}), "::1");
  // The Funnel that hides who comes: a stranger would look like you at home.
  const cookie = await login("home"), hidden = { TCP: { 443: { TCPForward: `127.0.0.1:${port}` } }, AllowFunnel: { [`${HOST}:443`]: true } }, later = () => new Promise((done) => setTimeout(done, 2_100));
  tailscale.put(tailscaleSays(), hidden); await later();
  const closed = await send("home", "POST", "/api/login", { body: { password: PASSWORD } }); assert.deepEqual([closed.status, closed.cookie], [403, ""]); assert.match(closed.data.error, /plain TCP[^]*sudo tailscale funnel reset/);
  assert.equal((await send("home", "POST", "/api/password", { body: { now: PASSWORD, next: "another-one-1" }, cookie })).status, 403); assert.equal((await send("home", "GET", "/api/logins", { cookie })).status, 200, "who is logged in stays in");
  for (let i = 0; i < 7; i++) assert.equal((await send("home", "POST", "/api/login", { body: { password: "wrong" } })).status, 403, "and no try counts");
  tailscale.put(null); await later(); assert.ok(await login("home"), "a Tailscale that says nothing closes nothing");
  // One device guesses. Only that one waits.
  for (let i = 0; i < 5; i++) assert.equal((await tries(1, i ? "wrong" : (null as any))).status, 401);
  assert.equal((await tries(1, PASSWORD)).status, 429); assert.equal((await tries(2, PASSWORD)).status, 200, "your own device still comes in"); assert.ok(await login("home"));
  // Many devices guess, or one that comes from many addresses: 20 wrong tries in all, and then nobody tries.
  for (const n of [3, 4, 5]) for (let i = 0; i < 5; i++) assert.equal((await tries(n)).status, 401);
  for (const way of [tries(2, PASSWORD), tries(6, PASSWORD), send("home", "POST", "/api/login", { body: { password: PASSWORD } })]) assert.equal((await way).status, 429);
  assert.equal((await send("home", "GET", "/api/logins", { cookie })).status, 200);
});
