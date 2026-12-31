/**
 * The extension in a real Chromium, with a real Hwee: connect, stop, turn on, a restart of Hwee, remove.
 *   node page-check/extension.ts [--out=folder for the pictures] [--old: the extension is an old version, so it says that there is a new one]
 */
import "../scripts/fresh-state.ts";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { fakeTailscale } from "../scripts/fake-tailscale.ts";
import { hashPassword } from "../src/login.ts";

const ROOT = join(import.meta.dirname, ".."), out = process.argv.find((a) => a.startsWith("--out="))?.slice(6), dir = mkdtempSync(join(tmpdir(), "hwee-extension-")), ext = join(dir, "extension"), PASSWORD = "test-only-1";
if (out) mkdirSync(out, { recursive: true });
execFileSync(process.execPath, [join(ROOT, "scripts/extension.ts"), ext]);
const old = process.argv.includes("--old"), card = join(ext, "manifest.json");
if (old) writeFileSync(card, JSON.stringify({ ...JSON.parse(readFileSync(card, "utf8")), version: "1.0.0" }));
const port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
let server: ChildProcess, faults = 0;
const start = () => new Promise<void>((done, fail) => {
  server = spawn(process.execPath, [join(ROOT, "server.ts")], { env: { ...process.env, HOME: dir, DASHBOARD_STATE_DIR: join(dir, "state"), DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_TAILSCALE: fakeTailscale().command }, stdio: ["ignore", "pipe", "ignore"] });
  server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`)));
});
const stop = () => new Promise<void>((done) => { server.removeAllListeners("exit"); server.once("exit", () => done()); server.kill("SIGTERM"); });
const check = (is: boolean, what: string) => { console.log(`${is ? "ok   " : "FAULT"} ${what}`); if (!is) faults++; };
/** Does it say this, soon? */
const says = async (page: Page, at: string, text: string, what: string, ms = 8_000) => { const from = Date.now(); let is = true; await page.locator(at).filter({ hasText: text }).first().waitFor({ timeout: ms }).catch(() => { is = false; }); check(is, `${what} (${Date.now() - from} ms)`); if (!is) console.log(`      it says: ${await page.locator(at).first().innerText().catch(() => "nothing")}`); };
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: join(out, `${name}.png`) }); };

mkdirSync(join(dir, "state")); writeFileSync(join(dir, "state/password"), hashPassword(PASSWORD)); writeFileSync(join(dir, "state/settings.json"), JSON.stringify({ updates: "off" }));
await start();
// Started without Playwright, so it can let go: Chrome does not stop an extension while a debugger holds it.
const chrome = spawn(chromium.executablePath(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(dir, "profile")}`, `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--window-size=1000,800", "about:blank"], { env: { ...process.env, HOME: dir }, stdio: ["ignore", "ignore", "pipe"] });
const at = await new Promise<string>((done, fail) => { let said = ""; chrome.stderr.on("data", (d) => { const url = (said += d).match(/DevTools listening on (\S+)/)?.[1]; if (url) done(url); }); chrome.once("exit", () => fail(new Error(`Chromium did not start: ${said}`))); });
let held = await chromium.connectOverCDP(at), browser = held.contexts()[0];
try {
  // Chromium has small extensions of its own too.
  const ours = async () => { for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) for (const w of browser.serviceWorkers()) if (await w.evaluate(() => (globalThis as any).chrome.runtime.getManifest().name).catch(() => "") === "Hwee") return w; throw new Error("The extension did not start."); };
  const worker = await ours(), id = new URL(worker.url()).host, badge = () => worker.evaluate(() => (globalThis as any).chrome.action.getBadgeText({}));
  let page = await browser.newPage(); const popup = await browser.newPage(); await popup.setViewportSize({ width: 300, height: 340 });
  await page.goto(`http://127.0.0.1:${port}/`); await page.locator("#main input").fill(PASSWORD); await page.locator("#main button").first().click(); await page.locator("#main input[type=password]").waitFor({ state: "detached" });
  await page.goto(`http://127.0.0.1:${port}/#/settings/security`); await page.locator('button:text-is("Connect a Chrome")').click(); await page.locator('.invite[aria-label="Line for the extension"] code').waitFor();
  const line = await page.locator('.invite[aria-label="Line for the extension"] code').innerText(); await shot(page, "1-line");

  await popup.goto(`chrome-extension://${id}/popup.html`); await says(popup, "#status", "Not connected yet", "the popup says that nothing is connected");
  const connect = async (line: string) => { await popup.locator("#line").fill(line); await popup.locator("#name").fill("Mac, private"); await shot(popup, "2-popup"); await popup.locator("#connect button").click(); };
  await connect("https://box.example.ts.net/"); await says(popup, "#status", "This is not the line", "a wrong text is refused in the popup");
  await popup.locator("#line").fill(""); await says(popup, "#status", "Not connected yet", "the error goes when you type");
  await connect(line); await says(popup, "#status", "Connected to Hwee", "the line connects it"); await popup.locator("#who").waitFor(); if (old) await says(popup, "#newer", "There is a new version of this extension: 1.", "an old extension says that there is a new one"); else check(await popup.locator("#newer").isHidden(), "the newest extension says nothing of a new one"); await shot(popup, "3-connected"); check(await badge() === "on", "the button says on");
  const known = () => page.locator("li").filter({ hasText: "Mac, private" }); await says(page, ".profiles li", "Connected now", "the page of Hwee shows it by itself"); check(!await page.locator('.invite[aria-label="Line for the extension"]').count(), "the line is gone from the page"); await shot(page, "4-list");
  const again = async () => { await page.goto(`http://127.0.0.1:${port}/#/settings/look`); await page.goto(`http://127.0.0.1:${port}/#/settings/security`); await known().waitFor(); return known().innerText(); };

  await popup.locator("#turn").click(); await says(popup, "#status", "Off", "Stop turns it off"); check((await again()).includes("Not connected"), "Hwee sees that at once"); check(await badge() === "", "the button says nothing");
  await popup.waitForTimeout(3_000); check((await again()).includes("Not connected"), "and it stays off");
  await popup.locator("#turn").click(); await says(popup, "#status", "Connected to Hwee", "Turn on, without a new line");
  await stop(); await says(popup, "#status", "Trying again", "it says when Hwee is gone"); await start(); await says(popup, "#status", "Connected to Hwee", "after a restart of Hwee it comes back by itself", 35_000);
  // A Hwee that hangs closes nothing: the extension must see it by itself.
  server!.kill("SIGSTOP"); await says(popup, "#status", "Trying again", "it sees a Hwee that hangs", 25_000); await popup.waitForTimeout(12_000); server!.kill("SIGCONT"); await says(popup, "#status", "Connected to Hwee", "and comes back when it goes on", 20_000);
  // Chrome stops an extension that is quiet for 30 seconds. Nothing of it is open now, and no debugger holds it.
  const cookie = (await browser.cookies()).map((c) => `${c.name}=${c.value}`).join("; "), on = async () => ((await (await fetch(`http://127.0.0.1:${port}/api/chromes`, { headers: { cookie } })).json()) as { chromes: { on: boolean }[] }).chromes[0].on;
  await popup.close(); await page.close(); await held.close(); let looks = 0, there = 0;
  for (const end = Date.now() + 75_000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) { looks++; if (await on()) there++; }
  check(there === looks, `75 seconds alone, and the line stayed open: ${there} of ${looks} looks`);
  held = await chromium.connectOverCDP(at); browser = held.contexts()[0]; page = await browser.newPage(); await again();
  const back = await browser.newPage(); await back.setViewportSize({ width: 300, height: 340 }); await back.goto(`chrome-extension://${id}/popup.html`); await says(back, "#status", "Connected to Hwee", "the popup opens again and knows it");
  await known().locator("button").click(); await page.locator("#dialog .primary").click(); await says(back, "#status", "does not know this Chrome", "removed in Hwee: cut off at once"); check(await back.locator("#connect").isVisible(), "and it offers to connect again"); await shot(back, "5-removed");
  check(!Object.keys(await back.evaluate(() => (globalThis as any).chrome.storage.local.get())).length, "its secret is gone");
} catch (e) { check(false, (e as Error).message); } finally { await held.close().catch(() => {}); await new Promise<void>((done) => { chrome.removeAllListeners("exit"); chrome.once("exit", () => done()); chrome.kill("SIGTERM"); }); await stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
console.log(faults ? `${faults} faults` : "All good."); process.exit(faults ? 1 : 0);
