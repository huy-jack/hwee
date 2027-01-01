import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { after, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { chromium } from "playwright-core";
import { readBody } from "../src/http.ts";
import { SOCKET } from "../src/socket.ts";
import type { ScreenEvent, Touch } from "../src/browser.ts";
import { HELD, Hold, HOLD_MS, LEFT, SENT } from "../src/hold.ts";

const DIR = (process.env.PWTEST_SERVER_REGISTRY = mkdtempSync(join(tmpdir(), "dashboard-shared-")));
const { parseShared, parseTouch, sharedBrowsers, showScreen, touchScreen, withBrowsers } = await import("../src/browser.ts");

test("only what the page sends is let through, and never an address of a file", () => {
  for (const good of [{ t: "seen" }, { t: "field" }, { t: "tab", id: 2 }, { t: "move", x: 1, y: 0 }, { t: "wheel", x: 1, y: 1, dx: 0, dy: -40 }, { t: "type", text: "pässword 1" }, { t: "key", key: "Control+a" }, { t: "key", key: "Shift+Tab" }, { t: "go", url: "https://a.b/?token=1" }, { t: "nav", to: "back" }, { t: "fit", width: 390, height: 700 }, { t: "own" }]) assert.deepEqual(parseTouch(good), good);
  for (const bad of [null, {}, { t: "run" }, { t: "tab", id: "2" }, { t: "move", x: -1, y: 0 }, { t: "move", x: NaN, y: 0 }, { t: "type", text: "" }, { t: "type", text: "a".repeat(5_001) }, { t: "key", key: "Meta+q" }, { t: "key", key: "Enter\n" }, { t: "go", url: "file:///etc/passwd" }, { t: "go", url: "javascript:alert(1)" }, { t: "nav", to: "home" }, { t: "fit", width: 0, height: 700 }, { t: "fit", width: 390 }, { t: "fit", width: 390.5, height: 700 }, { t: "fit", width: 9_000, height: 700 }]) assert.equal(parseTouch(bad), null, JSON.stringify(bad));
});

test("a browser file that is broken, or of a closed browser, shows nothing", async () => {
  assert.equal(parseShared("{"), null);
  assert.equal(parseShared(JSON.stringify({ title: "a", endpoint: "/x", playwrightLib: "/y", browser: { browserName: "netscape" } })), null);
  writeFileSync(join(DIR, "half"), '{"title":');
  writeFileSync(join(DIR, "closed"), JSON.stringify({ title: "dashboard-closed", endpoint: join(DIR, "none.sock"), playwrightLib: "/y", browser: { browserName: "chromium" } }));
  assert.deepEqual(await sharedBrowsers(new Set(["dashboard-closed"])), []);
  const [s] = await withBrowsers([{ id: "1", browser: "dashboard-closed" } as any]);
  assert.deepEqual(s, { id: "1" });
});

test("the second browser of a session is found too: Playwright gives it a number", async () => {
  const file = (title: string, endpoint: string) => JSON.stringify({ title, endpoint, playwrightLib: "/y", browser: { browserName: "chromium", userDataDir: "/z" } });
  const names = (title: string) => parseShared(file(title, "/x"))!.name;
  assert.equal(names("dashboard-ab (2)"), "dashboard-ab"); assert.equal(names("dashboard-ab (12)"), "dashboard-ab"); assert.equal(names("dashboard-ab"), "dashboard-ab");
  assert.equal(names("a (b)"), "a (b)", "only a number at the end");
  const at = WINDOWS ? `\\\\.\\pipe\\hwee-test-${process.pid}-second` : join(DIR, "second.sock"), open = createServer(); await listen(open, at);
  try {
    writeFileSync(join(DIR, "first"), file("dashboard-again", join(DIR, "none.sock"))); writeFileSync(join(DIR, "second"), file("dashboard-again (2)", at));
    assert.deepEqual((await sharedBrowsers(new Set(["dashboard-again"]))).map((b) => b.endpoint), [at]);
    assert.equal((await withBrowsers([{ id: "1", browser: "dashboard-again" } as any]))[0].browsing, true);
  } finally { open.closeAllConnections(); open.close(); }
});

test("while you have the browser Claude waits, and what you left open stays closed for it", () => {
  const h = new Hold(), P = "mcp__plugin_playwright_playwright__browser_", ask = (tool: string, now: number, input: object = {}) => h.refuses(P + tool, input, now);
  assert.equal(ask("network_request", 0, { index: 1 }), null);
  h.begin("a"); assert.equal(h.isFree([]), false); assert.equal(h.isFree(["a"]), true); h.end("a"); assert.equal(h.isFree([]), true);

  h.take(0);
  for (const tool of ["snapshot", "close", "navigate"]) assert.equal(ask(tool, HOLD_MS - 1), HELD);
  assert.equal(h.refuses("Bash", {}, 1), null); assert.equal(h.refuses("mcp__playwright-mac__browser_click", {}, 1), HELD);
  h.take(HOLD_MS - 1); assert.equal(ask("snapshot", HOLD_MS + 1), HELD); // the panel is still open

  // Nobody gave it back: another address is refused too, because the password can be in another tab.
  const late = 3 * HOLD_MS;
  for (const tool of ["snapshot", "navigate", "tabs", "evaluate", "take_screenshot"]) assert.equal(ask(tool, late), LEFT);
  assert.equal(ask("close", late), null);
  h.take(late); h.closed(late + 1); assert.equal(ask("snapshot", 2 * late), LEFT, "a close from before you took it changes nothing");

  // You come back and give it back. What a page sent stays closed until the browser closes.
  h.take(2 * late); h.giveBack(); assert.equal(ask("snapshot", 2 * late), null);
  for (const input of [{}, { part: "request-body" }, { part: "request-headers" }]) assert.equal(ask("network_request", 2 * late, input), SENT);
  assert.equal(ask("network_request", 2 * late, { part: "response-body" }), null); assert.equal(ask("network_requests", 2 * late), null);
  h.closed(2 * late); assert.equal(ask("network_request", 2 * late, { part: "request-body" }), null);
  h.take(0); h.closed(late); assert.equal(ask("snapshot", late), null, "Claude closed the browser and opens a new one");
});

const listen = (s: Server, where?: string) => new Promise<void>((r) => { if (where) s.listen(where, r); else s.listen(0, "127.0.0.1", r); });
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8_000; !(await ok()); await new Promise((r) => setTimeout(r, 40))) assert.ok(Date.now() < end, `Not in time: ${what}`); };

