import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { existsSync, lutimesSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname } from "node:os";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync, DISK } from "../scripts/temp.ts";
import { chromium } from "playwright-core";
import { Hold, SHUT } from "../src/hold.ts";
import { readBody } from "../src/http.ts";
import { SOCKET } from "../src/socket.ts";
import { DIR } from "../src/state.ts";

const SHARED = (process.env.PWTEST_SERVER_REGISTRY = mkdtempSync(join(tmpdir(), "dashboard-shared-")));
const { freshName, knownBrowser, OWN_NAME, ownServers, PROFILES, rememberBrowser } = await import("../src/own.ts");
const { clearLogins, closeBrowser, closeQuiet, deleteProfile, hasProfile, sweepProfiles } = await import("../src/tidy.ts");
const { isMissing, isShown, parseShared, sharedBrowsers, showScreen, touchScreen } = await import("../src/browser.ts");
void SHARED;

test("a test run never looks in your real profiles", () => assert.equal(PROFILES, join(DIR, "browsers")));

test("only the Playwright servers that share a profile get their own", () => {
  const npx = (args: string[], env?: Record<string, string>) => ({ type: "stdio" as const, command: "npx", args, ...(env ? { env } : {}) });
  const s = (name: string, config: any, status: any = "connected") => ({ name, config, status });
  const own = ownServers([
    s("plugin:playwright:playwright", npx(["@playwright/mcp@latest"], { TOKEN: "x" })), s("two", npx(["-y", "@playwright/mcp", "--browser", "firefox"]), "pending"),
    s("qa", npx(["@playwright/mcp@latest", "--isolated"])), s("mac", npx(["@playwright/mcp@latest", "--cdp-endpoint", "http://localhost:9222"])), s("mine", npx(["@playwright/mcp@latest", "--user-data-dir=/x"])),
    s("env", npx(["@playwright/mcp@latest"], { PLAYWRIGHT_MCP_ISOLATED: "1" })), s("off", npx(["@playwright/mcp@latest"]), "disabled"), s("other", npx(["@playwright/mcp-tools"])), s("web", { type: "http", url: "https://a.b" }), s("none", undefined),
  ], `${DISK}/p/dashboard-1`);
  assert.deepEqual(own, {
    "plugin:playwright:playwright": { type: "stdio", command: "npx", args: ["@playwright/mcp@latest", "--user-data-dir", `${DISK}/p/dashboard-1/plugin_playwright_playwright`], env: { TOKEN: "x" } },
    two: { type: "stdio", command: "npx", args: ["-y", "@playwright/mcp", "--browser", "firefox", "--user-data-dir", `${DISK}/p/dashboard-1/two`] },
  });
});

test("a session keeps its browser, and old notes go", () => {
  const name = freshName(), DAY = 86_400_000; assert.match(name, OWN_NAME);
  assert.equal(knownBrowser("a"), undefined); assert.equal(knownBrowser("constructor"), undefined);
  rememberBrowser("old", freshName(), false, Date.now() - 61 * DAY); rememberBrowser("a", name, true);
  assert.equal(knownBrowser("a")!.name, name); assert.equal(knownBrowser("a")!.open, true); assert.equal(knownBrowser("old"), undefined);
});

