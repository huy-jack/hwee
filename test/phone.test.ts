import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import decodeQR from "qr/decode.js";
import { readFileSync, renameSync } from "node:fs";
import { join, WINDOWS } from "../src/path.ts";
import { mock, test } from "node:test";
import { fakeTailscale, serving, status } from "../scripts/fake-tailscale.ts";
import type { Serve } from "../src/gate.ts";
import type { Io, Want } from "../src/phone.ts";

const fake = fakeTailscale(); process.env.DASHBOARD_TAILSCALE = fake.command; // before the next line reads it
const { addressOf, askTailscale, freePort, funnelNow, lookOf } = await import("../src/tailscale.ts"), { codeLines, setUpPhone } = await import("../src/phone.ts"), links = await import("../src/phone-link.ts");
const { startLogin, endLogins } = await import("../src/logins.ts"), { tellEnds, hearing, deviceOf, addDevice } = await import("../src/push.ts");
const NAME = "box.example.ts.net", DAY = 86_400_000;

test("the address of Hwee, out of what Tailscale serves", () => {
  const of = (config: Serve) => addressOf(config, NAME, 5197);
  assert.deepEqual(of({}), { way: "off", address: "" }); assert.deepEqual(of(serving(5197)), { way: "private", address: `https://${NAME}` });
  assert.deepEqual(of(serving(5197, true)), { way: "public", address: `https://${NAME}` }); assert.deepEqual(of(serving(5197, false, 8443)), { way: "private", address: `https://${NAME}:8443` });
  assert.deepEqual(of(serving(3000)), { way: "off", address: "" }, "another program"); assert.deepEqual(of(serving(15197)), { way: "off", address: "" });
  assert.equal(of({ Web: { [`${NAME}:443`]: { Handlers: { "/hwee": { Proxy: "http://127.0.0.1:5197" } } } } }).way, "off", "Hwee works only at the top of an address");
  assert.equal(of({ Foreground: { a: serving(5197) } }).way, "private", "one that runs in a terminal");
  const both = { TCP: {}, Web: { ...serving(5197).Web, ...serving(5197, true, 8443).Web }, AllowFunnel: { [`${NAME}:8443`]: true } }; assert.deepEqual(of(both), { way: "public", address: `https://${NAME}:8443` }, "nobody overlooks the public one");
  assert.equal(of({ TCP: { 443: { TCPForward: "127.0.0.1:5197" } }, AllowFunnel: { [`${NAME}:443`]: true } }).way, "raw");
});

