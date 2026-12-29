/** The reader of PDF files in a real browser, with made-up PDFs, the built page, the real rule of the server and the real code that sends a file. Run it with Chromium, and in the Playwright container with `--webkit`: the engine of the iPhone. `--only=` takes a part of a name, `--out=` a folder for pictures. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, devices, webkit, type BrowserContextOptions, type Page } from "playwright-core";
import { sendDownload, type SessionFile } from "../src/files.ts";
import { readPage, rulesOf, sendFile } from "../src/static.ts";
import * as data from "./data.ts";
import { Fixture } from "./fixture.ts";
import * as pdfs from "./pdfs.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), out = arg("out"), only = arg("only") ?? "", sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "page-pdf-")), id = data.ID.idle, MB = 1_000_000;
const MADE: Record<string, Buffer> = {
  "report.pdf": pdfs.report(), "book.pdf": await pdfs.book(), "scan-jpeg.pdf": pdfs.scan("jpg"), "scan-jpeg2000.pdf": pdfs.scan("jp2"), "scan-jbig2.pdf": pdfs.scan("jb2"), "japanese.pdf": pdfs.japanese(), "heavy.pdf": pdfs.heavy(60 * MB),
  "locked.pdf": pdfs.locked(), "broken.pdf": pdfs.broken(), "empty.pdf": Buffer.alloc(0), "no-page.pdf": pdfs.noPage(), "active.pdf": pdfs.active("http://127.0.0.1:9"), "plan.pdf": pdfs.plan([2384, 3370]), "changes.pdf": pdfs.report(3), "slow.pdf": pdfs.slow(), "notes.txt": Buffer.from("Only text.\n"),
};
for (const [name, bytes] of Object.entries(MADE)) writeFileSync(join(dir, name), bytes);

/** Every request, also for a script. `sent`: the bytes of files that went out. `busy`: so many next parts get "the disk does not answer". */
const asked: string[] = []; let sent = 0, busy = 0;
const files = readPage(join(import.meta.dirname, "..")), idOf = (name: string) => data.fileId(join(dir, name));
const listed = (): SessionFile[] => Object.keys(MADE).map((name) => { const s = statSync(join(dir, name)); return { id: idOf(name), name, path: `/home/me/dev/shop/out/${name}`, size: s.size, changed: s.mtimeMs, at: data.NOW, group: "finished", view: name.endsWith(".pdf") ? "pdf" : "text" }; });
/** As the route in server.ts. */
async function download(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = new URL(req.url!, "http://x").searchParams, name = Object.keys(MADE).find((n) => idOf(n) === q.get("file"))!, no = (status: number, error: string) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error }));
  if (fx.locked) return no(401, "Log in first.");
  if (busy > 0) { busy--; return no(503, "The disk does not answer. Try again."); }
  const path = join(dir, name), handle = await open(path), s = await handle.stat();
  if (q.has("v") && Number(q.get("v")) !== s.mtimeMs) { await handle.close(); return no(409, "This file changed. Open it again."); }
  sendDownload(req, res, { handle, path, size: s.size, changed: s.mtimeMs }); sent += Number(res.getHeader("content-length") ?? 0);
}
/** Tells what the policy refuses, in the page and in a worker. WebKit has no event for it in a worker. Its console names what may not load, but not code made from text and no WebAssembly, so those are watched where they are called. */
const watch = (tell: (what: string) => void) => {
  addEventListener("securitypolicyviolation", (e) => tell(`${e.violatedDirective} ${e.blockedURI}`));
  const watched = <T extends object>(real: T, what: string, kind: string): T => {
    const no = (e: any) => { if (e?.name === kind) tell(what); throw e; }, wait = (r: any) => (r instanceof Promise ? r.catch(no) : r);
    return new Proxy(real, { apply(f, self, args) { try { return wait(Reflect.apply(f as any, self, args)); } catch (e) { return no(e); } }, construct(f, args, as) { try { return Reflect.construct(f as any, args, as); } catch (e) { return no(e); } } });
  };
  const all = globalThis as any; all.eval = watched(all.eval, "script-src eval", "EvalError");
  for (const f of [function () {}, async () => {}, function* () {}, async function* () {}]) { const its = Object.getPrototypeOf(f), made = watched(its.constructor, "script-src eval", "EvalError"); Object.defineProperty(its, "constructor", { value: made, configurable: true }); if (its === Function.prototype) all.Function = made; }
  for (const name of ["Module", "compile", "instantiate", "compileStreaming", "instantiateStreaming"]) if (all.WebAssembly?.[name]) all.WebAssembly[name] = watched(all.WebAssembly[name], "script-src wasm-eval", "CompileError");
};
/** What reads the file is a worker, and nobody outside hears what the policy refuses there. So here, and only here, its script gets this in front. It waits for the answer, so a worker that ends has told it. */
const IN_WORKER = `(${watch})((what) => { const tell = new XMLHttpRequest(); tell.open("GET", "/refused?what=" + encodeURIComponent(what), false); tell.send(); });\n`;
/** Does what the policy refuses: at once, and when the page speaks to it. */
const FORCED = `try { (0, eval)("1"); } catch {} addEventListener("message", () => { try { new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); } catch {} fetch("https://example.com/asked").catch(() => {}); import("https://example.com/loaded.js").catch(() => {}); }, { once: true });\n`; let forced = false;
const fx = new Fixture((path, req, res) => {
  if (path === "/refused") { said.push(`policy, in the worker: ${new URL(req.url!, "http://x").searchParams.get("what")}`); res.writeHead(204).end(); return true; }
  asked.push(req.url!); res.setHeader("content-security-policy", rulesOf(path)); res.setHeader("x-content-type-options", "nosniff");
  if (path === `/api/sessions/${id}/download`) { void download(req, res); return true; }
  if (/^\/assets\/pdf\.worker[.-]/.test(path) && files.has(path)) { res.writeHead(200, { "content-type": files.get(path)!.type, "cache-control": "no-store" }).end(IN_WORKER + (forced ? FORCED : "") + files.get(path)!.body); return true; }
  return !path.startsWith("/api/") && (sendFile(files, req, res, path) || (res.writeHead(404).end(), true));
});
// One answer for each file, so each has its card.
const names = Object.keys(MADE), named = Object.fromEntries(names.map((name) => [`a-${name}`, [{ as: name, path: `/home/me/dev/shop/out/${name}`, line: 0, block: false, state: "file", ids: [idOf(name)], card: true, later: false }]]));
fx.snapshot[id] = { items: names.map((name) => ({ kind: "text", uuid: `a-${name}`, text: `Here is ${name}.` })) };
fx.on.set(`GET /api/sessions/${id}/earlier`, { more: false, items: [], before: null });
fx.on.set(`GET /api/sessions/${id}/files`, () => ({ files: listed(), named, last: `a-${names.at(-1)}`, whole: true, open: true }));
const url = await fx.start(), engine = process.argv.includes("--webkit") ? webkit : chromium, browser = await engine.launch(); let far = false;

