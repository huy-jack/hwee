/** Checks each movement of the page: that it runs, how long it takes, that it stops halfway when asked twice, and that "Off" stops all of them. Pictures of the middle of each one go to --out. With --webkit: the same in the engine of Safari. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, type BrowserContextOptions, type Page } from "playwright-core";
import { readPage, sendFile } from "../src/static.ts";
import * as data from "./data.ts";
import { Fixture } from "./fixture.ts";

const { ID } = data, OUT = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? join(tmpdir(), "page-motion"), files = readPage(join(import.meta.dirname, ".."));
mkdirSync(OUT, { recursive: true });
const browser = await (process.argv.includes("--webkit") ? webkit : chromium).launch(), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAC = { viewport: { width: 1440, height: 900 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" as const };
type Move = { name: string; on: string; ms: number };
async function open(options: BrowserContextOptions, hash = "#/") {
  const fx = new Fixture((path, req, res) => !path.startsWith("/api/") && (sendFile(files, req, res, path) || (res.writeHead(404).end(), true))), url = await fx.start(), errors: string[] = [];
  fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "How do I test it?", uuid: "u1" }, { kind: "text", text: data.commands, uuid: "a1" }] };
  const page = await (await browser.newContext(options)).newPage(); page.setDefaultTimeout(4000);
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load|interactive-widget/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${url}/${hash}`); await page.waitForSelector(hash === "#/" || !hash ? ".row" : "#main .top"); await sleep(400);
  const go = async (to: string) => { await page.evaluate((h) => { location.hash = h; }, to); await sleep(400); };
  return { page, fx, go, done: async () => { assert.deepEqual(errors, []); await page.context().close(); fx.stop(); } };
}
/** Does `act`, holds everything that then moves at its middle, takes a picture, and lets it go on. Endless circles do not count. */
async function middle(page: Page, name: string, act: () => Promise<unknown>): Promise<Move[]> {
  await page.waitForFunction(() => document.getAnimations().every((x) => x.effect!.getComputedTiming().iterations === Infinity)); // what the step before started
  await page.evaluate(() => {
    const w = window as any; w.moves = [];
    const look = () => { for (const a of document.getAnimations()) { const e = a.effect as KeyframeEffect, t = e.getComputedTiming(); if (a.playState !== "running" || t.iterations === Infinity) continue; a.pause(); a.currentTime = Number(t.duration) / 2; w.held.push(a); w.moves.push({ name: (a as any).animationName ?? (a as any).transitionProperty, on: `${e.target!.id || e.target!.className || e.target!.tagName}${e.pseudoElement ?? ""}`, ms: Number(t.duration) }); } w.raf = requestAnimationFrame(look); };
    w.held = []; look();
  });
  await act(); await sleep(250);
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: "allow" });
  const moves = await page.evaluate(() => { const w = window as any; cancelAnimationFrame(w.raf); for (const a of w.held) a.finish(); return w.moves; });
  await sleep(150);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.glide), undefined, `${name}: the movement ends`);
  return moves;
}
const has = (moves: Move[], name: string, on: RegExp, ms: number) => assert.ok(moves.some((m) => m.name === name && on.test(m.on) && m.ms === ms), `${name} on ${on} in ${ms} ms, but: ${JSON.stringify(moves)}`);
const none = (moves: Move[], what: string) => assert.deepEqual(moves, [], what);
const run = (page: Page, what: string, n = 0) => page.locator(".code").nth(n).locator(`.runs button:has(span:text-is("${what}"))`);