const DEAD = "4194303";
/** A profile whose newest file is `days` old. */
function profile(root: string, name: string, days: number, { lock = "", deep = days } = {}) {
  const dir = OWN_NAME.test(name) ? join(root, name, "plugin_playwright_playwright") : join(root, name), at = (d: number) => new Date(Date.now() - d * 86_400_000);
  mkdirSync(join(dir, "Default", "Network"), { recursive: true }); writeFileSync(join(dir, "Default", "Network", "Cookies"), "x");
  if (WINDOWS) { if (lock && lock !== DEAD) writeFileSync(join(dir, "lockfile"), ""); } // Windows deletes it when Chrome ends
  else if (lock) { symlinkSync(`${hostname()}-${lock}`, join(dir, "SingletonLock")); lutimesSync(join(dir, "SingletonLock"), at(days), at(days)); }
  utimesSync(join(dir, "Default", "Network", "Cookies"), at(deep), at(deep));
  for (const p of [join(dir, "Default", "Network"), join(dir, "Default"), dir, join(root, name)]) utimesSync(p, at(days), at(days));
}
test("only profiles that nobody used for 30 days are deleted, and nothing else", async () => {
  const root = mkdtempSync(join(tmpdir(), "profiles-")), outside = mkdtempSync(join(tmpdir(), "outside-"));
  const [old, open, young, locked] = [1, 2, 3, 4].map((n) => `dashboard-${String(n).repeat(18)}`);
  profile(root, old, 31, { lock: DEAD }); profile(root, open, 90); profile(root, young, 29); profile(root, locked, 90, { lock: String(process.pid) });
  profile(root, "mcp-chrome-aaaaaaa", 31); profile(root, "mcp-chrome-bbbbbbb", 90, { deep: 2 }); profile(root, "mcp-chrome-for-testing-ccccccc", 31); profile(root, "mcp-chrome-ddddddd", 90, { lock: "nonsense" });
  profile(root, "my-own-profile", 400); profile(root, "gone-dashboard-1", 0); writeFileSync(join(root, "mcp-chrome-eeeeeee"), "a file");
  profile(outside, "x", 400); symlinkSync(join(outside, "x"), join(root, "mcp-chrome-fffffff"));
  assert.deepEqual((await sweepProfiles(new Set([open]), root)).sort(), [old, "mcp-chrome-aaaaaaa", "mcp-chrome-for-testing-ccccccc"].sort());
  for (const stays of [open, young, locked, "mcp-chrome-bbbbbbb", "mcp-chrome-ddddddd", "my-own-profile", "mcp-chrome-eeeeeee", "mcp-chrome-fffffff"]) assert.ok(existsSync(join(root, stays)), `${stays} was deleted`);
  for (const goes of [old, "gone-dashboard-1", `gone-${old}`]) assert.ok(!existsSync(join(root, goes)), `${goes} is still there`);
  assert.ok(existsSync(join(outside, "x", "Default")));
  assert.deepEqual(await sweepProfiles(new Set(), join(root, "none")), []);
});
test("clearing deletes one profile, and never a link or another name", async () => {
  const root = mkdtempSync(join(tmpdir(), "profiles-")), outside = mkdtempSync(join(tmpdir(), "outside-")), [mine, link] = ["dashboard-" + "a".repeat(18), "dashboard-" + "b".repeat(18)];
  profile(root, mine, 0, { lock: "4194303" }); profile(root, "mcp-chrome-aaaaaaa", 0); profile(outside, "x", 0); symlinkSync(join(outside, "x"), join(root, link));
  for (const name of ["mcp-chrome-aaaaaaa", "../x", "", link]) { assert.equal(await hasProfile(name, root), false); await deleteProfile(name, root); }
  assert.ok(existsSync(join(root, "mcp-chrome-aaaaaaa")) && existsSync(join(outside, "x")) && await hasProfile(mine, root));
  await deleteProfile(mine, root); assert.equal(existsSync(join(root, mine)), false);
});

test("Chrome on your Mac is known as one that is never closed from here", async (t) => {
  let browser, joined;
  const at = join(SHARED, "p"), port = 20_000 + (process.pid % 20_000);
  try { browser = await chromium.launchPersistentContext(at, { args: [`--remote-debugging-port=${port}`] }); } catch { return t.skip("No Chromium for this Playwright on this computer."); }
  try {
    await browser.browser()!.bind("ours"); joined = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); await joined.bind("mac");
    assert.deepEqual((await sharedBrowsers(new Set(["ours", "mac"]))).map((b) => [b.name, b.remote]).sort(), [["mac", true], ["ours", false]]);
    assert.equal(parseShared(JSON.stringify({ title: "a", endpoint: "/x", playwrightLib: "/y", browser: { browserName: "chromium" } }))!.remote, true, "not sure means never closed");
  } finally { await joined?.close(); await browser.close(); }
});