test("another program keeps its address", () => {
  const free = (config: Serve) => freePort(config, NAME, 5197);
  assert.equal(free({}), 443); assert.equal(free(serving(5197)), 443); assert.equal(free(serving(3000)), 8443); assert.equal(free(serving(5197, false, 8443)), 8443, "where Hwee is already");
  assert.equal(free({ TCP: { 443: { TCPForward: "127.0.0.1:22" } } }), 8443);
  assert.equal(free({ Web: { [`${NAME}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:5197" }, "/photos": { Proxy: "http://127.0.0.1:3000" } } } } }), 8443, "Funnel would show the photos to the internet");
  assert.equal(free({ Web: { [`${NAME}:443`]: { Handlers: { "/": { Path: "/srv" } as object } } } }), 8443, "a folder"); assert.equal(free({ Foreground: { a: serving(3000) } }), 8443);
  assert.equal(free({ TCP: { 443: { TCPForward: "a:1" }, 8443: { TCPForward: "a:1" }, 10000: { TCPForward: "a:1" } } }), null);
});

test("what Tailscale says about this computer, also with fields that are not there", () => {
  const ends = "2027-04-28T03:05:11Z", look = lookOf("linux", status({ KeyExpiry: ends }), {}, 5197);
  assert.deepEqual([look.state, look.name, look.account, look.ends], ["on", NAME, "anna@example.com", Date.parse(ends)]); assert.deepEqual(look.peers, [{ id: "n2", name: "phone", os: "iOS" }], "not the devices of other people");
  const tagged = lookOf("linux", status({ Tags: ["tag:box"] }), {}, 5197); assert.deepEqual([tagged.account, tagged.network], ["", "example.com"], "with a tag it belongs to the network, and no phone can log in as that");
  assert.equal(lookOf("linux", status({ KeyExpiry: "0001-01-01T00:00:00Z" }), {}, 5197).ends, null, "never"); assert.equal(lookOf("linux", status(), {}, 5197).ends, null);
  for (const [says, state] of [["NeedsLogin", "login"], ["Stopped", "stopped"], ["NeedsMachineAuth", "approve"], ["something new", "silent"]]) assert.equal(lookOf("linux", { BackendState: says }, {}, 5197).state, state, says);
  assert.equal(lookOf("linux", {}, {}, 5197).state, "silent");
});

test("the program is asked only to read, and several questions share one answer", async () => {
  fake.put(status(), serving(5197, true)); const before = fake.asked().length === 1 && !fake.asked()[0] ? 0 : fake.asked().length;
  const [a, b] = await Promise.all([askTailscale(5197, { fresh: true }), askTailscale(5197)]); assert.equal(a, b); assert.equal(await funnelNow(5197), "web");
  assert.deepEqual(fake.asked().slice(before), ["status --json", "serve status --json"]);
  fake.put(null); assert.equal((await askTailscale(5197, { fresh: true })).state, "silent"); assert.equal(await funnelNow(5197), null, "not known is not off");
});

test("an answer that failed, or that never comes, is not kept", async () => {
  let ahead = 0; const real = Date.now, clock = mock.method(Date, "now", () => real() + ahead);
  try {
    fake.put(null); assert.equal((await askTailscale(5197, { fresh: true })).state, "silent");
    fake.put(status()); ahead += 2_100; assert.equal((await askTailscale(5197)).state, "on");
    const first = askTailscale(5197, { fresh: true }); ahead += 15_000; assert.equal(askTailscale(5197), first, "it still runs"); ahead += 8_000;
    const next = askTailscale(5197); assert.notEqual(next, first); await Promise.all([first, next]);
  } finally { clock.mock.restore(); }
});

test("only a whole answer is sure: the program answered, and its settings were read", async () => {
  const sure = async () => { const t = await askTailscale(5197, { fresh: true }); return [t.state, t.way, t.sure]; };
  fake.put(status()); assert.deepEqual(await sure(), ["on", "off", true]); fake.put(status({}, "Stopped")); assert.deepEqual(await sure(), ["stopped", "off", true]);
  fake.put(status(), null); assert.deepEqual(await sure(), ["on", "off", false], "it did not say what it serves");
  fake.put(null); assert.deepEqual(await sure(), ["silent", "off", false]);
  const file = `${fake.command}${WINDOWS ? ".exe" : ""}`; renameSync(file, `${file}.away`);
  try { assert.deepEqual(await sure(), ["none", "off", true], "without the program there is no Funnel"); } finally { renameSync(`${file}.away`, file); }
});

/* ---------- hwee phone ---------- */
type Case = { want?: Want; answers?: [RegExp, string][]; /** What a program that changes something does. */ does?: (line: string) => void; came?: boolean };
/** Answers like a person: Enter for all other questions. */
async function phone({ want = "", answers = [], does = () => {}, came = true }: Case) {
  const said: string[] = [], ran: string[] = [], asked: string[] = []; let error = "";
  const io: Io = {
    say: (t = "") => void said.push(t), ok: (t) => void said.push(`ok ${t}`), bad: (t) => void said.push(`!! ${t}`),
    ask: async (q, normal) => { asked.push(q.trim()); return answers.find(([r]) => r.test(q))?.[1] ?? normal; },
    run: async (command, args) => { const line = [command, ...args].join(" ").replaceAll(fake.command, "tailscale"); ran.push(line); does(line); return true; },
    stop: (t) => new Error(t),
    wait: async () => { // the phone comes while the terminal waits
      const link = said.join("\n").match(/https:\/\/\S+\/#\/phone\/(\w+)/); if (!link) return;
      if (came) links.closeLink({ name: NAME, origin: link[0].split("/#")[0] }, link[1], "key", "iPhone Safari"); else links.endLink("terminal");
    },
  };
  await setUpPhone(5197, "http://127.0.0.1:5197", want, io).catch((e) => { error = e.message; });
  return { text: said.join("\n"), ran, asked, error };
}
const sudo = process.getuid?.() ? "sudo " : "";

test("hwee phone on a computer that has everything changes nothing", async () => {
  for (const open of [false, true]) {
    fake.put(status(), serving(5197, open)); const { ran, text, asked, error } = await phone({});
    assert.deepEqual([ran, error], [[], ""], "a public address stays public: a phone with only a passkey needs it"); assert.match(text, /ok iPhone, Safari is logged in/); assert.deepEqual(asked, open ? [] : ["Is it on your phone, and is it on?"], "no Tailscale app for the public one");
  }
});

test("hwee phone from nothing: it logs in, asks for the name, and makes the private address", async () => {
  fake.put({ BackendState: "NeedsLogin" });
  const { ran, asked, text, error } = await phone({ answers: [[/Is it on your phone/, "no"], [/iPhone or Android/, "android"]], does: (line) => { if (line.includes(" up ")) fake.put(status()); if (line.includes(" serve ")) fake.put(status(), serving(5197)); } });
  assert.equal(error, ""); assert.deepEqual(ran, [`${sudo}tailscale up --qr`, `${sudo}tailscale serve --bg http://127.0.0.1:5197`]);
  assert.deepEqual(asked, ["Is that name fine?", "Is it on your phone, and is it on?", "iPhone or Android?", "Press Enter when that is done."]); assert.match(text, /stands in a public list:\n {2}box\.example\.ts\.net/); assert.match(text, /play\.google\.com/); assert.match(text, /logged in with anna@example\.com/);
});

test("hwee phone changes nothing after a no", async () => {
  fake.put(status()); let r = await phone({ answers: [[/name fine/, "no"]] }); assert.deepEqual(r.ran, []); assert.match(r.error, /Nothing was changed\. Choose another name/);
  r = await phone({ want: "public" }); assert.deepEqual(r.ran, [], "for the internet, Enter is a no"); assert.match(r.error, /Nothing was changed/); assert.match(r.text, /more risk: a mistake in Hwee is then open to everybody\. Keep Hwee up to date\.\n {2}The private address is the one we recommend\.$/, "the risk is the last thing before the question");
  fake.put(status(), serving(5197, true)); r = await phone({ want: "private", answers: [[/private/, "no"]] }); assert.deepEqual(r.ran, []); assert.match(r.error, /Nothing was changed/);
  fake.put(status(), { TCP: { 443: { TCPForward: "127.0.0.1:5197" } }, AllowFunnel: { [`${NAME}:443`]: true } }); r = await phone({}); assert.deepEqual(r.ran, []); assert.match(r.error, /it takes no password/);
});

test("hwee phone: public, private again, and beside another program", async () => {
  fake.put(status()); let r = await phone({ want: "public", answers: [[/public address on/, "yes"]], does: () => fake.put(status(), serving(5197, true)) });
  assert.deepEqual(r.ran, [`${sudo}tailscale funnel --bg http://127.0.0.1:5197`]); assert.equal(r.error, ""); assert.match(r.text, /up to 10 minutes/);
  r = await phone({ want: "private", does: () => fake.put(status(), serving(5197)) }); assert.deepEqual(r.ran, [`${sudo}tailscale serve --bg http://127.0.0.1:5197`]); assert.match(r.text, /ok The private address is on/);
  fake.put(status(), serving(3000)); r = await phone({ does: () => fake.put(status(), { Web: { ...serving(3000).Web, ...serving(5197, false, 8443).Web } }) }); assert.deepEqual(r.ran, [`${sudo}tailscale serve --bg --https=8443 http://127.0.0.1:5197`]); assert.match(r.text, /https:\/\/box\.example\.ts\.net:8443\/#\/phone\//);
  fake.put(status()); r = await phone({}); assert.match(r.error, /did not turn the private address on/, "it looks, and does not believe the program");
});

test("hwee phone says when the login of Tailscale ends, and when a code is over", async () => {
  fake.put(status({ KeyExpiry: new Date(Date.now() + 3 * DAY).toISOString() }), serving(5197)); let r = await phone({}); assert.match(r.text, /!! In 3 days the Tailscale login of this computer ends/); assert.match(r.text, /Disable key expiry/);
  r = await phone({ came: false }); assert.match(r.text, /made a newer code/); assert.deepEqual(r.ran, []);
});

test("a camera can read the code in the terminal", () => {
  const link = `https://box.example.ts.net/#/phone/${"0123456789abcdef".repeat(4)}`, lines = codeLines(link).map((l) => l.replace(/\u001b\[[\d;]*m/g, "").slice(2)); assert.ok(lines[0].length < 78, `it fits in a terminal: ${lines[0].length}`);
  const size = 4, png = new PNG({ width: lines[0].length * size, height: lines.length * 2 * size });
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) { const row = Math.floor(y / size), sign = lines[row >> 1][Math.floor(x / size)], on = sign === "█" || sign === (row % 2 ? "▄" : "▀"); png.data.set([...Array(3).fill(on ? 0 : 255), 255], (y * png.width + x) * 4); }
  assert.equal(decodeQR(png), link);
});

/* ---------- the link ---------- */
test("the link for your own device ends with its time, its login, and a newer one", async () => {
  const site = { name: NAME, origin: `https://${NAME}` }, t = Date.now(), made = startLogin({ name: "a", https: false }, t).login, tokenOf = (l: string) => l.split("/phone/")[1];
  const asks = (token: unknown, now = t, at = site) => links.askLink(at, token, now).then(() => true, () => false);
  const first = tokenOf(links.newLink(site.origin, made.id, t).link); assert.ok(await asks(first)); assert.ok(!await asks(first, t + links.LINK_LASTS)); assert.ok(!await asks(first, t - 1)); assert.ok(!await asks(`${first.slice(1)}0`)); assert.ok(!await asks(undefined));
  assert.ok(!await asks(first, t, { name: NAME, origin: `https://${NAME}:8443` }), "only at its own address"); assert.equal(links.shownLink("page", t + links.LINK_LASTS)!.left, 0);
  const second = tokenOf(links.newLink(site.origin, made.id, t).link); assert.ok(!await asks(first), "a new one takes its place"); assert.ok(await asks(second));
  endLogins((l) => l.id === made.id); assert.ok(!await asks(second), "who took your device leaves no link behind");
  const third = tokenOf(links.newLink(site.origin, "", t).link); assert.ok(await asks(third)); const page = tokenOf(links.newLink(site.origin, startLogin({ name: "b", https: false }, t).login.id, t).link); assert.ok(await asks(third) && await asks(page), "the code of the page and the one of the terminal both work");
  links.closeLink(site, third, "k3", "", t + 5); assert.ok(!await asks(third)); assert.ok(await asks(page)); assert.deepEqual(links.lastCame(), { key: "k3", name: "Unknown device", at: t + 5 }); links.endLink(); assert.ok(!await asks(page)); assert.equal(links.shownLink("page", t), null);
});

test("a notification comes once before the login of Tailscale ends", async () => {
  const told = () => { try { return JSON.parse(readFileSync(join(process.env.DASHBOARD_STATE_DIR!, "told-tailscale.json"), "utf8")).ends; } catch { return 0; } }, now = Date.now();
  addDevice({ endpoint: "http://127.0.0.1:1/", login: "l1", keys: { p256dh: "x", auth: "x" }, done: false }); assert.ok(hearing().has("l1")); assert.equal(deviceOf("l1")?.endpoint, "http://127.0.0.1:1/"); assert.equal(deviceOf(""), undefined); assert.equal(deviceOf(undefined), undefined);
  await tellEnds(now + 8 * DAY, now, false); assert.equal(told(), 0, "too early"); await tellEnds(now + 3 * DAY, now, true); assert.equal(told(), 0, "quiet hours"); await tellEnds(null, now, false); assert.equal(told(), 0);
  await tellEnds(now + 3 * DAY, now, false); assert.equal(told(), now + 3 * DAY);
});
