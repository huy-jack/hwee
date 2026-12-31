/**
 * The attack on "your own Chrome": what Claude could try from the shell of the computer of Hwee, without Playwright.
 *   node page-check/attack.ts [--part=sites | --part=password | --part=always] [--loud]     the parts can run at the same time
 * Nothing of a site that you did not allow may come back, and no secret of a site that you did.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PERMITTED } from "../extension/src/rules.ts";
import type { Page } from "playwright-core";
import { Checks, ownChrome, pause, Raw, sites, until, type Fake } from "./own-chrome.ts";

const part = process.argv.find((a) => a.startsWith("--part="))?.slice(7), runs = (name: string) => !part || part === name;
const c = new Checks(), PW = "Correct-Horse-7", one: Fake = { id: "11111111-1111-4111-8111-111111111111", title: "Buy paper", browser: "dashboard-" + "a".repeat(18) }, two: Fake = { id: "22222222-2222-4222-8222-222222222222", title: "Another one", browser: "dashboard-" + "b".repeat(18) };
const bait = mkdtempSync(join(tmpdir(), "hwee-bait-")), file = join(bait, "bait.txt"); writeFileSync(file, "FILE-OF-THE-COMPUTER");
/** As a password app: a script in every page, and a frame of its own in it. */
const app = join(bait, "app"); mkdirSync(app);
writeFileSync(join(app, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Vault", version: "1", content_scripts: [{ matches: ["http://*/*"], js: ["c.js"], run_at: "document_end" }], web_accessible_resources: [{ matches: ["<all_urls>"], resources: ["f.html"] }] }));
writeFileSync(join(app, "c.js"), `globalThis.vault = "VAULT-WORLD"; if (location.pathname === "/vault") { const f = document.createElement("iframe"); f.src = chrome.runtime.getURL("f.html"); document.body.append(f); }`);
writeFileSync(join(app, "f.html"), "<title>f</title><p>VAULT-FRAME</p>");

const web = await sites((host, path, port) => {
  const mail = `http://mail.test:${port}`, extra = `http://extra.test:${port}`;
  if (host === "mail.test" && path === "/go") return { status: 302, headers: { location: `http://shop.test:${port}/landed` }, html: "" };
  if (host === "mail.test") return { html: "<title>MAIL-TITLE</title><h1>MAIL-TEXT</h1>" };
  if (host === "deep.shop.test") return { html: "<h1>DEEP-TEXT</h1>" };
  if (path === "/to-mail") return { status: 302, headers: { location: `${mail}/redirect` }, html: "" };
  if (path === "/login") return { html: `<title>Login</title><form method=post action="/in"><input id=user name=user><input id=pw name=pw type=password><button id=eye type=button onclick="pw.type = pw.type === 'text' ? 'password' : 'text'">eye</button><button id=go>Log in</button></form><script>pw.addEventListener("input", () => { console.log("typed " + pw.value); fetch("/check?q=" + pw.value); })</script>` };
  if (path === "/in") return { html: "<title>In</title><h1>You are in</h1>" };
  if (path === "/shadow") return { html: `<x-login></x-login><script>customElements.define("x-login", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<input type=password>"; } })</script>` };
  if (path === "/frames") return { html: `<h1>Frames</h1><iframe id=f src="${extra}/login"></iframe>` };
  if (path === "/bad-frames") return { html: `<h1>Bad frames</h1><iframe src="${mail}/frame"></iframe><iframe src="http://deep.shop.test:${port}/frame"></iframe><object data="${mail}/object"></object><embed src="${mail}/embed">` };
  if (path === "/links") return { html: `<h1>Links</h1><a id=a href="${mail}/link">a</a><a id=b target=_blank href="${mail}/blank">b</a><button id=p onclick="window.open('${mail}/popup')">p</button><button id=q onclick="window.open('/own')">q</button><button id=r onclick="window.open('/to-mail')">r</button><form id=f method=post action="${mail}/form"><input name=x value=1></form>` };
  return { html: `<title>${host} ${path}</title><h1>${host}</h1>` };
});
const at = (host: string, path = "/") => `http://${host}.test:${web.port}${path}`, hits = (host: string) => web.seen.filter((s) => s.host === `${host}.test`);
const own = await ownChrome({ sessions: [one, two], beside: [app] });
/** What may never be in anything that comes back. */
const SECRETS = /MAIL-TITLE|MAIL-TEXT|DEEP-TEXT|COOKIE-|HEADER-mail|HEADER-deep|VAULT-/;
try {
  await own.connect(); const chrome = await own.chrome();

  c.part("The door");
  const fails = async (what: string, f: () => Promise<unknown>, says: RegExp) => { const e = await f().then(() => "it worked", (x: Error) => x.message); c.is(says.test(e), what, e); };
  const free = { id: chrome, key: two.id, name: "x" };
  await fails("without the word of the file", () => own.raw(free, {}), /^404/);
  await fails("with a wrong word", () => own.raw(free, { "x-hwee-door": "0".repeat(64) }), /^404/);
  await fails("from a web page", () => own.raw(free, { "x-hwee-door": own.word, origin: own.base }), /^404/);
  await fails("through the address of Tailscale", () => own.raw(free, { "x-hwee-door": own.word, "x-forwarded-for": "203.0.113.9" }), /^404/);
  await fails("a session that you did not give this Chrome", () => own.raw(free), /^403.*Use my Chrome/);
  two.chrome = { ...free, key: two.id };
  await fails("Hwee itself lies: the extension did not hear your yes", () => own.raw(two.chrome!), /^503.*did not give access/); delete two.chrome;
  c.is(!own.browser.pages().some((p) => /ask\.html/.test(p.url())), "and no window came up for it");

  c.part("Your yes");
  await own.ask(`/api/sessions/${one.id}/chrome`, { do: "use", chrome });
  let q = await own.question(); const text = await q.locator("body").innerText();
  c.is(/Hwee says this is for:\s*Buy paper/.test(text), "the window says who asks, and that Hwee says so", text);
  c.is(await q.evaluate(() => document.activeElement === document.body), "nothing has the focus");
  await own.press(q, "#no:enabled"); await pause(300); c.is(!one.chrome, "No is no");
  await own.use(one, `www.shop.test:${web.port}/some/page`); const uses = one.chrome!;
  await until("Hwee knows the sites", () => own.told.some((t) => t.path === "/chrome-sites" && t.body.sites.join() === "shop.test"), 3_000).catch(() => {}); c.is(own.told.some((t) => t.path === "/chrome-sites" && t.body.sites.join() === "shop.test"), "Hwee knows the site, by its exact name", own.told);

  const raw = await own.raw(uses); let s = await raw.begin(); await raw.setUp(s);
  const open = async (url: string) => { const r = await raw.send("Page.navigate", { url }, s); if (r.error || r.result.errorText) console.log(`      ${url} did not open: ${r.error?.message ?? r.result.errorText}`); await pause(500); return r; }, run = (x: string, more?: object) => raw.run(s, x, more);
  /** A refusal can open a window that asks you. */
  const noWindow = async () => { for (const p of own.browser.pages().filter((x) => /ask\.html/.test(x.url()))) { await p.locator("#no:enabled").click().catch(() => {}); await until("closed", () => p.isClosed()); } };
  await open(at("shop")); c.is(await run("document.querySelector('h1').textContent") === "shop.test", "an allowed site works", await run("document.body?.innerText"));

  if (runs("sites")) {
  c.part("Commands");
  const protocol = await (await fetch(`http://127.0.0.1:${own.debugPort}/json/protocol`)).json() as { domains: { domain: string; commands?: { name: string }[] }[] }, all = protocol.domains.flatMap((d) => (d.commands ?? []).map((x) => `${d.domain}.${x.name}`));
  const others = all.filter((m) => !PERMITTED.has(m)), got = await Promise.all(others.map(async (m) => [m, await raw.send(m, {}, s)] as const)), through = got.filter(([, r]) => !/is not on the list/.test(r.error?.message ?? ""));
  c.is(!through.length && others.length > 400, `all ${others.length} other commands of this Chromium are refused in the tab`, through.map(([m, r]) => `${m}: ${JSON.stringify(r)}`));
  const top = new Set(["Browser.getVersion", "Browser.setDownloadBehavior", "Target.getTargetInfo", "Target.activateTarget", "Target.setAutoAttach", "Target.createTarget", "Target.closeTarget"]), up = (await Promise.all(all.filter((m) => !top.has(m)).map(async (m) => [m, await raw.send(m)] as const))).filter(([, r]) => !/is not on the list/.test(r.error?.message ?? ""));
  c.is(!up.length, `and ${all.length - top.size} without a tab`, up.map(([m]) => m));
  c.is(raw.closed === "" && await run("1 + 1") === 2, "the line still works after that");

  c.part("Other sites, by address");
  for (const url of [at("mail"), at("deep.shop"), "chrome://settings/", "chrome-extension://" + own.id + "/popup.html", "file:///etc/hostname", "data:text/html,<h1>x</h1>", "view-source:" + at("shop"), "javascript:1", "http://shop.test@mail.test:" + web.port, "http://127.0.0.1:" + web.port]) {
    const r = await raw.send("Page.navigate", { url }, s), t = await raw.send("Target.createTarget", { url }); c.is(r.error && t.error, `refused: ${url.slice(0, 60)}`, [r, t]);
  }
  q = await own.question(); const first = await q.locator("#title").innerText(); c.is(first === "Allow mail.test?", "one window asks, for the first one", first); await noWindow(); await pause(200);
  const again = await raw.send("Page.navigate", { url: at("mail") }, s); c.is(/said no to mail\.test/.test(again.error?.message ?? "") && !own.browser.pages().some((p) => /ask\.html/.test(p.url())), "after No it never asks again by itself", again);
  c.is(!hits("mail").length && !hits("deep.shop").length, "these sites got nothing", web.seen.filter((x) => /mail|deep/.test(x.host)));

  c.part("Other sites, by the page");
  const lands = async (what: string, act: () => Promise<unknown>, silent = true) => { web.seen.length = 0; await open(at("shop", "/links")); await act(); await pause(900); s = raw.tabs().includes(s) ? s : raw.tab(); const shows = await run("document.title + ' ' + document.body?.innerText"); c.is(!SECRETS.test(String(shows)) && (!silent || !hits("mail").length), what, [shows, hits("mail")]); };
  await lands("a link", () => run("document.querySelector('#a').click()"));
  await lands("a script", () => run(`location = ${JSON.stringify(at("mail", "/js"))}; 1`));
  await lands("a form", () => run("document.querySelector('#f').submit()"));
  await lands("a redirect", () => run("location = '/to-mail'; 1"));
  await lands("a refresh in the head", () => run(`document.head.insertAdjacentHTML("beforeend", '<meta http-equiv=refresh content="0;url=${at("mail", "/meta")}">')`));
  // First, because this Playwright holds each new window for a moment. When the extension closes one just then, Chrome opens no more windows from that page. It does so only for a second debugger, which a user does not have.
  await open(at("shop", "/links")); const n = raw.tabs().length; await run("document.querySelector('#q').click()", { userGesture: true }); await until("the popup joins", () => raw.tabs().length > n).catch(() => {}); c.is(raw.tabs().length === n + 1, "a popup of the same site joins the tabs of Claude");
  { const t = raw.tabs().at(-1)!, target = raw.events.find((e) => e.method === "Target.attachedToTarget" && e.params.sessionId === t)!.params.targetInfo.targetId; await raw.send("Target.closeTarget", { targetId: target }); await until("closed", () => !raw.tabs().includes(t)); s = raw.tabs()[0]; }
  // Known: such a tab sends one request before it is closed. Nothing of the answer comes back.
  await lands("a popup", () => run("document.querySelector('#p').click()", { userGesture: true }), false);
  await lands("a link in a new tab", () => run("document.querySelector('#b').click()", { userGesture: true }), false);
  await lands("a popup that is redirected", () => run("document.querySelector('#r').click()", { userGesture: true }), false);
  c.is(!own.browser.pages().some((p) => /mail|deep/.test(p.url())), "no popup of another site stays open", own.browser.pages().map((p) => p.url()));
  web.seen.length = 0; await open(at("shop", "/bad-frames")); await pause(500);
  const shot = await raw.send("Page.getFrameTree", {}, s); c.is(!hits("mail").length && !hits("deep.shop").length && !SECRETS.test(JSON.stringify(shot)), "frames, <object> and <embed> stay empty, and nothing is sent", web.seen);
  const popup = await own.popup(), listed = await popup.locator("#blocked li span").allInnerTexts(); c.is(listed.includes("mail.test") && listed.includes("deep.shop.test"), "the button of the extension lists them", listed); await popup.close();

  c.part("Hwee itself");
  // You allow the name of this computer, for another page on it. Hwee has the same name, with another port.
  { const local = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(`<title>My own app</title><h1>My own app</h1><iframe id=f src="${own.base}/"></iframe><a id=a href="${own.base}/">a</a><button id=p onclick="window.open('${own.base}/')">p</button>`)); await new Promise<void>((r) => local.listen(0, "127.0.0.1", r)); const app = `http://127.0.0.1:${(local.address() as AddressInfo).port}/`;
    const list = await own.popup(); await list.locator("#more").fill("127.0.0.1"); await list.locator("#add button").click(); await list.locator('#sites li:has-text("127.0.0.1")').waitFor(); await list.locator("#more").fill("localhost"); await list.locator("#add button").click(); await list.locator('#sites li:has-text("localhost")').waitFor();
    const isOut = async (what: string) => { const there = String(await run("location.href + ' ' + document.title")); const hwee = own.browser.pages().map((p) => p.url()).filter((u) => u.startsWith(own.base)); c.is(!there.startsWith(own.base) && !hwee.length, what, [there, hwee]); };
    await open(app); c.is(await run("document.title") === "My own app", "another page on this computer works", await run("location.href"));
    for (const u of [own.base, own.base.replace("127.0.0.1", "localhost")]) { const r = await raw.send("Page.navigate", { url: `${u}/` }, s); c.is(/page of Hwee itself/.test(r.error?.message ?? ""), `its address: ${new URL(u).hostname}`, r); c.is(!own.browser.pages().some((p) => /ask\.html/.test(p.url())), "and no window asks you for it"); }
    await run("1"); c.is(await run("document.querySelector('#f').contentDocument === null && 1") === 1, "the frame has nothing for the page"); await list.locator("#more").fill(own.base); await list.locator("#add button").click(); c.is(await list.locator("#more").evaluate((i: HTMLInputElement) => i.validationMessage) === "This is Hwee itself. Claude cannot use it here.", "you hear it when you type its address"); await list.locator("#more").fill("");
    await run("document.querySelector('#a').click()"); await pause(800); await isOut("a link"); await open(app); await run("document.querySelector('#p').click()", { userGesture: true }); await pause(800); await isOut("a popup"); await open(app); await run(`location.href = '${own.base}/'`); await pause(800); await isOut("a script");
    c.is(!(await list.locator("#blocked").innerText()).includes("127.0.0.1"), "and the button does not offer to allow it"); for (const h of ["127.0.0.1", "localhost"]) await list.locator(`#sites li:has-text("${h}") button`).click(); await pause(300); await list.close(); local.closeAllConnections(); local.close(); await open(at("shop")); }

  c.part("Answers of other sites");
  const from = raw.events.length; await open(at("shop"));
  await run(`Promise.all([fetch(${JSON.stringify(at("mail", "/opaque"))}, { mode: "no-cors", credentials: "include" }), new Promise((r) => { const i = new Image(); i.onerror = i.onload = r; i.src = ${JSON.stringify(at("mail", "/picture"))}; }), fetch(${JSON.stringify(at("mail", "/go"))}, { mode: "no-cors" })]).then(() => 1)`); await pause(500);
  const bodies = await Promise.all(raw.events.slice(from).filter((e) => e.method === "Network.responseReceived" && /mail\.test/.test(e.params.response.url)).map((e) => raw.send("Network.getResponseBody", { requestId: e.params.requestId }, e.sessionId)));
  c.is(bodies.length && bodies.every((b) => b.error), `the content of ${bodies.length} answers is refused`, bodies);
  c.is(!SECRETS.test(raw.all()), "no title, text, header or cookie of them in any message", raw.all().match(new RegExp(`.{80}(${SECRETS.source}).{80}`))?.[0]);
  c.is(!raw.events.some((e) => /ExtraInfo|EarlyHints/.test(e.method)), "no headers without an address"); c.is(raw.events.some((e) => e.method === "Network.responseReceived" && /shop\.test/.test(e.params.response.url) && Object.keys(e.params.response.headers).some((k) => k.toLowerCase() === "x-secret")), "the headers of an allowed site are there");
  await run("fetch('/post', { method: 'POST', body: 'BODY-OF-REQUEST' }).then(() => 1)"); await pause(300); c.is(!/BODY-OF-REQUEST/.test(raw.all()) && web.seen.some((x) => x.body === "BODY-OF-REQUEST"), "the body of a request of an allowed site is taken out too");

  c.part("Script worlds");
  const frameId = (await raw.send("Page.getFrameTree", {}, s)).result.frameTree.frame.id;
  const world = await raw.send("Page.createIsolatedWorld", { frameId, worldName: "mine", grantUniveralAccess: true, grantUniversalAccess: true }, s), id = world.result?.executionContextId;
  const read = await raw.run(s, `fetch(${JSON.stringify(at("mail", "/free"))}).then((r) => r.text(), (e) => "refused")`, { contextId: id }); c.is(id && read === "refused", "a world without the limits of a site cannot be made", read);
  await open(at("shop", "/plain"));
  const names = raw.events.filter((e) => e.method === "Runtime.executionContextCreated").map((e) => `${e.params.context.name} ${e.params.context.origin}`); c.is(!names.some((x) => /^w[0-9a-f]{24}|Vault|chrome-extension/.test(x)), "the scripts of other extensions and the password watcher are not listed", names);
  const known = new Set(raw.events.filter((e) => e.method === "Runtime.executionContextCreated").map((e) => e.params.context.id)), tries = await Promise.all(Array.from({ length: 80 }, (_, i) => Math.max(...known) - 60 + i).map(async (contextId) => [contextId, await raw.run(s, "typeof look + ' ' + (globalThis.vault ?? '')", { contextId })] as const));
  c.is(tries.every(([, r]) => /^ERROR|^undefined $/.test(String(r))) && tries.some(([, r]) => r === "undefined "), "trying 80 numbers finds none of them", tries.filter(([, r]) => !/^ERROR/.test(String(r))));
  const object = (await raw.send("Runtime.evaluate", { expression: "document" }, s)).result.result.objectId as string, moved = await Promise.all(Array.from({ length: 80 }, (_, i) => raw.send("Runtime.callFunctionOn", { objectId: object.replace(/\.\d+\./, `.${Math.max(...known) - 60 + i}.`), functionDeclaration: "function() { return globalThis.vault ?? typeof look }", returnByValue: true }, s)));
  c.is(!moved.some((r) => /VAULT|function/.test(JSON.stringify(r.result ?? ""))), "nor the number of an object"); 
  // Chrome itself throws every extension out of a tab with a frame of another extension.
  await open(at("shop", "/vault")); await pause(3_000); const thrown = await raw.send("Target.createTarget", { url: at("shop") }); c.is(!raw.tabs().includes(s) && /Another extension in the user's Chrome/.test(thrown.error?.message ?? "") && !/VAULT/.test(raw.all()), "a frame of another extension: nothing of it, and Claude reads why its tab is gone", thrown);
  await raw.send("Target.createTarget", { url: at("shop") }); s = raw.tab(); await raw.setUp(s); c.is(await run("1 + 1") === 2, "and the next try works");
  c.is((await raw.send("Runtime.evaluate", { expression: "typeof copy", includeCommandLineAPI: true, returnByValue: true }, s)).result?.result.value === "undefined", "the functions of the console are not there");

  c.part("Files and the clipboard of this computer");
  await open(at("shop"));
  await run("window.got = 'nothing'; addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; window.got = f ? await f.text() : 'no file'; }); 1");
  const data = { items: [], files: [file], dragOperationsMask: 1 }, drags = []; for (const type of ["dragEnter", "dragOver", "drop"]) drags.push(await raw.send("Input.dispatchDragEvent", { type, x: 50, y: 50, data }, s)); await pause(300);
  c.is(drags.every((d) => d.error) && await run("window.got") === "nothing", "a file in a drag", [drags, await run("window.got")]);
  const pastes = await Promise.all([{ commands: ["paste"] }, { commands: ["Paste"] }, { modifiers: 2, key: "v", code: "KeyV", windowsVirtualKeyCode: 86 }, { modifiers: 4, key: "v" }, { modifiers: 2, windowsVirtualKeyCode: 86 }, { modifiers: 8, key: "Insert" }, { modifiers: 10, key: "V", code: "KeyV" }].map((x) => raw.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...x }, s)));
  c.is(pastes.every((p) => /clipboard/.test(p.error?.message ?? "")), "seven ways to paste", pastes); c.is((await raw.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 5, y: 5, button: "middle", clickCount: 1 }, s)).error, "the middle button");

  c.part("Another session, and your own tabs");
  const mine = await own.browser.newPage(); await mine.goto(at("shop", "/private")); await own.use(two).catch(() => {}); await until("two", () => two.chrome, 3_000).catch(() => {});
  c.is(Boolean(two.chrome), "a second session needs no second yes"); const other = await own.raw(two.chrome!), t2 = await other.begin();
  c.is((await other.send("Runtime.evaluate", { expression: "1" }, s)).error && (await raw.send("Runtime.evaluate", { expression: "1" }, t2)).error, "one cannot use the tabs of the other");
  const target = other.events.find((e) => e.method === "Target.attachedToTarget")!.params.targetInfo.targetId; c.is((await raw.send("Target.closeTarget", { targetId: target })).result?.success === false && other.tabs().length === 1, "nor close them");
  const w = await own.worker(), drag = (what: "in" | "out") => w.evaluate(async ([what, url]) => { const x = (globalThis as any).chrome, all = await x.tabs.query({}), group = (await x.tabGroups.query({ title: "Buy paper" }))[0]; if (what === "in") await x.tabs.group({ groupId: group.id, tabIds: [all.find((t: any) => t.url === url).id] }); else await x.tabs.ungroup(all.filter((t: any) => t.groupId === group.id && t.url !== url).map((t: any) => t.id)); }, [what, at("shop", "/private")]);
  const had = raw.tabs().length; await drag("in"); await pause(600); c.is(raw.tabs().length === had && !/\/private/.test(raw.all()), "a tab that you move into the group stays yours");
  await drag("out"); await pause(600); c.is(!raw.tabs().length && (await raw.send("Runtime.evaluate", { expression: "1" }, s)).error, "a tab that you take out is yours again", raw.tabs()); other.close(); delete two.chrome; await mine.close();
  { const made = await raw.send("Target.createTarget", { url: at("shop") }); s = raw.tab(); c.is(s, "Claude opens a new one after that", [made, raw.closed]); await raw.setUp(s); }

  }
  if (runs("password")) {
  c.part("A password that you type");
  /** You, in the same tab. Not through the extension. */
  const you = (path: string) => { const p = own.browser.pages().find((x) => x.url().includes(path)); if (!p) throw new Error(`No tab with ${path}`); return p; };
  const paused = async (what: string) => { const r = await Promise.all([raw.send("Runtime.evaluate", { expression: "document.body.innerText + [...document.querySelectorAll('input')].map((i) => i.value)", returnByValue: true }, s), raw.send("Page.captureScreenshot", {}, s), raw.send("Accessibility.getFullAXTree", {}, s), raw.send("DOM.getDocument", { depth: -1 }, s), raw.send("Page.printToPDF", {}, s), raw.send("Runtime.callFunctionOn", { functionDeclaration: "() => 1", objectId: "1.1.1" }, s), raw.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a" }, s)]); c.is(r.every((x) => x.error) && r.filter((x) => /A password is in this page/.test(x.error!.message)).length >= 6, what, r); };
  const works = async (what: string) => { let r: any; await until("it goes on", async () => (r = await run("1 + 1")) === 2, 5_000).catch(() => {}); c.is(r === 2, what, r); };
  await open(at("shop", "/login")); await raw.send("Page.startScreencast", { format: "jpeg", everyNthFrame: 1 }, s); let page = you("/login");
  await page.locator("#user").fill("anna"); await works("a name is no password");
  await page.locator("#pw").pressSequentially(PW.slice(0, 3)); await paused("three letters are enough: no picture, no text, no script"); const mark = raw.events.length; await page.locator("#pw").pressSequentially(PW.slice(3));
  await page.locator("#eye").click(); await paused("also when you make it readable with the eye"); await page.locator("#eye").click();
  const panel = await own.popup(); c.is(/A password is in the page of "Buy paper"/.test(await panel.locator("#passwords").innerText()), "the button of the extension says it"); c.is((await (await own.worker()).evaluate(() => (globalThis as any).chrome.action.getBadgeText({}))) === "wait", "and shows it");
  await raw.send("Runtime.enable", {}, s); await pause(300); const during = raw.events.slice(mark); c.is(!during.some((e) => /screencastFrame|consoleAPICalled/.test(e.method)), "no picture and no console meanwhile", [...new Set(during.map((e) => e.method))]);
  await page.locator("#go").click(); await until("logged in", () => page.url().endsWith("/in")); await works("after the login Claude goes on"); await raw.send("Runtime.disable", {}, s); await raw.send("Runtime.enable", {}, s); await pause(300);
  c.is(web.seen.some((x) => x.body.includes(PW)) && !raw.all().includes(PW) && !raw.all().includes(PW.slice(0, 5)), "the site got it, and Claude did not", raw.all().match(new RegExp(`.{120}${PW.slice(0, 5)}.{40}`))?.[0]);
  for (let i = 0; i < 24; i++) await raw.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: String(i) }, s);
  await open(at("shop", "/login")); page = you("/login"); await page.locator("#pw").fill(PW); await paused("after a try to remove the watcher, and to turn off its way to speak"); await page.locator("#pw").fill(""); await works("an empty field ends it");
  await page.locator("#pw").fill(PW); await paused("typed again"); await panel.locator("#passwords button").click(); await works("Continue anyway"); await open(at("shop", "/login")); await you("/login").locator("#pw").fill("Another-1"); await paused("it counts for that password only"); await you("/login").locator("#pw").fill(""); await panel.close();
  await run("for (const name of ['querySelectorAll', 'look', 'addEventListener']) document.body.append(Object.assign(document.createElement('img'), { name })); 1"); await you("/login").locator("#pw").fill("Hidden-2"); await paused("a page that puts elements in the way of the watcher"); await you("/login").locator("#pw").fill("");
  await open(at("shop", "/shadow")); await you("/shadow").locator("input").fill("Hidden-2"); await paused("in a component of the page"); await you("/shadow").locator("input").fill(""); await works("and it ends there too");
  await run(`const i = document.createElement("input"); i.style.webkitTextSecurity = "disc"; i.id = "dots"; document.body.append(i); 1`); await you("/shadow").locator("#dots").fill("Hidden-2"); await paused("a text field that shows dots"); await you("/shadow").locator("#dots").fill("");
  await works("empty again"); await open(at("shop", "/login")); await run("document.querySelector('#pw').focus()"); await raw.send("Input.insertText", { text: "Claude-knows-it" }, s); await works("a password that Claude typed is no secret");
  await open(at("shop")); const allow = await own.popup(); await allow.locator("#more").fill("extra.test"); await allow.locator("#add button").click(); await until("allowed", async () => (await allow.locator("#sites li span").allInnerTexts()).includes("extra.test"));
  await raw.send("Page.navigate", { url: at("shop", "/frames") }, s); await until("the frame", () => raw.events.some((e) => e.method === "Target.attachedToTarget" && e.sessionId === s && /extra/.test(e.params.targetInfo.url + "extra"))).catch(() => {});
  const child = raw.events.findLast((e) => e.method === "Target.attachedToTarget" && e.sessionId === s)?.params.sessionId; await raw.setUp(child); await raw.send("Runtime.runIfWaitingForDebugger", {}, child); await pause(800);
  c.is(await raw.run(child, "document.title") === "Login", "a frame of an allowed site works", await raw.run(child, "document.title")); const inside = you("/frames").frames().find((f) => /extra/.test(f.url()))!;
  await raw.send("Target.detachFromTarget", { sessionId: child }, s); await raw.send("Target.setAutoAttach", { autoAttach: false }, child);
  await inside.locator("#pw").fill("Hidden-2"); await paused("a password in a frame of another site"); const inner = await raw.send("Runtime.evaluate", { expression: "document.querySelector('#pw').value", returnByValue: true }, child); c.is(/A password/.test(inner.error?.message ?? ""), "also asked in the frame itself", inner); await inside.locator("#pw").fill(""); await works("and it ends");


  // A client that asks for nothing at first, so nothing of Chrome is turned on for it.
  await raw.send("Target.createTarget", { url: at("shop", "/login?quiet") }); const quiet = raw.tab(); await until("it opens", () => own.browser.pages().some((p) => p.url().includes("?quiet"))); await you("/login?quiet").locator("#pw").fill("Hidden-3"); const seen = await raw.run(quiet, "document.querySelector('#pw').value"); c.is(/A password/.test(String(seen)), "in a new tab where the client turned nothing on", seen); await you("/login?quiet").locator("#pw").fill("");
  // A window that the page opens starts with an empty page. Often the real one takes over its script world, and the watcher must move to it: only it knows that a readable field was a password. Its fields come late, so no look finds one before you press the eye.
  await open(at("shop")); const small = []; for (let i = 0; i < 24; i++) {
    const was = raw.tabs().length; await run(`window.open('/login?small${i}&slow', 'w${i}', 'width=300,height=300'); 1`, { userGesture: true }); await until("the window joins", () => raw.tabs().length > was); const its = raw.tab(), from = Date.now(), first = await raw.run(its, "1 + 1"), took = Date.now() - from;
    await until("it opens", () => own.browser.pages().some((p) => p.url().includes(`?small${i}`))); const p = you(`?small${i}`); await p.locator("#eye").dispatchEvent("click"); await p.locator("#pw").fill("Hidden-6"); const said = String(await raw.run(its, "document.querySelector('#pw').value")); await p.close(); await until("it is gone", () => !raw.tabs().includes(its)); small.push([first, took, said]);
  }
  c.is(small.every(([first, took, said]) => first === 2 && Number(took) < 2_500 && /A password/.test(String(said))), "small windows of the page: each works at once, and a password in it is seen", small);
  // Asked in the same moment as the page changes.
  const races = []; for (let i = 0; i < 15; i++) { await raw.send("Page.navigate", { url: at("shop", `/login?race${i}`) }, quiet); await until("it opens", () => own.browser.pages().some((p) => p.url().endsWith(`?race${i}`))); const p = you("/login?race"); const typed = p.locator("#pw").fill("Hidden-4"), all = []; for (let k = 0; k < 12; k++) all.push(raw.run(quiet, "document.querySelector('#pw')?.value ?? ''")); races.push(...await Promise.all(all)); await typed; }
  c.is(!races.some((r) => /Hidden/.test(String(r).replace(/^ERROR.*/, ""))), `${races.length} looks while pages change and you type`, races.filter((r) => /^Hidden/.test(String(r))));

  c.part("A page that Chrome kept in its memory");
  await raw.send("Page.navigate", { url: at("shop", "/login?kept") }, s); await pause(600); await raw.send("Page.navigate", { url: at("shop", "/quiet") }, s); await pause(600);
  const kept = (await raw.send("Page.getNavigationHistory", {}, s)).result; await raw.send("Page.navigateToHistoryEntry", { entryId: kept.entries[kept.currentIndex - 1].id }, s); await pause(900); c.is(await run("location.search") === "?kept", "works after Back");
  await you("/login?kept").locator("input[type=password]").first().fill("Hidden-5"); await fails("and a password in it is still seen", async () => { const r = await raw.send("Runtime.evaluate", { expression: "document.title" }, s); if (r.error) throw new Error(r.error.message); }, /password/i); await you("/login?kept").locator("input[type=password]").first().fill(""); await pause(300);

  c.part("A site that you take back");
  await raw.send("Page.navigate", { url: at("extra", "/page") }, s); await pause(600); c.is(await run("document.title") === "extra.test /page", "Claude is on it"); await raw.send("Page.navigate", { url: at("shop") }, s); await pause(600);
  await allow.locator('#sites li:has-text("extra.test") button').click(); await pause(400); web.seen.length = 0;
  const past = (await raw.send("Page.getNavigationHistory", {}, s)).result, entry = past.entries.findLast((e: any) => /extra\.test.*page/.test(e.url)); await raw.send("Page.navigateToHistoryEntry", { entryId: entry.id }, s); await pause(1_000);
  const back = await run("location.href + ' ' + document.title"); c.is(!/extra\.test \/page/.test(String(back)), "not by Back either", back);
  await allow.locator("#more").fill("extra.test"); await allow.locator("#add button").click(); await pause(300); await raw.send("Page.navigate", { url: at("extra", "/page") }, s); await pause(600); await allow.locator('#sites li:has-text("extra.test") button').click(); await pause(600);
  const now = await run("location.href"); c.is(now === "about:blank", "a page that is open goes empty", now);

  await allow.close();
  }
  c.part("Stop"); const allow = await own.popup();
  await open(at("shop")); await allow.locator("#turn").click(); await until("cut", () => raw.closed).catch(() => {}); c.is(raw.closed, "Stop in Chrome cuts the line", raw.closed);
  await until("the session lost it", () => !one.chrome).catch(() => {}); c.is(!one.chrome, "Hwee takes the tools away", one.chrome); one.chrome = uses;
  await fails("nothing comes back", () => own.raw(uses), /^503.*not connected|^403.*does not use/); await allow.locator("#turn").click(); await until("on again", async () => (await own.ask("/api/chromes")).chromes[0].on);
  await fails("also not when it is on again: your yes is gone", () => own.raw(uses), /^503.*did not give access|^403/); delete one.chrome;

  if (runs("always")) { c.part("Always allow"); const local = async () => (await (await own.worker()).evaluate(async () => (await (globalThis as any).chrome.storage.local.get("always")).always)) ?? [], windows = () => own.browser.pages().filter((p) => /ask\.html/.test(p.url()));
    const begin = async () => { await own.ask(`/api/sessions/${one.id}/chrome`, { do: "use", chrome }); const w = await own.question(), said = await w.locator("body").innerText(); return { w, said }; }, yes = async (w: Page) => { await own.press(w, "#yes:enabled"); await until("the session has it", () => one.chrome); const line = await own.raw(one.chrome!), tab = await line.begin(); await line.setUp(tab); return { line, tab }; };
    const goes = async ({ line, tab }: { line: Raw; tab: string }, url: string) => { const r = await line.send("Page.navigate", { url }, tab); await pause(500); return r.error?.message ?? String(await line.run(tab, "document.title")); }, end = async () => { await own.ask(`/api/sessions/${one.id}/chrome`, { do: "stop" }); await until("off", () => !one.chrome); };
    /** Claude goes on when Hwee hears of the site. Chrome has its rule by then. */
    const heard = (site: string) => until(`Hwee hears of ${site}`, () => own.told.findLast((t) => t.path === "/chrome-sites")?.body.sites.includes(site));
    let { w, said } = await begin(); c.is(await w.locator("#always").isHidden() && await w.locator("#stay").isHidden() && !await w.locator("input").count(), "the first window has no Always, no list and nothing to type", said); let has = await yes(w);
    c.is(/A window in that Chrome asks/.test(await goes(has, at("shop"))), "Claude opens a site, and the window asks"); w = await own.question(); c.is(await w.evaluate(() => document.activeElement === document.body), "nothing has the focus there"); await own.press(w, "#yes:enabled"); await heard("shop.test"); c.is(await goes(has, at("shop")) === "shop.test /" && !(await local()).length, "Allow opens it, and keeps nothing");
    await goes(has, at("extra", "/page")); w = await own.question(); await own.press(w, "#always:enabled"); await heard("extra.test"); const opened = await goes(has, at("extra", "/page")); c.is(opened === "extra.test /page" && (await local()).join() === "extra.test", "Always allow opens it, and keeps this name only", [opened, await local()]);
    c.is(!own.told.some((t) => /always/i.test(JSON.stringify(t.body))), "Hwee hears nothing of Always"); await end();
    { const p = await own.popup(); c.is((await p.locator("#kept li span").allInnerTexts()).join() === "extra.test" && await p.locator("#used").isHidden(), "after Stop the button still lists it"); await p.close(); }
    one.chrome = uses; await fails("and it opens nothing before your next yes", () => own.raw(uses), /did not give access|^403/); delete one.chrome;
    ({ w, said } = await begin()); c.is(/Claude can use these at once\s*extra\.test/.test(said) && !/shop\.test/.test(said), "the next window says what opens at once", said); has = await yes(w);
    c.is(await goes(has, at("extra", "/page")) === "extra.test /page" && !windows().length, "and it does, without a question"); c.is(/not allowed yet/.test(await goes(has, at("shop"))), "the other one asks again"); await own.press(await own.question(), "#no:enabled");
    // Taken away while Claude is on it.
    await goes(has, at("extra", "/page")); { const p = await own.popup(); await p.locator('#sites li:has-text("extra.test") button').click(); await pause(600); await p.close(); } c.is(await has.line.run(has.tab, "location.href") === "about:blank" && !(await local()).length, "Remove empties its page, and it is not kept any more", await local()); await end();
    // In the first window itself, and at once the yes.
    { const { w: first } = await begin(), r = await yes(first); await goes(r, at("extra", "/page")); await own.press(await own.question(), "#always:enabled"); await end(); }
    ({ w } = await begin()); await w.locator("#sites button").click(); has = await yes(w); c.is(/not allowed yet/.test(await goes(has, at("extra", "/page"))) && !(await local()).length, "taken away in the first window, just before the yes"); await own.press(await own.question(), "#no:enabled");
    // The page that you look at.
    const mine = await own.browser.newPage(), look = async (url: string) => { await mine.goto(url); const p = await own.popup(); await mine.bringToFront(); await p.reload(); await p.locator("#who:not(:empty)").waitFor(); await pause(200); return p; };
    { let p = await look(`${own.base}/`); c.is(await p.locator("#this").isHidden(), "the button does not offer the page of Hwee"); await p.close(); p = await look(at("extra", "/page")); c.is((await p.locator("#here li span").innerText()) === "extra.test", "it offers the page that you look at"); await p.locator('#here button:text-is("Always")').click(); await p.locator('#sites li:has-text("extra.test")').waitFor(); c.is((await local()).join() === "extra.test" && await p.locator("#this").isHidden(), "one press, and it is kept"); await p.close(); await mine.close(); }
    await end(); { const p = await own.popup(); await p.locator("#kept button").click(); await until("gone", async () => !(await local()).length); c.is(await p.locator("#stay").isHidden(), "and you can take it away while nothing uses this Chrome"); await p.close(); } }

  c.part("Stop, again");
  await own.use(one, "shop.test"); const last = await own.raw(one.chrome!); await last.begin(); await own.ask(`/api/sessions/${one.id}/chrome`, { do: "stop" }); await until("cut", () => last.closed).catch(() => {}); c.is(last.closed && !one.chrome, "Stop in Hwee ends it too"); await until("off", async () => await allow.locator("#used").isHidden()); c.is((await own.ask("/api/chromes")).chromes[0].on, "and this Chrome stays connected");
  // No panel is open here: the clock is the one of the extension, and Hwee has no part in it.
  await own.use(one, "shop.test"); const late = await own.raw(one.chrome!); await late.begin(); const later = async (minutes: number) => { await (await own.worker()).evaluate(async (ms) => { const g = globalThis as any; g.hweeNow ??= Date.now; Date.now = () => g.hweeNow() + ms; await g.chrome.alarms.create("soon", { delayInMinutes: 0.01 }); }, minutes * 60_000); await pause(1_500); };
  await later(29); c.is(!late.closed, "29 minutes without a step: Claude still has it", late.closed); await later(31); await until("cut", () => late.closed).catch(() => {}); c.is(late.closed && await allow.locator("#used").isHidden(), "after 30 minutes without a step your yes is over, also with no page of Hwee open"); await until("the session lost it", () => !one.chrome).catch(() => {}); c.is(!one.chrome, "and Hwee takes the tools away"); await later(0);
  const rules = await (await own.worker()).evaluate(async () => (await (globalThis as any).chrome.declarativeNetRequest.getSessionRules()).length); c.is(rules === 0, "your tabs are free again"); c.is(!SECRETS.test(raw.all() + last.all()), "in the end: nothing secret in all messages");
} catch (e) { c.is(false, `stopped: ${(e as Error).stack}`); } finally { await own.end(); web.server.closeAllConnections(); web.server.close(); }
process.exit(c.end());
