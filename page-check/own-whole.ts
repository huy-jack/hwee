/**
 * Everything real at once: the page, both services, Claude Code, its Playwright, the extension and Chrome. Only the Anthropic API is made up.
 * From "Connect a Chrome" to "Stop", as you do it. It needs a window: xvfb-run -a node page-check/own-whole.ts --window [--shots=<folder>]
 */
import { join } from "node:path";
import { WebSocket } from "ws";
import { Checks, freePort, ownChrome, pause, sites, until } from "./own-chrome.ts";
import { home, madeUpApi, readBy } from "../scripts/made-up-api.ts";

const c = new Checks(), folder = process.argv.find((a) => a.startsWith("--shots="))?.slice(8);
const web = await sites((host) => ({ html: `<!doctype html><title>${host}</title><body style="margin:0;font:18px system-ui;background:#f5f6f8"><header style="padding:18px 32px;background:#1f3a5f;color:#fff"><b>${host === "shop.test" ? "Blue Shoe Shop" : host}</b></header><main style="margin:32px;padding:24px;background:#fff;border-radius:10px"><h1>Your orders</h1><p>Blue shoes, size 42. Arrives on Friday.</p><p>Logged in as you: <b id=who></b></p></main><input id=pw type=password hidden><script>who.textContent = "yes"</script>` }));
const api = await madeUpApi(), port = await freePort(), h = await home(api, undefined, port), front = await h.page();
const own = await ownChrome({ sessions: [], real: { port, state: h.state }, flags: ["--enable-unsafe-extension-debugging"] }); own.cookie = front.cookie;
/** The window of the button. Playwright does not list it. */
async function button(find: string): Promise<{ run(js: string): Promise<any>; shot(name: string): Promise<void> }> {
  const all = await own.held.newBrowserCDPSession() as any, page = (await all.send("Target.getTargets", { filter: [{}] })).targetInfos.find((t: any) => t.type === "tab" && t.url.includes(find)); await all.send("Extensions.triggerAction", { id: own.id, targetId: page.targetId });
  let at = ""; await until("the window of the button", async () => (at = (await (await fetch(`http://127.0.0.1:${own.debugPort}/json`)).json()).find((x: any) => x.url.endsWith("/popup.html"))?.webSocketDebuggerUrl));
  const ws = new WebSocket(at), waits = new Map<number, (m: any) => void>(); let n = 0; await new Promise((r) => ws.on("open", r)); ws.on("message", (d) => { const m = JSON.parse(String(d)); waits.get(m.id)?.(m.result); });
  const send = (method: string, params: object) => new Promise<any>((done) => { waits.set(++n, done); ws.send(JSON.stringify({ id: n, method, params })); });
  return { run: async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.value, shot: async (name) => { if (folder) (await import("node:fs")).writeFileSync(join(folder, `${name}.png`), Buffer.from((await send("Page.captureScreenshot", {})).data, "base64")); } };
}
try {
  const id = await h.session("a", "Say hello"), page = await own.browser.newPage(), shot = async (name: string) => { if (folder) { await pause(400); await page.screenshot({ path: join(folder, `${name}.png`) }); } };
  await page.context().addCookies([{ name: own.cookie.split("=")[0], value: own.cookie.slice(own.cookie.indexOf("=") + 1), url: own.base }]);
  await page.setViewportSize({ width: 1280, height: 800 }); page.setDefaultTimeout(10_000);
  c.part("Connect, with nothing to copy");
  await page.goto(`${own.base}/#/settings/security`); await page.locator('button:text-is("Connect a Chrome")').click(); await page.locator("[data-hwee-line]").waitFor(); await page.locator("[data-hwee-line]").scrollIntoViewIfNeeded(); await page.bringToFront(); await shot("1-connect");
  const small = await button("settings/security"); await until("it found the line", () => small.run("!document.querySelector('#found').hidden")); await small.shot("2-button"); c.is(await small.run("document.querySelector('#where').textContent") === new URL(own.base).host, "the button found the line on the page, and says where it goes");
  await small.run("document.querySelector('#name').value = 'My computer'; document.querySelector('#connect button').click()"); await until("connected", async () => (await own.ask("/api/chromes")).chromes[0]?.on); c.is(true, "one press connects");

  c.part("Use my Chrome");
  await page.goto(`${own.base}/#/s/a/${id}`); await page.locator("#views [data-kind=web]").click(); await page.locator('button:text-is("Use my Chrome")').waitFor(); await shot("3-use"); await page.locator('button:text-is("Use my Chrome")').click();
  const q = await own.question(); await page.locator("text=Say yes in Chrome: My computer").waitFor(); await shot("4-say-yes"); c.is(!await q.locator("input").count(), "nothing to type"); if (folder) await q.screenshot({ path: join(folder, "5-question.png") }); await until("the button works", () => q.locator("#yes").isEnabled()); await q.locator("#yes").click(); await page.locator("text=Claude uses My computer").waitFor(); c.is(true, "your yes in Chrome, and the panel shows it");
  const TOOL = "mcp__my-chrome__browser_navigate", allowed = async () => { const w = await own.question(); await until("the button works", () => w.locator("#yes").isEnabled()); await own.press(w, "#yes"); }, go = async (site: string) => { api.set("a", `call:${TOOL} ${JSON.stringify({ url: `http://${site}.test:${web.port}/` })}`); const n = api.of("a").length; await page.locator("#foot textarea").first().fill(`Look at ${site}.test`); await page.keyboard.press("Enter"); await until("Claude reads it", () => api.of("a").length > n); };
  await go("shop"); await page.locator('#foot button:text-is("Allow once")').first().waitFor(); api.set("a", "ok"); await page.locator('#foot button:text-is("Allow once")').first().click(); await h.idle(id); await allowed(); await page.locator("text=Claude can use shop.test").waitFor(); c.is(true, "the first site: one press, in the window that Chrome opens for it");
  await go("shop"); await page.locator('#foot button:text-is("Allow once")').first().waitFor(); api.set("a", "ok"); await page.locator('#foot button:text-is("Allow once")').first().click();
  await until("the page opens", () => web.seen.some((s) => s.host === "shop.test")); await page.locator("#screen img").waitFor(); await h.idle(id); await until("the picture", () => page.locator("#screen img").evaluate((i: any) => i.naturalWidth > 300)); await shot("6-works"); const read = readBy(api.of("a")).at(-1)!;
  c.is(/shop\.test/.test(read) && !/Protocol error|not allowed/.test(read), "Claude opened the page in your Chrome", read.slice(-500)); c.is(await page.locator("text=Claude can use shop.test").count() === 1, "and the panel says what it may use");

  c.part("A new site");
  await go("news"); await page.locator('#foot button:text-is("Allow once")').first().waitFor(); api.set("a", "ok"); await page.locator('#foot button:text-is("Allow once")').first().click(); await h.idle(id);
  api.set("a", `call:AskUserQuestion ${JSON.stringify({ questions: [{ question: "Allow news.test in Chrome", header: "Website", multiSelect: false, options: ["Done", "Skip this"].map((label) => ({ label, description: "" })) }] })}`); await page.locator("#foot textarea").first().fill("Go on"); await page.keyboard.press("Enter");
  const ask = await own.question(); await page.locator("#foot >> text=Allow news.test?").waitFor(); c.is(!web.seen.some((s) => s.host === "news.test"), "nothing went there before your yes"); await shot("7-new-site"); if (folder) await ask.screenshot({ path: join(folder, "8-new-site-question.png") });
  api.set("a", "ok"); await until("the button works", () => ask.locator("#yes").isEnabled()); await ask.locator("#yes").click(); await h.idle(id); c.is(/Allow news\.test in Chrome[^}]*Done/.test(api.of("a").at(-1)!.text), "one yes in Chrome answers Claude too");
  await go("news"); await page.locator('#foot button:text-is("Allow once")').first().waitFor(); api.set("a", "ok"); await page.locator('#foot button:text-is("Allow once")').first().click(); await until("the page opens", () => web.seen.some((s) => s.host === "news.test")); await h.idle(id); c.is(true, "now it opens");

  c.part("A password that you type");
  { const yours = own.browser.pages().find((p) => p.url().includes("news.test"))!, look = async () => { api.set("a", "call:mcp__my-chrome__browser_snapshot {}"); const n = readBy(api.of("a")).length, t = Date.now(); await page.locator("#foot textarea").first().fill("Look again"); await page.keyboard.press("Enter"); const allow = page.locator('#foot button:text-is("Allow once")').first(); await until("an answer", async () => { if (await allow.isVisible()) { api.set("a", "ok"); await allow.click(); } return readBy(api.of("a")).length > n; }, 60_000); await h.idle(id); return { ms: Date.now() - t, text: readBy(api.of("a")).at(-1)! }; };
    await yours.evaluate(() => { (document.querySelector("#pw") as HTMLElement).hidden = false; }); await yours.locator("#pw").fill("My-Secret-1"); await page.locator("text=A password is in the page").waitFor(); const no = await look(); c.is(/A password is in this page/.test(no.text) && no.ms < 10_000, "Claude reads the reason at once", [no.ms, no.text.slice(0, 400)]);
    await yours.locator("#pw").fill(""); await page.locator("text=A password is in the page").waitFor({ state: "hidden" }); const yes = await look(); c.is(/news\.test/.test(yes.text) && !/A password is in this page|### Error/.test(yes.text), "and works again when the field is empty", [yes.ms, yes.text.slice(0, 400)]); c.is(!api.seen.some((s) => s.text.includes("My-Secret-1")), "it never got the password"); }

  c.part("Stop");
  await page.locator('.shared button:text-is("Stop")').click(); await page.locator('button:text-is("Use my Chrome")').waitFor(); c.is(!(await h.list()).find((s) => s.id === id).chrome, "the session has it no more"); c.is((await own.ask("/api/chromes")).chromes[0].on, "this Chrome stays connected"); await shot("9-stopped");
} catch (e) { c.is(false, `stopped: ${(e as Error).stack}`); if (folder) for (const [n, p] of own.browser.pages().entries()) await p.screenshot({ path: join(folder, `fault-${n}.png`) }).catch(() => {}); } finally { await own.end(); await h.end(); api.stop(); web.server.closeAllConnections(); web.server.close(); }
process.exit(c.end());