test("a browser closes when you say so, or when nobody used it, and never while Claude works in it", async (t) => {
  const NAME = "dashboard-" + "c".repeat(18), log: any[] = []; let ready = true, used = 0;
  const host = createServer(async (req, res) => {
    if (req.url === "/live") return void res.end(JSON.stringify({ sessions: [{ id: "1", title: "One", browser: NAME, used }], moves: [] }));
    const b = await readBody(req); log.push([req.url, b.on ? (b.quiet === undefined ? "on" : "quiet") : b.gone ? "gone" : "off"]); assert.equal(b.name, NAME); res.end(JSON.stringify({ ready }));
  });
  await new Promise<void>((r) => host.listen(SOCKET, r));
  const dir = join(PROFILES, NAME, "plugin_playwright_playwright"), open = async () => { const c = await chromium.launchPersistentContext(dir); await c.browser()!.bind(NAME); return c.browser()!; }, isOpen = async () => (await sharedBrowsers(new Set([NAME]))).length === 1;
  let browser;
  try { browser = await open(); } catch { host.close(); return t.skip("No Chromium for this Playwright on this computer."); }
  try {
    assert.ok(await isOpen());
    ready = false; await assert.rejects(closeBrowser(NAME), /Claude works in the browser now/); assert.ok(await isOpen()); assert.deepEqual(log.at(-1), ["/shut", "off"]);
    // Used 10 minutes ago, not known, or refused by the session (you have control, or Claude waits for you).
    for (used of [Date.now() - 10 * 60_000, 0]) { log.length = 0; await closeQuiet(); assert.deepEqual(log, []); }
    used = Date.now() - 31 * 60_000; await closeQuiet(); assert.ok(await isOpen()); assert.deepEqual(log, [["/shut", "quiet"], ["/shut", "off"]]);
    ready = true; await closeQuiet(); assert.ok(!(await isOpen()) && !browser.isConnected()); assert.deepEqual(log.at(-1), ["/shut", "gone"]);
    log.length = 0; await closeQuiet(); assert.deepEqual(log, []); await assert.rejects(closeBrowser(NAME), /closed already/); assert.ok(await hasProfile(NAME), "the logins stay");
    browser = await open(); await clearLogins(NAME); assert.ok(!(await isOpen())); assert.equal(await hasProfile(NAME), false);
    // You have control in an open panel when it closes: the panel gives up its control, else Claude could not use the next browser.
    browser = await open(); const events: any[] = [];
    const front = createServer((_, res) => void showScreen(res, "s1", NAME)); await new Promise<void>((r) => front.listen(0, "127.0.0.1", r));
    const stop = new AbortController(), body = (await fetch(`http://127.0.0.1:${(front.address() as AddressInfo).port}`, { signal: stop.signal })).body!;
    void (async () => { let text = ""; const d = new TextDecoder(); for await (const c of body) { text += d.decode(c, { stream: true }); for (let i; (i = text.indexOf("\n\n")) >= 0; text = text.slice(i + 2)) if (text.startsWith("data: ")) events.push(JSON.parse(text.slice(6, i))); } })().catch(() => {});
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8_000; !ok(); await new Promise((r) => setTimeout(r, 40))) assert.ok(Date.now() < end, `Not in time: ${what}`); }, control = () => events.findLast((e) => e.type === "control")?.control;
    await until("the panel", () => events.some((e) => e.type === "tabs" && e.tabs.length)); assert.ok(isShown(NAME));
    log.length = 0; await closeQuiet(); assert.ok(await isOpen(), "a browser that you watch stays open"); assert.deepEqual(log, []);
    await touchScreen("s1", { view: events.find((e) => e.type === "open").view, control: true }); await until("control", () => control() === "you");
    await touchScreen("s1", { view: events.find((e) => e.type === "open").view, events: [{ t: "fit", width: 390, height: 700 }] });
    await closeBrowser(NAME); await until("control ends", () => control() === "claude"); await until("the guide", () => events.findLast((e) => e.type === "tabs").tabs.length === 0);
    assert.deepEqual(events.findLast((e) => e.type === "about"), { type: "about", logins: true, remote: false, others: [], hidden: false, mine: { chromes: [] } });
    // Claude's next browser has its own size, and not the one of your phone.
    browser = await open(); const next = browser.contexts()[0].pages()[0]; await until("the next browser", () => events.findLast((e) => e.type === "tabs").tabs.length === 1); await new Promise((r) => setTimeout(r, 500)); assert.equal(await next.evaluate(() => innerWidth), 1280);
    rememberBrowser("s1", NAME, true, Date.now() - 20_000); assert.ok(isMissing(NAME)); assert.equal(events.findLast((e) => e.type === "about").hidden, false, "it is there"); await browser.close();
    await until("it says that it cannot find it", () => events.findLast((e) => e.type === "about").hidden === true);
    rememberBrowser("s1", NAME, true); assert.equal(isMissing(NAME), false, "it starts"); rememberBrowser("s1", NAME, false, Date.now() - 20_000); assert.equal(isMissing(NAME), false, "Claude closed it"); assert.equal(isMissing("dashboard-none"), false);
    stop.abort(); front.closeAllConnections(); front.close();
    // One without a profile folder, as with --isolated.
    browser = await chromium.launch(); await browser.newContext(); await browser.bind(NAME); assert.ok(await isOpen()); await closeBrowser(NAME); assert.ok(!(await isOpen()) && !browser.isConnected());
  } finally { await browser.close(); host.closeAllConnections(); host.close(); }
});
test("while the dashboard closes a browser, Claude's steps wait", () => {
  const h = new Hold(), P = "mcp__plugin_playwright_playwright__browser_"; h.shut(0);
  for (const tool of ["navigate", "close"]) assert.equal(h.refuses(P + tool, {}, 1), SHUT);
  assert.equal(h.refuses("Bash", {}, 1), null); assert.equal(h.refuses(P + "navigate", {}, 60_000), null, "it ends by itself"); h.unshut(); assert.equal(h.refuses(P + "navigate", {}, 1), null);
  assert.equal(h.isTaken(1), false); h.take(0); assert.equal(h.isTaken(1), true); assert.equal(h.isTaken(1e9), true, "you did not give it back"); h.giveBack(); assert.equal(h.isTaken(1), false);
});