test("you see Claude's browser, log in there, and give it back", async (t) => {
  let browser;
  try { browser = await chromium.launch(); } catch { return t.skip("No Chromium for this Playwright on this computer."); }
  const NAME = "dashboard-test", held: boolean[] = []; let ready = false;
  const host = createServer(async (req, res) => { if (req.url === "/live") return void res.end(JSON.stringify({ sessions: [{ id: "s1", browser: NAME }], moves: [] })); const b = await readBody(req); held.push(b.on); assert.equal(b.name, NAME); res.end(JSON.stringify({ ready })); });
  await listen(host, SOCKET);
  const site = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(req.url === "/two" ? "<title>Second</title>code" : `<title>Login</title><body style="margin:0"><input id=u style="display:block;height:40px;width:300px"><input id=p type=password style="display:block;height:40px;width:300px"><button style="display:block;height:40px" onclick="document.title='in as '+u.value+'/'+p.value;p.value='';window.open('/two')">Go</button>`); });
  await listen(site);
  const front = createServer(async (req, res) => { try { if (req.method === "GET") await showScreen(res, "s1", NAME); else res.end(JSON.stringify(await touchScreen("s1", await readBody(req)))); } catch (e) { res.writeHead((e as any).status ?? 500).end(JSON.stringify({ error: (e as Error).message })); } });
  await listen(front);
  const base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`, stop = new AbortController();
  after(async () => { stop.abort(); await browser.close(); for (const s of [host, site, front]) { s.closeAllConnections(); s.close(); } });

  const context = await browser.newContext({ viewport: { width: 800, height: 600 } }), page = await context.newPage();
  await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  await browser.bind(NAME);
  assert.equal((await withBrowsers([{ id: "1", browser: NAME } as any]))[0].browsing, true);

  const panel = (stop: AbortController) => {
  const got: ScreenEvent[] = [], of = <T extends ScreenEvent["type"]>(type: T) => got.filter((e): e is Extract<ScreenEvent, { type: T }> => e.type === type);
  void (async () => { let text = ""; const d = new TextDecoder(); for await (const c of (await fetch(base, { signal: stop.signal })).body!) { text += d.decode(c, { stream: true }); for (let i; (i = text.indexOf("\n\n")) >= 0; text = text.slice(i + 2)) if (text.startsWith("data: ")) got.push(JSON.parse(text.slice(6, i))); } })().catch(() => {});
  const post = async (body: object) => { const r = await fetch(base, { method: "POST", body: JSON.stringify({ view: of("open")[0].view, ...body }) }); return { status: r.status, body: await r.json() as any }; };
  return { got, of, post, act: (...events: Touch[]) => post({ events }), control: () => of("control").at(-1)?.control };
  };
  const { got, of, post, act, control } = panel(stop);
  await until("a picture and the tabs", () => of("frame").length && of("tabs").length); // in any order
  assert.deepEqual([of("frame")[0].width, of("frame")[0].height, Buffer.from(of("frame")[0].data, "base64").subarray(0, 2).toString("hex")], [800, 600, "ffd8"]);
  assert.equal(of("tabs").at(-1)!.tabs[0].title, "Login");

  // Without control you only watch. And the next picture comes only after the page has seen this one.
  assert.equal((await act({ t: "type", text: "x" })).status, 409);
  await page.evaluate(() => { const n = document.body.appendChild(document.createElement("b")); setInterval(() => { n.textContent = String(Math.random()); }, 30); });
  await new Promise((r) => setTimeout(r, 800));
  const sent = of("frame").length; assert.ok(sent <= 4, `${sent} pictures without an answer`); // Playwright has a few on the way
  await act({ t: "seen" }); await until("the next picture", () => of("frame").length > sent);

  // Claude is in the middle of a step, so your control waits for it.
  await post({ control: true }); await until("waiting", () => control() === "wait"); assert.equal((await act({ t: "type", text: "x" })).status, 409);
  ready = true; await until("control", () => control() === "you");
  const click = (y: number) => [{ t: "down", x: 20, y, right: false, count: 1 }, { t: "up", x: 20, y, right: false, count: 1 }] as Touch[];
  // A phone asks after a tap if it needs its keyboard: for a field, also in a frame of another site, and not for a button.
  const field = async (...events: Touch[]) => { const had = of("field").length; await act(...events, { t: "field" }); await until("the answer", () => of("field").length > had); return of("field").at(-1)!.on; };
  assert.equal(await field(), false); assert.equal(await field(...click(20)), true); assert.equal(await field(...click(300)), false);
  await page.evaluate((src) => new Promise((done) => { const f = document.createElement("iframe"); f.id = "f"; f.style.cssText = "position:absolute;top:400px;left:0;border:0"; f.onload = done; f.src = src; document.body.append(f); }), `http://localhost:${(site.address() as AddressInfo).port}/`);
  assert.equal(await field(...click(420)), true); assert.equal(await field(...click(530)), false, "nothing to write in, in the frame"); await page.evaluate(() => document.querySelector("#f")!.remove());
  // A link: the page goes away while it is asked. The next page answers.
  const home = page.url(); await page.evaluate(() => { const a = document.createElement("a"); a.href = "/two"; a.textContent = "a link"; a.style.cssText = "position:absolute;top:500px;left:0;font-size:40px"; document.body.append(a); });
  await field(...click(20)); assert.equal(await field(...click(520)), false, "a link is no text field"); await until("the page of the link", async () => (await page.title()) === "Second"); await page.goto(home);
  await act(...click(20), { t: "type", text: "húy" }, { t: "key", key: "Tab" }, ...[..."S3cret!"].map((text): Touch => ({ t: "type", text })));
  await until("the password", async () => (await page.inputValue("#p")) === "S3cret!");
  assert.deepEqual((await post({ control: false })).body, { secret: true }); assert.equal(control(), "you"); assert.equal(held.at(-1), true);

  await act(...click(100));
  await until("the login", async () => (await page.title()) === "in as húy/S3cret!");
  await until("the new window shows", () => { const last = of("tabs").at(-1)!; return last.tabs.length === 2 && last.tabs.find((x) => x.id === last.shown)?.title === "Second"; });
  await context.pages()[1].close();
  await until("the first tab shows again", () => { const last = of("tabs").at(-1)!; return last.tabs.length === 1 && last.shown === last.tabs[0].id; });
  assert.deepEqual((await post({ control: false })).body, {}); await until("given back", () => control() === "claude" && held.at(-1) === false);
  assert.ok(!JSON.stringify(got.filter((e) => e.type !== "tabs")).includes("S3cret"), "what you type comes back nowhere");

  // A phone gives the page its own size while you have control. Claude always finds the size from before.
  const sizes = () => Promise.all(context.pages().map((p) => p.evaluate(() => `${innerWidth}x${innerHeight}`))), phone: Touch = { t: "fit", width: 390, height: 700 };
  const have = async (p: { post: (b: object) => unknown; control: () => unknown }) => { await p.post({ control: true }); await until("control", () => p.control() === "you"); };
  assert.equal((await act(phone)).status, 409, "not without control");
  await have({ post, control }); await act(phone); await until("the size of the phone", async () => (await sizes())[0] === "390x700"); await until("its picture, also of a page that stands still", async () => { await act({ t: "seen" }); return of("frame").at(-1)!.width === 390; });
  await act({ t: "own" }); await until("as on a computer", async () => { await act({ t: "seen" }); return (await sizes())[0] === "800x600" && of("frame").at(-1)!.width === 800; }); await act(phone);
  await page.evaluate(() => { window.open("/two"); }); await until("the new window gets it too", async () => (await sizes()).join() === "390x700,390x700");
  // The browser of Playwright's MCP server is one without a size of its own.
  const bare = await (await browser.newContext({ viewport: null })).newPage(), bareSize = () => bare.evaluate(() => `${innerWidth}x${innerHeight}`), before = await bareSize(); await bare.setContent("<title>Bare</title>still");
  const bareTab = () => of("tabs").at(-1)!.tabs.find((x) => x.title === "Bare"); await until("the page without a size", bareTab); await act({ t: "tab", id: bareTab()!.id });
  await until("it gets the size of the phone", async () => { await act({ t: "seen" }); return (await bareSize()) === "390x700" && of("frame").at(-1)!.width === 390; }); assert.notEqual(before, "390x700");
  const later = new AbortController(), second = panel(later); await until("a second panel", () => second.of("tabs").at(-1)?.tabs.length); await have(second);
  assert.equal((await second.act(phone)).status, 409, "a second device would note the wrong size"); await second.post({ control: false }); later.abort();
  await post({ control: false }); assert.equal((await sizes()).join(), "800x600,800x600", "before Claude can look"); assert.equal(await bareSize(), before); await bare.context().close(); await context.pages()[1].close();
  await have({ post, control }); await act(phone); await until("the size again", async () => (await sizes())[0] === "390x700");

  // Closing the panel leaves the browser as it is, also when the connection breaks while you have control.
  stop.abort(); await until("the own size", async () => (await sizes())[0] === "800x600"); await new Promise((r) => setTimeout(r, 400));
  assert.ok(browser.isConnected()); assert.equal(context.pages().length, 1); assert.equal(await page.evaluate(() => 1 + 1), 2);
});