async function windows(options: BrowserContextOptions, as: string) {
  const phone = options === PHONE, { page, fx, done } = await open(options, `#/s/acme/${ID.idle}`), ask = () => page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }).then(() => run(page, "Run", 1).click());
  const into = await middle(page, `${as}window-in`, ask); has(into, "rise", /dialog/, 200); has(into, "fade", /dialog|backdrop/i, 200);
  const cancel = page.locator("#dialog .btn").first(), out = await middle(page, `${as}window-out`, async () => { await cancel.click(); assert.match(await page.locator("#dialog").innerText(), /Run this command/, "a window keeps its content while it fades"); }); has(out, "sink", /dialog/, 150);
  assert.equal(await page.locator("#dialog").evaluate((d) => d.childElementCount), 0, "then the content is gone");
  await ask(); await page.keyboard.press("Escape"); await ask(); await sleep(400); assert.ok(await page.locator("#dialog[open] .danger").isVisible(), "closed and opened at once: it is open"); await page.keyboard.press("Escape"); await sleep(300); assert.equal(await page.locator("#dialog").isVisible(), false);
  fx.fail(`POST /api/sessions/${ID.idle}/run`, "Too many shells."); const note = await middle(page, `${as}notice-in`, async () => { await run(page, "Run").click(); await page.waitForSelector("#toast:not([hidden])"); }); has(note, "opacity", /toast/, 200);
  assert.equal(await page.locator("#toast").isVisible(), true); has(await middle(page, `${as}notice-out`, async () => { await page.waitForSelector("#toast[hidden]", { state: "attached", timeout: 6000 }); }), "opacity", /toast/, 150); assert.equal(await page.locator("#toast").isVisible(), false);
  const sizes = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#dialog, #dialog *")].map((n) => [n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight].join()));
  for (const [name, open] of [["menu", () => page.click("#topaction button")], ["search", () => page.keyboard.press("Control+k")], ...(phone ? [["changes", () => page.click("#topaction button").then(() => page.click(".tiles [data-kind=diff]"))] as const] : [])] as const) {
    await open(); await sleep(400); assert.ok(await page.locator("#dialog[open]").isVisible()); const was = await sizes(); let now: string[] = [];
    has(await middle(page, `${as}${name}-escape`, async () => { await page.keyboard.press("Escape"); await sleep(60); now = await sizes(); }), "sink", /dialog/, 150); assert.deepEqual(now, was, `${name}: nothing in it changes its place while it fades`);
  }
  assert.equal(await page.locator("#dialog").evaluate((d) => d.childElementCount), 0); await done();
}
const tests: Record<string, () => Promise<void>> = {
  "windows and notices": () => windows(MAC, ""), "windows and notices on a phone": () => windows(PHONE, "phone-"),
  async "what never moves"() {
    const { page, go, done } = await open(MAC), still = async (name: string, act: () => Promise<unknown>) => none(await middle(page, `still-${name}`, act), name);
    await still("arrow-keys", async () => { for (let n = 0; n < 5; n++) await page.keyboard.press("ArrowDown"); }); assert.ok(await page.locator(".picked").count());
    await page.click("#find"); await sleep(300); await still("search", async () => { await page.keyboard.type("copy"); await sleep(100); }); await page.keyboard.press("Escape");
    await go(`#/s/acme/${ID.idle}`); await page.locator("#foot textarea").focus(); await sleep(300); await page.keyboard.type("/"); await sleep(300); await still("typing", async () => { await page.keyboard.type("re"); await sleep(100); });
    await done();
  },
  async "text that streams in does not move"() {
    const { page, fx, done } = await open(MAC, `#/s/acme/${ID.idle}`);
    none(await middle(page, "still-stream", async () => { for (const text of ["Now ", "I look ", "at it. "]) { fx.send(ID.idle, { type: "delta", text }); await sleep(40); } fx.send(ID.idle, { type: "item", item: { kind: "text", text: "Now I look at it.\n\n```bash\nls\n```", uuid: "a9" } }); await page.waitForFunction(() => /Now I look/.test(document.querySelector("#log")!.textContent!)); }), "stream"); await done();
  },
  async "side panels"() {
    const { page, done } = await open(MAC, `#/s/acme/${ID.idle}`), wide = () => page.evaluate(() => ["#side", "#main", "#review"].map((s) => (document.querySelector(s) as HTMLElement).offsetWidth));
    assert.equal((await wide())[2], 320, "the right sidebar is open"); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("#review")!).animationName), "none", "it came by itself, so it did not slide");
    has(await middle(page, "side-out", () => page.click("#views [data-kind=side]")), "right", /old\(review\)/, 150); const before = await wide(); assert.equal(before[2], 0);
    has(await middle(page, "side-in", () => page.click("#views [data-kind=side]")), "right", /review/, 200); await page.click("#views [data-kind=side]"); await sleep(300); assert.deepEqual(await wide(), before);
    has(await middle(page, "review-in", () => page.click("#views [data-kind=diff]")), "right", /review/, 200);
    has(await middle(page, "review-out", () => page.keyboard.press("Escape")), "right", /old\(review\)/, 150); assert.deepEqual(await wide(), before, "the page is as before");
    has(await middle(page, "list-out", () => page.click("#hide")), "left", /old\(side\)/, 150); assert.equal((await wide())[0], 0); assert.equal(await page.evaluate(() => document.activeElement?.className), "ico show");
    has(await middle(page, "list-in", () => page.click(".top .show")), "left", /side/, 200); assert.deepEqual(await wide(), before);
    for (let n = 0; n < 6; n++) await page.keyboard.press("Control+b"); await sleep(500); assert.deepEqual(await wide(), before, "pressed six times: as before");
    await page.click("#views [data-kind=side]"); await sleep(300); const both = await wide(), into = await middle(page, "focus-in", () => page.keyboard.press("Control+Shift+Period")); has(into, "left", /old\(side\)/, 150); has(into, "right", /old\(review\)/, 150); const alone = await wide(); assert.deepEqual([alone[0], alone[2]], [0, 0]);
    has(await middle(page, "focus-out", () => page.keyboard.press("Control+Shift+Period")), "left", /side/, 200); assert.deepEqual(await wide(), both, "after focus mode: as before"); for (let n = 0; n < 6; n++) await page.keyboard.press("Control+Shift+Period"); await sleep(500); assert.deepEqual(await wide(), both, "pressed six times: as before"); await page.click("#views [data-kind=side]"); await sleep(300);
    await page.click("#views [data-kind=diff]"); await sleep(250); none((await middle(page, "review-other", () => page.click("#views [data-kind=pull], #views [data-kind=side]"))).filter((m) => m.name === "right"), "another content does not slide");
    await done();
  },
  async "pages on a phone"() {
    const { page, go, done } = await open(PHONE), row = page.locator(`#list [data-id="${ID.idle}"] a`).first(), at = () => page.evaluate(() => location.hash);
    has(await middle(page, "page-in", () => row.tap()), "page", /new\(root\)/, 250); assert.match(await at(), /#\/s\//);
    has(await middle(page, "page-out", () => page.locator("#main .back").tap()), "page", /old\(root\)/, 200); assert.equal(await at(), "#/");
    await row.tap(); await sleep(450); none(await middle(page, "swipe-back", () => page.goBack()), "going back without a tap does not move"); none(await middle(page, "swipe-forward", () => page.goForward()), "nor forward");
    await go("#/settings"); has(await middle(page, "section-in", () => page.locator('#main a[href="#/settings/look"]').tap()), "page", /new\(root\)/, 250); has(await middle(page, "section-out", () => page.locator("#main .back").tap()), "page", /old\(root\)/, 200);
    await go("#/"); await row.tap(); await page.goBack(); await sleep(500); assert.equal(await page.locator("#list").isVisible(), true, "back in the middle of it: the list"); assert.equal(await page.evaluate(() => document.documentElement.dataset.glide), undefined); await done();
  },
  async "a swipe back to the page the app opened with"() { // that page is "/", without "#/"
    const { page, done } = await open(PHONE, ""), row = page.locator(`#list [data-id="${ID.idle}"] a`).first(); assert.equal(await page.evaluate(() => location.hash), "");
    await row.tap(); await sleep(450); none(await middle(page, "swipe-back-first", () => page.goBack()), "going back without a tap does not move"); assert.equal(await page.evaluate(() => location.hash), ""); assert.equal(await page.locator("#list").isVisible(), true);
    await row.tap(); await sleep(450); has(await middle(page, "page-out-first", () => page.locator("#main .back").tap()), "page", /old\(root\)/, 200); await done();
  },
  async "a page on a Mac does not move"() { const { page, done } = await open(MAC); none((await middle(page, "mac-page", () => page.locator(`#list [data-id="${ID.idle}"] a`).first().click())).filter((m) => /root|page/.test(m.on + m.name)), "no page movement"); await done(); },
  async "runs and buttons"() {
    for (const [name, options] of [["mac", MAC], ["phone", PHONE]] as const) {
      const { page, fx, done } = await open(options, `#/s/acme/${ID.idle}`), top = () => page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; });
      await top(); await sleep(300); // the button to the newest message comes
      none((await middle(page, `run-${name}-rest`, async () => {})), "nothing moves by itself");
      await run(page, "Run").click(); fx.send(ID.idle, { type: "item", item: { kind: "shell", id: "s1", command: "npm test", output: "", running: true } }); await page.waitForSelector(".runs .wait"); await sleep(200); await top();
      assert.equal(await page.locator(".runs .wait").first().evaluate((n) => getComputedStyle(n, "::before").animationName), "turn"); await page.screenshot({ path: join(OUT, `run-${name}-works.png`) });
      has(await middle(page, `run-${name}-ends`, async () => { fx.send(ID.idle, { type: "shell", id: "s1", output: "ok", failed: false }); await page.waitForSelector(".runs .done"); }), "fade", /done/, 150);
      const button = await run(page, "Edit", 1).boundingBox(); await page.mouse.move(button!.x + 5, button!.y + 5); has(await middle(page, `press-${name}`, () => page.mouse.down()), "opacity", /copy/, 100); await page.mouse.up(); await done();
    }
  },
};
for (const [name, extra, off] of [["off in the settings", {}, true], ["less motion on the device", { reducedMotion: "reduce" as const }, false]] as const) tests[name] = async () => {
  for (const options of [MAC, PHONE]) {
    const { page, fx, go, done } = await open({ ...options, ...extra }, "#/settings/look"), phone = options === PHONE;
    if (off) { await page.locator('fieldset:has(legend:text-is("Motion")) label:has(span:text-is("Off"))').click(); await page.screenshot({ path: join(OUT, `setting-${phone ? "phone" : "mac"}.png`) }); }
    await go("#/"); const row = page.locator(`#list [data-id="${ID.idle}"] a`).first();
    none(await middle(page, "off", async () => {
      await row.click(); await page.waitForSelector(".runs button"); await page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); await run(page, "Run", 1).click(); await page.locator("#dialog .btn").first().click(); assert.equal(await page.locator("#dialog").isVisible(), false); await sleep(50); assert.equal(await page.locator("#dialog").evaluate((d) => d.childElementCount), 0, "no old content stays");
      if (!phone) { await page.click("#views [data-kind=diff]"); await page.keyboard.press("Escape"); await page.click("#hide"); await page.click(".top .show"); }
      if (phone) return page.locator("#main .back").tap();
      fx.fail(`POST /api/sessions/${ID.idle}/run`, "Too many shells."); await run(page, "Run").click(); await page.waitForSelector("#toast:not([hidden])");
    }), `${name}: nothing moves`);
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0, "no circle turns"); await done();
  }
};
const failed = (await Promise.all(Object.entries(tests).map(async ([name, test]) => { try { await test(); console.log("ok", name); return 0; } catch (e: any) { console.log("FAILED", name, "\n ", String(e.stack).split("\n").slice(0, 9).join("\n  ")); return 1; } }))).reduce<number>((a, b) => a + b, 0);
await browser.close(); console.log(failed ? `${failed} failed` : "all pass", `Pictures in ${OUT}`); process.exit(failed ? 1 : 0);