/* ---------- one device ---------- */
const PHONE: BrowserContextOptions = { ...devices["iPhone 15"], viewport: { width: 390, height: 844 } }, TABLET: BrowserContextOptions = { ...devices["iPad (gen 7)"], viewport: { width: 820, height: 1180 } }, COMPUTER: BrowserContextOptions = { viewport: { width: 1280, height: 900 } };
/** What the browser said that it should not say. */
let said: string[] = [];
/** The error comes from the script with PDF.js. */
const IN_PDF = " (in the PDF script)";
type Device = { page: Page; /** Opens it from its card. */ open: (name: string) => Promise<void>; ready: () => Promise<void>; shut: () => Promise<void>; text: () => Promise<string>; press: (name: string) => Promise<void> };
async function device(options: BrowserContextOptions, run: (d: Device) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ acceptDownloads: true, ...options }), page = await context.newPage(); page.setDefaultTimeout(8000);
  await context.route((u) => u.origin !== url && !/^(data|blob):/.test(u.href), (r) => { said.push(`it asked for ${r.request().url()}`); return r.abort(); });
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes('"interactive-widget" not recognized') /* WebKit, about index.html */ && !(/the server responded with a status of (401|409|503)/.test(m.text()) && far)) said.push(`console: ${m.text()}`); });
  page.on("response", (a) => { if (a.status() === 404) said.push(`not there: ${a.url()}`); }); page.on("pageerror", (e) => said.push(`error: ${e.message}${e.stack?.includes("/assets/pdf-") ? IN_PDF : ""}`)); page.on("dialog", (d) => { said.push(`dialog: ${d.message()}`); void d.dismiss(); });
  await page.exposeFunction("broke", (what: string) => said.push(what));
  await page.addInitScript(`(${watch})((what) => void window.broke("policy: " + what))`);
  const press = async (name: string) => { const b = page.getByRole("button", { name, exact: true }).last(); await (options.hasTouch ? b.tap() : b.click()); };
  await page.goto(`${url}/#/s/acme/${id}`); await page.waitForSelector(".filecard");
  try {
    await run({ page, press, text: () => page.locator(".panel.doc").innerText(),
      open: async (name) => { const b = page.locator(".filecard", { has: page.locator(`b:text-is("${name}")`) }).getByRole("button", { name: "Open" }); await (options.hasTouch ? b.tap() : b.click()); },
      ready: async () => { await page.waitForFunction(() => { return document.querySelector(".pdfViewer > .page:not(.loading) canvas") && !document.querySelector(".pdfViewer > .loading"); }); await sleep(150); },
      shut: async () => { const b = page.locator('.panelhead:has(+ .doc) [aria-label="Close"]'); await (options.hasTouch ? b.tap() : b.click()); await page.waitForSelector(".panel.doc", { state: "detached" }); } });
  } finally { await context.close(); }
}
const place = (p: Page) => p.locator(".dochead .place").innerText(), scale = (p: Page) => p.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".pdfViewer")!).getPropertyValue("--scale-factor")));
/** How a page stands in its box, how many pixels it has for each pixel of the screen (a second canvas makes the part that you see sharp when the page is large), and how much of it is dark, in per cent. */
const look = (p: Page, n = 1) => p.evaluate((n) => {
  const box = document.querySelector(".pdfbox > div")!, page = document.querySelector(`.pdfViewer > .page[data-page-number="${n}"]`)!, c = page.querySelector("canvas")!, r = page.getBoundingClientRect(), b = box.getBoundingClientRect(), d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; let ink = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 160) ink++;
  return { left: r.left - b.left, right: b.left + box.clientWidth - r.right, sharp: Math.max(...[...page.querySelectorAll("canvas")].map((x) => x.width / x.getBoundingClientRect().width)) / devicePixelRatio, ink: ink / (c.width * c.height) * 100, area: c.width * c.height };
}, n);
/** Playwright itself puts a style in the page for a picture, and in WebKit the policy refuses it. A run without `--out` shows that nothing else is refused. */
const snap = async (p: Page, name: string) => { if (!out) return; const had = said.length; await p.screenshot({ path: join(out, `${engine.name()}-${name}.png`) }); await sleep(50); said = said.filter((s, n) => n < had || !/^policy: style-src-elem inline$|Refused to apply a stylesheet/.test(s)); };
/** Fingers. No engine lets a test pinch, so the events come from here. */
const fingers = (p: Page, kind: string, points: [number, number][]) => p.evaluate(([kind, points]) => { const e = Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { touches: points.map(([clientX, clientY]) => ({ clientX, clientY })) }); document.querySelector(".pdfbox > div")!.dispatchEvent(e); return e.defaultPrevented; }, [kind, points] as const);
const toPage = (p: Page, n: number) => p.evaluate((n) => { const box = document.querySelector(".pdfbox > div")!, page = document.querySelector(`.pdfViewer > .page[data-page-number="${n}"]`)!; box.scrollTop += page.getBoundingClientRect().top - box.getBoundingClientRect().top; }, n);
const until = async (what: string, is: () => Promise<boolean> | boolean, ms = 6000) => { for (const end = Date.now() + ms; !(await is());) { assert.ok(Date.now() < end, what); await sleep(50); } };

