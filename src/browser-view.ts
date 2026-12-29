import { createRequire } from "node:module";
import type { Browser, BrowserContext, CDPSession, Frame, Page } from "playwright-core";
import type { FromView, Shared, ToView, Touch } from "./browser.ts";

/*
 * Runs as its own process, one for each open Browser panel, and ends with it. It joins the browser that Claude uses,
 * as a second client, with the Playwright of that browser's own server: another version may not understand it.
 * What you type passes through here. So nothing about an input is ever written to a log or put in an error.
 */
const require = createRequire(import.meta.url);
/** The largest picture. A smaller page comes in its own size. */
const SIDE = 1600, QUALITY = 65;
type Tab = { id: number; page: Page };
type Size = { width: number; height: number };

const joined = new Map<string, Browser | null>(), contexts = new Set<BrowserContext>();
let tabs: Tab[] = [], shown: Tab | null = null, last = 0;
/** Set while the page has not seen the newest picture. The browser makes the next one only after that. */
let seen: (() => void) | null = null;
let casting: Tab | null = null;

/** The size that your phone gives to the page you look at, and the own size of each page that has it now. */
let fit: Size | null = null;
const own = new Map<Page, Size>();
/** The browser of Playwright's MCP server has no size that Playwright knows: its page is as large as its window. Then Chrome itself gives the page another size, for this connection only, so it also ends with it. */
const lent = new Map<Page, Promise<CDPSession>>(), /** Chrome on your Mac. Its size is yours. */ remote = new Set<Browser>();
async function resize(page: Page | undefined): Promise<void> {
  if (!fit || !page || page.isClosed()) return;
  const size = page.viewportSize(), browser = page.context().browser();
  if (size) { if (!own.has(page)) own.set(page, size); await page.setViewportSize(fit); }
  else if (browser && !remote.has(browser) && browser.browserType().name() === "chromium") {
    const asked = lent.get(page) ?? page.context().newCDPSession(page); lent.set(page, asked); // one for each page, also when two changes come at once
    const session = await asked;
    if (!fit) return; // you gave it back meanwhile
    await session.send("Emulation.setDeviceMetricsOverride", { ...fit, deviceScaleFactor: 0, mobile: false });
  } else return;
  void recast();
}
async function ownSizes(): Promise<void> {
  fit = null;
  const all = [...own], sessions = [...lent]; own.clear(); lent.clear();
  await Promise.all(sessions.map(async ([page, asked]) => { const s = await asked.catch(() => null); if (!s || page.isClosed()) return; await s.send("Emulation.clearDeviceMetricsOverride").catch(() => {}); await s.detach().catch(() => {}); }));
  await Promise.all(all.map(([page, size]) => (page.isClosed() ? undefined : page.setViewportSize(size).catch(() => {}))));
  if (all.length || sessions.length) void recast();
}

const tell = (m: FromView) => { if (process.connected) process.send!(m); };
const inTime = <T>(p: Promise<T>, other: T) => Promise.race([p.catch(() => other), new Promise<T>((r) => setTimeout(() => r(other), 1_000))]);

let asked = 0;
async function tellTabs(): Promise<void> {
  const mine = ++asked, list = await Promise.all(tabs.map(async ({ id, page }) => ({ id, url: page.url(), title: await inTime(page.title(), "") })));
  if (mine === asked) tell({ type: "tabs", tabs: list, shown: shown?.id ?? 0 });
}
function add(page: Page): Tab {
  const tab = { id: ++last, page };
  tabs.push(tab);
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) void tellTabs(); });
  page.on("load", () => void tellTabs());
  page.on("close", () => { tabs = tabs.filter((t) => t !== tab); if (shown === tab) show(tabs.at(-1) ?? null); else void tellTabs(); });
  return tab;
}
/** A login often opens a second window, so a new tab shows by itself. */
function show(tab: Tab | null): void { shown = tab; void tellTabs(); void cast(); void resize(tab?.page).catch(() => {}); }

async function cast(): Promise<void> {
  const tab = shown, was = casting;
  if (was === tab) return;
  casting = tab;
  seen?.(); seen = null;
  if (was && !was.page.isClosed()) await was.page.screencast.stop().catch(() => {});
  if (!tab || casting !== tab) return;
  try {
    await tab.page.screencast.start({
      size: { width: SIDE, height: SIDE }, quality: QUALITY,
      onFrame: ({ data, viewportWidth, viewportHeight }) => {
        if (casting !== tab) return;
        tell({ type: "frame", data: data.toString("base64"), width: viewportWidth, height: viewportHeight });
        return new Promise<void>((done) => { seen = done; });
      },
    });
  } catch { if (casting === tab) tell({ type: "problem", text: "This tab cannot be shown. Choose another tab, or open the panel again." }); }
}

/** A page that stands still often sends no picture after a change of its size. Your clicks would then go to the wrong place, so the pictures start again. */
async function recast(): Promise<void> {
  const tab = casting;
  if (!tab) return;
  casting = null; seen?.(); seen = null;
  if (!tab.page.isClosed()) await tab.page.screencast.stop().catch(() => {});
  if (!casting) await cast();
}

async function join(all: Shared[]): Promise<void> {
  for (const b of all) {
    if (joined.has(b.endpoint)) continue;
    joined.set(b.endpoint, null);
    try {
      const browser: Browser = await require(b.lib)[b.kind].connect(b.endpoint, { timeout: 8_000 });
      joined.set(b.endpoint, browser); if (b.remote) remote.add(browser);
      browser.on("disconnected", () => { joined.delete(b.endpoint); remote.delete(browser); });
    } catch { joined.delete(b.endpoint); } // it closed a moment ago, or the next look tries again
  }
  const before = tabs.length;
  for (const browser of joined.values()) for (const context of browser?.contexts() ?? []) {
    if (contexts.has(context)) continue;
    contexts.add(context);
    context.pages().forEach(add);
    context.on("page", (page) => show(add(page)));
    context.on("close", () => contexts.delete(context));
  }
  if (!shown && tabs.length) show(tabs.at(-1)!); else if (!tabs.length || tabs.length !== before) void tellTabs();
}

/** The tabs close first, so each page can save what it has. The context of a profile takes its browser with it. */
async function end(all: Shared[]): Promise<void> {
  await Promise.all(all.map(async (b) => {
    try {
      const browser: Browser = await require(b.lib)[b.kind].connect(b.endpoint, { timeout: 8_000 });
      await Promise.all(browser.contexts().map((c) => c.close()));
      // Without a profile folder the browser stays open, empty.
      if (b.kind === "chromium" && browser.isConnected()) await (await browser.newBrowserCDPSession()).send("Browser.close");
    } catch { /* it closed by itself: the page service looks if it is gone */ }
  }));
  process.exit(0);
}

/** Can you write where the cursor of the page is? It can be in a frame of another site. */
async function inField(page: Page): Promise<boolean> {
  for (let frame: Frame = page.mainFrame(); ; ) {
    const at = (await frame.evaluateHandle(() => { let n = document.activeElement; while (n?.shadowRoot?.activeElement) n = n.shadowRoot.activeElement; return n; })).asElement();
    if (!at) return false;
    try {
      const inner = await at.contentFrame();
      if (inner) { frame = inner; continue; }
      return await at.evaluate((n) => (n instanceof HTMLInputElement ? !/^(button|submit|reset|image|checkbox|radio|file|range|color)$/.test(n.type) : n instanceof HTMLTextAreaElement) ? !(n as HTMLInputElement).readOnly : n instanceof HTMLElement && n.isContentEditable);
    } finally { void at.dispose().catch(() => {}); }
  }
}
/** After a tap on a link the page goes away while it is asked. Then the next page says it. */
async function asksField(page: Page): Promise<boolean> {
  for (let n = 0; n < 10; n++) try { return await inField(page); } catch { await new Promise((r) => setTimeout(r, 100)); }
  return true;
}

async function touch(e: Touch): Promise<void> {
  if (e.t === "seen") { seen?.(); seen = null; return; }
  if (e.t === "tab") { const tab = tabs.find((t) => t.id === e.id); if (tab) show(tab); return; }
  if (e.t === "own") return ownSizes();
  if (e.t === "fit") { fit = { width: e.width, height: e.height }; return resize(shown?.page); }
  const page = shown?.page;
  if (!page) return;
  switch (e.t) {
    case "move": return page.mouse.move(e.x, e.y);
    case "down": await page.mouse.move(e.x, e.y); return page.mouse.down({ button: e.right ? "right" : "left", clickCount: e.count });
    case "up": await page.mouse.move(e.x, e.y); return page.mouse.up({ button: e.right ? "right" : "left", clickCount: e.count });
    case "wheel": await page.mouse.move(e.x, e.y); return page.mouse.wheel(e.dx, e.dy);
    case "type": return page.keyboard.type(e.text);
    case "key": return page.keyboard.press(e.key);
    // Not waited for: the letters you type go on. No answer in time counts as yes, so the keyboard of your phone stays.
    case "field": void inTime(asksField(page), true).then((on) => tell({ type: "field", on })); return;
    // These wait for the whole page. The pictures show how far it is.
    case "go": void page.goto(e.url, { waitUntil: "commit" }).catch(() => tell({ type: "problem", text: "This address did not open." })); return;
    case "nav": void (e.to === "back" ? page.goBack({ waitUntil: "commit" }) : e.to === "forward" ? page.goForward({ waitUntil: "commit" }) : page.reload({ waitUntil: "commit" })).catch(() => {}); return;
  }
}

/** In every tab and every frame: a login is often in a frame of another site. Only yes or no leaves this process. A page that does not answer counts as yes. */
async function check(): Promise<boolean> {
  const frames = tabs.flatMap((t) => t.page.frames());
  return (await Promise.all(frames.map((f) => inTime<boolean>(f.evaluate(() => {
    const look = (root: Document | ShadowRoot): boolean => [...root.querySelectorAll("*")].some((n) => (n instanceof HTMLInputElement && n.type === "password" && n.value !== "") || (n.shadowRoot !== null && look(n.shadowRoot)));
    return look(document);
  }).catch(() => false), true)))).includes(true);
}

/** One after the other: letters in another order are another password. */
let line = Promise.resolve();
process.on("message", (m: ToView) => {
  if (m.type === "browsers") { void join(m.browsers); return; }
  if (m.type === "end") { void end(m.browsers); return; }
  if (m.type === "check") { void line.then(check).then((secret) => process.send!({ type: "checked", secret })); return; }
  if (m.type === "own") { void line.then(ownSizes).then(() => process.send!({ type: "owned" })); return; }
  for (const e of m.events) {
    if (e.t === "seen") void touch(e); // never behind a click that waits: the picture would stand still
    else line = line.then(() => touch(e)).catch(() => tell({ type: "problem", text: "The browser did not take that. Try it again." }));
  }
});
// Only the connection ends. The browser and its tabs belong to Claude, so the pages get their own size back first.
process.on("disconnect", () => { setTimeout(() => process.exit(0), 2_000); void ownSizes().finally(() => process.exit(0)); });
for (const bad of ["uncaughtException", "unhandledRejection"] as const) process.on(bad, () => { console.error("Browser panel: its process stopped after an error."); process.exit(1); });