/* ---------- the checks ---------- */
const checks: Record<string, () => Promise<void>> = {
  "a page that opens no PDF asks for nothing of the reader": () => device(COMPUTER, async ({ page, open, ready, shut }) => {
    fx.on.set(`GET /api/sessions/${id}/file`, () => ({ path: "/home/me/dev/shop/out/notes.txt", size: 11, changed: data.NOW, text: "Only text.\n", first: 1, before: 0, end: null, left: 0, line: 0 }));
    await open("notes.txt"); await page.waitForSelector(".filebox"); await sleep(500); await shut();
    const before = new Set(asked.map((a) => a.split("?")[0])); await open("report.pdf"); await ready();
    const first = [...new Set(asked.map((a) => a.split("?")[0]))].filter((a) => !before.has(a) && !a.startsWith("/api/"));
    assert.deepEqual([[...before].filter((a) => /pdf/.test(a)), first.filter((a) => /^\/assets\/pdf[.-]/.test(a)).length, first.filter((a) => !/^\/(assets\/pdf[.-]|pdf\/)/.test(a))], [[], 2, []], `the reader and its worker come with the first PDF: ${first}`);
  }),
  "a report on a phone, a tablet and a computer, light and dark": async () => {
    for (const [name, options] of Object.entries({ phone: PHONE, tablet: TABLET, computer: COMPUTER, "phone-dark": { ...PHONE, colorScheme: "dark" }, "computer-dark": { ...COMPUTER, colorScheme: "dark" } } satisfies Record<string, BrowserContextOptions>)) await device(options, async ({ page, open, ready, press }) => {
      await open("report.pdf"); await ready(); await snap(page, name);
      const is = await look(page); assert.ok(Math.abs(is.left) < 1.5 && Math.abs(is.right) < 1.5 && is.sharp > .99 && is.ink > .5, `${name}: ${JSON.stringify(is)}`); assert.equal(await place(page), "1 of 4");
      const small = await page.evaluate(() => [...document.querySelectorAll(".dochead :is(button, a)")].map((b) => [b.textContent || b.getAttribute("aria-label"), b.getBoundingClientRect().height, b.getBoundingClientRect().width] as const).filter(([, h, w]) => h < 44 || w < 44)); if (options.hasTouch) assert.deepEqual(small, [], "large enough for a finger");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.querySelector(".panel.doc")!.scrollWidth > document.querySelector(".panel.doc")!.clientWidth), false, "nothing is wider than the screen");
      if (options.hasTouch) { await press("Larger"); await sleep(600); await snap(page, `${name}-larger`); }
    });
  },
  "300 pages: the number follows, and at most 12 pages have a canvas": async () => {
    for (const options of [PHONE, COMPUTER]) await device(options, async ({ page, open, ready }) => {
      await open("book.pdf"); await ready(); assert.equal(await place(page), "1 of 300"); await toPage(page, 3); await until("3 of 300", async () => (await place(page)) === "3 of 300"); await sleep(300); assert.ok((await look(page, 3)).ink > .5);
      await snap(page, options === PHONE ? "book-phone" : "book-computer"); let most = 0;
      for (let n = 1; n <= 300; n += 2) { await toPage(page, n); await sleep(25); most = Math.max(most, await page.evaluate(() => [...document.querySelectorAll(".pdfViewer > .page")].filter((x) => x.querySelector("canvas")).length)); }
      await toPage(page, 300); await until("the last page is there", async () => (await place(page)) === "300 of 300" && await page.locator('.page[data-page-number="300"][data-loaded=true]').count() === 1);
      most = Math.max(most, await page.evaluate(() => [...document.querySelectorAll(".pdfViewer > .page")].filter((x) => x.querySelector("canvas")).length)); assert.ok(most > 3 && most <= 12, `${most} pages with a canvas`);
    });
  },
  "zoom: the buttons, the wheel and two fingers": async () => {
    await device(COMPUTER, async ({ page, open, ready, press }) => {
      await open("report.pdf"); await ready(); const start = await scale(page); await press("Larger"); await until("larger", async () => Math.abs(await scale(page) / start - 1.25) < .01); await press("Smaller"); await until("as before", async () => Math.abs(await scale(page) / start - 1) < .01);
      for (let i = 0; i < 9; i++) await press("Smaller"); await sleep(300); assert.ok(await page.evaluate(() => { const b = document.querySelector(".pdfbox > div")!, r = document.querySelector(".pdfViewer > .page")!.getBoundingClientRect(); return Math.abs(r.height - b.clientHeight) < 2; }), "the smallest shows the whole page");
      for (let i = 0; i < 9 && await scale(page) < start * .99; i++) await press("Larger"); await sleep(200); assert.ok(Math.abs(await scale(page) / start - 1) < .01, "on its way back it stops where the page fills the width");
      // The point under the mouse stays.
      await page.evaluate(() => { document.querySelector(".pdfbox > div")!.scrollTop = 300; }); await sleep(100); const at = () => page.evaluate(() => { const r = document.querySelector(".pdfViewer > .page")!.getBoundingClientRect(); return [(900 - r.x) / r.width, (500 - r.y) / r.height]; }), was = await at();
      await page.mouse.move(900, 500); await page.keyboard.down("Control"); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -20); await sleep(20); } await page.keyboard.up("Control"); await sleep(700);
      const grown = await scale(page) / start, is = await at(); assert.ok(grown > 2.5 && grown < 4, `the wheel: ${grown}`); assert.ok(Math.abs(is[0] - was[0]) < .01 && Math.abs(is[1] - was[1]) < .01, `the point stays: ${was} ${is}`);
      assert.equal(await page.evaluate(() => visualViewport!.scale), 1, "and Hwee itself does not grow"); await page.mouse.wheel(0, 100); await sleep(200); assert.ok(Math.abs(await scale(page) / start - grown) < .01, "the wheel alone scrolls");
    });
    await device(PHONE, async ({ page, open, ready }) => {
      await open("report.pdf"); await ready(); const start = await scale(page), at = () => page.evaluate(() => { const r = document.querySelector(".pdfViewer > .page")!.getBoundingClientRect(); return [(200 - r.x) / r.width, (400 - r.y) / r.height]; }), was = await at();
      await fingers(page, "touchstart", [[150, 400], [250, 400]]); for (const d of [60, 80, 110, 150]) assert.equal(await fingers(page, "touchmove", [[200 - d, 400], [200 + d, 400]]), true); await sleep(700);
      const is = await at(); assert.ok(Math.abs(await scale(page) / start - 3) < .06 && Math.abs(is[0] - was[0]) < .02 && Math.abs(is[1] - was[1]) < .02, `two fingers: ${await scale(page) / start}, ${was} ${is}`); assert.ok((await look(page)).ink > .5); await snap(page, "phone-pinched");
      assert.equal(await fingers(page, "touchmove", [[200, 400]]), false, "one finger scrolls");
      await fingers(page, "touchstart", [[50, 400], [350, 400]]); await fingers(page, "touchmove", [[190, 400], [210, 400]]); await sleep(600); assert.ok(Math.abs(await scale(page) / start - 1) < .02, `not smaller than the width of the phone: ${await scale(page) / start}`);
      // The phone turns.
      await page.setViewportSize({ width: 844, height: 390 }); await sleep(1200); await snap(page, "phone-turned"); const wide = await look(page); assert.ok(Math.abs(wide.left) < 1.5 && Math.abs(wide.right) < 1.5 && wide.sharp > .99, `turned: ${JSON.stringify(wide)}`);
    });
  },
  "the text can be selected": () => device(COMPUTER, async ({ page, open, ready }) => {
    await open("book.pdf"); await ready(); const r = (await page.locator(".textLayer span", { hasText: "Ti" }).first().boundingBox())!; // one line can be many pieces
    await page.mouse.move(r.x + 1, r.y + r.height / 2); await page.mouse.down(); await page.mouse.move(r.x + 420, r.y + r.height / 2, { steps: 8 }); await page.mouse.up(); await snap(page, "selected");
    const text = await page.evaluate(() => getSelection()!.toString()); assert.ok(text.normalize("NFC").includes(pdfs.VIET[0].slice(0, 30)), `selected: ${text}`);
  }),
  "scans in each kind of picture, and letters without a font": () => device(PHONE, async ({ page, open, ready, shut }) => {
    for (const name of ["scan-jpeg.pdf", "scan-jpeg2000.pdf", "scan-jbig2.pdf", "japanese.pdf"]) { await open(name); await ready(); const { ink } = await look(page); assert.ok(ink > .3 && ink < 60, `${name}: ${ink}`); await snap(page, name.slice(0, -4)); await shut(); }
  }),
  "page 1 of 60 MB is there before 10 MB came": () => device(PHONE, async ({ page, open, ready }) => {
    sent = 0; await open("heavy.pdf"); await ready(); const { ink } = await look(page); assert.ok(sent < 10 * MB && ink > .1, `${sent} bytes, ${ink}`); await sleep(1000); assert.ok(sent < 10 * MB, `and the rest waits until you scroll: ${sent}`); console.log(`  ${(sent / MB).toFixed(1)} MB of ${(MADE["heavy.pdf"].length / MB).toFixed(1)} MB`);
  }),
  "a PDF that does not open says why, and Download stays": () => device(PHONE, async ({ page, open, text, shut }) => {
    const cannot = "Hwee cannot show this PDF. Download it to open it in another app.";
    for (const [name, words] of Object.entries({ "locked.pdf": "This PDF has a password. Download it to open it in another app.", "broken.pdf": cannot, "empty.pdf": cannot, "no-page.pdf": cannot })) {
      await open(name); await page.waitForSelector(".panel.doc > .error"); await snap(page, name.slice(0, -4)); assert.equal(await page.locator(".panel.doc > .error").innerText(), words, name); assert.ok((await text()).includes("Download") && !await page.locator(".dochead .place, .dochead .ico").count(), name); assert.equal(page.workers().length, 0, "no worker is left"); await shut();
    }
  }),
  "a file that changed opens again, at the same page": () => device(PHONE, async ({ page, open, ready, text, press }) => {
    far = true; const path = join(dir, "changes.pdf"); await open("changes.pdf"); await ready(); await press("Larger"); await toPage(page, 2); await until("page 2", async () => (await place(page)) === "2 of 3");
    // The next part that it needs is one of the new file.
    writeFileSync(path, pdfs.report(6)); utimesSync(path, 1_700_000_000, 1_700_000_000.5); await press("Back"); await open("changes.pdf"); await page.waitForSelector(".panel.doc > .error"); await snap(page, "changed");
    assert.equal(await page.locator(".panel.doc > .error").innerText(), "This file changed. Open it again."); assert.ok((await text()).includes("Download")); await press("Open again"); await ready(); assert.equal(await place(page), "1 of 6");
  }),
  "a part that fails later keeps your page": () => device(COMPUTER, async ({ page, open, ready, press }) => {
    far = true; const path = join(dir, "heavy.pdf"), { mtimeMs } = statSync(path); await open("heavy.pdf"); await ready(); await toPage(page, 5); await until("page 5", async () => (await place(page)).startsWith("5 of"));
    for (let was = -1; was !== sent; await sleep(700)) was = sent; // the pages around it come first
    utimesSync(path, mtimeMs / 1000 + 60, mtimeMs / 1000 + 60); await toPage(page, 15); await page.waitForSelector(".panel.doc > .error"); assert.equal(page.workers().length, 0); await press("Open again"); await ready(); await until("page 15", async () => (await place(page)).startsWith("15 of")); assert.ok((await look(page, 15)).ink > 5);
  }),
  "a busy disk gets more tries, and then a sentence": () => device(COMPUTER, async ({ page, open, ready, press, shut }) => {
    far = true; busy = 2; await open("report.pdf"); await ready(); await shut();
    busy = 1e9; const n = asked.length, from = Date.now(); await open("report.pdf"); await page.waitForSelector(".panel.doc > .error"); assert.equal(await page.locator(".panel.doc > .error").innerText(), "The disk does not answer. Try again."); assert.ok(Date.now() - from < 8000); await sleep(1500);
    assert.equal(asked.slice(n).filter((a) => a.includes("/download")).length, 4, "four tries, and no more"); busy = 0; await press("Try again"); await ready();
    // Closed in the middle of the tries: nothing asks any more.
    await shut(); busy = 1e9; await open("report.pdf"); await until("it asks", () => busy < 1e9); await shut(); await sleep(200); const left = asked.length; await sleep(4500); assert.equal(asked.slice(left).filter((a) => a.includes("/download")).length, 0); busy = 0;
  }),
  "a login that ends in the middle of a PDF closes it, and after the login it opens again": async () => {
    for (const options of [PHONE, COMPUTER]) await device(options, async ({ page, open, ready }) => {
      far = true; await open("heavy.pdf"); await ready(); fx.locked = true; await toPage(page, 15); await page.waitForSelector("body.login"); assert.equal(await page.locator(".panel.doc").count(), 0, "only the login shows"); await until("no worker is left", () => page.workers().length === 0);
      fx.locked = false; await page.locator("#main input").fill("x"); await page.locator("#main button").first().click(); await page.waitForSelector(".filecard"); await open("heavy.pdf"); await ready(); assert.ok((await place(page)).startsWith("1 of")); assert.equal(await page.locator(".panel.doc > .error").count(), 0);
      // PDF.js in WebKit: when you scrolled in a PDF and closed it, it still hears the next text that you type, here the password, and finds no page. Nothing is wrong on the screen.
      said = said.filter((s) => !(s.startsWith("error: Argument 1 ('element') to Window.getComputedStyle") && s.endsWith(IN_PDF)));
    });
  },
  "nothing in a PDF runs, sends or loads": () => device(COMPUTER, async ({ page, open, ready }) => {
    await open("active.pdf"); await ready(); await sleep(500); const had = asked.length; await snap(page, "active");
    const links = await page.locator(".annotationLayer a[href]").evaluateAll((all) => (all as HTMLAnchorElement[]).map((a) => [a.getAttribute("href"), a.target, a.rel]));
    assert.deepEqual(links.filter(([href]) => href !== "#"), [["https://example.com/fine", "_blank", "noopener noreferrer"], ["mailto:a@example.com", "_blank", "noopener noreferrer"]]);
    assert.equal(await page.locator(".pdfbox :is(input, textarea, select, button, audio, video, iframe, form):visible").count(), 0, "a field is only a picture"); const tabs = page.context().pages().length;
    // Press everything that is no real link: once, and twice for a file inside.
    for (const s of await page.locator(".annotationLayer section:not(:has(a[href]:not([href='#']))):visible").all()) { await s.click({ force: true }); await s.dblclick({ force: true }).catch(() => {}); } await sleep(500);
    assert.deepEqual([await page.evaluate(() => (window as any).ran), page.context().pages().length, asked.slice(had).filter((a) => !a.includes("/download") && !a.startsWith("/pdf/")), page.url()], [undefined, tabs, [], `${url}/#/s/acme/${id}`]); assert.equal(await place(page), "2 of 2", "only the link to page 2 went there");
  }),
  "what the policy refuses is seen here, in the page and in the worker": () => device(COMPUTER, async ({ page, open, ready }) => {
    const seen = async (what: RegExp) => { await until(`${what} is not in: ${said.join(" | ")}`, () => said.some((s) => what.test(s)), 3000); };
    await page.evaluate(() => void setTimeout(() => { try { new Function("return 1"); } catch {} })); /* later, because the policy sleeps while Playwright itself runs code */ await seen(/^policy: script-src eval$/); said = [];
    forced = true; await open("report.pdf"); await ready(); // "console" is WebKit
    for (const what of [/^policy, in the worker: script-src eval$/, /^policy, in the worker: script-src wasm-eval$/, /^(policy, in the worker: connect-src|console: Refused to connect to) https:\/\/example\.com\/asked/, /^(policy, in the worker: script-src-elem|console: Refused to load) https:\/\/example\.com\/loaded\.js/]) await seen(what);
    said = said.filter((s) => !/^policy, in the worker: |^console: Refused to (connect to|load) https:\/\/example\.com\//.test(s));
  }),
  "a large plan stays within what a phone can draw": () => device(PHONE, async ({ page, open, ready, press }) => {
    await open("plan.pdf"); await ready(); await snap(page, "plan"); const areas = () => page.evaluate(() => [...document.querySelectorAll(".pdfViewer canvas")].map((c) => (c as HTMLCanvasElement).width * (c as HTMLCanvasElement).height)), first = await look(page); assert.ok(first.ink > .3, `${first.ink}`);
    for (let i = 0; i < 18; i++) await press("Larger"); await sleep(1500); const all = await areas(); assert.ok(all.length > 0 && Math.max(...all) <= 5_242_880, `${all}`); assert.ok(await scale(page) > 6, "it goes to 500%"); await snap(page, "plan-larger");
  }),
  "closing at any moment, and another PDF at once": () => device(COMPUTER, async ({ page, open, ready, shut }) => {
    for (const ms of [0, 10, 30, 60, 100, 150, 250, 400, 700]) for (const name of ["heavy.pdf", "book.pdf"]) { await open(name); await sleep(ms); await shut(); }
    await open("heavy.pdf"); await sleep(40); await shut(); await open("report.pdf"); await ready(); assert.equal(await place(page), "1 of 4"); assert.equal(page.workers().length, 1, "one worker, for the one that you see"); await shut(); await until("no worker is left", () => page.workers().length === 0); await sleep(500);
  }),
  "a worker in the middle of long work is ended a second after you close": () => device(COMPUTER, async ({ page, open, ready, shut }) => {
    await page.evaluate(() => { const real = Worker.prototype.terminate, ends: number[] = (window as any).ends = []; Worker.prototype.terminate = function () { ends.push(Date.now()); real.call(this); }; });
    const ends = () => page.evaluate(() => (window as any).ends as number[]), closeBusy = async () => { await open("slow.pdf"); await page.waitForSelector(".pdfViewer > .page"); await sleep(150); const from = Date.now(); await shut(); return from; };
    const from = await closeBusy(); await until("it is ended", async () => (await ends()).length > 0, 20_000); const after = (await ends())[0] - from; assert.ok(after < 1600, `ended after ${after} ms`);
    await until("it is gone", () => page.workers().length === 0, 3000); console.log(`  ended after ${after} ms, gone after ${Date.now() - from} ms`); // Chromium itself gives it two seconds more
    // Another PDF is open by then, and its worker goes on.
    await closeBusy(); await open("book.pdf"); await ready(); await until("only its own worker", () => page.workers().length === 1, 5000); await sleep(1200); assert.equal((await ends()).length, 2, "one end for each PDF that was closed");
    await toPage(page, 200); await until("page 200 is drawn", async () => (await place(page)) === "200 of 300" && await page.locator('.page[data-page-number="200"] canvas').count() > 0 && (await look(page, 200)).ink > .5); assert.equal(page.workers().length, 1);
  }),
  "Download saves the same bytes": async () => {
    for (const options of [PHONE, COMPUTER]) await device(options, async ({ page, open, ready }) => {
      await open("report.pdf"); await ready(); const come = page.waitForEvent("download"), b = page.locator(".dochead a.copy"); await (options.hasTouch ? b.tap() : b.click()); const got = await come;
      assert.equal(got.suggestedFilename(), "report.pdf"); assert.ok(readFileSync((await got.path())!).equals(MADE["report.pdf"]), "each byte"); assert.equal(await place(page), "1 of 4", "and the reader stays");
    });
  },
  "without its script it says so": () => device(COMPUTER, async ({ page, open, text }) => {
    await page.route(/\/assets\/pdf-/, (r) => r.abort()); await open("report.pdf"); await page.waitForSelector(".panel.doc > .error"); assert.ok((await text()).includes("The PDF reader did not load. Reload the page, or download the file.") && (await text()).includes("Download")); said = said.filter((s) => !/ERR_FAILED|Failed to load|pdf-/.test(s));
  }),
};
console.log(engine.name(), browser.version()); let bad = 0, ran = 0;
for (const [name, run] of Object.entries(checks)) {
  if (!name.includes(only)) continue;
  said = []; far = false; busy = 0; forced = false; fx.locked = false; ran++; const from = Date.now();
  try { await run(); assert.deepEqual(said, [], "the browser says nothing"); console.log(`ok    ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log(`WRONG ${name}\n${String((e as Error).message).split("\n").slice(0, 14).map((l) => `      ${l}`).join("\n")}${said.length ? `\n      said: ${said.slice(0, 6).join(" | ")}` : ""}`); }
}
await browser.close(); fx.stop(); rmSync(dir, { recursive: true, force: true });
console.log(bad || !ran ? `${bad} of ${ran} are wrong` : `ok, ${ran} checks`); process.exitCode = bad || !ran ? 1 : 0;
