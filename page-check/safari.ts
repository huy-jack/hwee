/** What only the engine of the iPhone can show: the place you read stays when earlier messages come in, and the comment bar stays at the bottom, and a diagram is drawn. Run in the Playwright container, as `motion.ts --webkit`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, webkit } from "playwright-core";
import { readPage, sendFile } from "../src/static.ts";
import type { Item } from "../src/transcript.ts";
import * as data from "./data.ts";
import { Fixture } from "./fixture.ts";

// The real rule of the server: the worker and the pictures of the diagrams have to work with it.
const CSP = readFileSync(join(import.meta.dirname, "../server.ts"), "utf8").match(/"content-security-policy", "([^"]+)"/)![1];

const files = readPage(join(import.meta.dirname, "..")), browser = await (process.argv.includes("--webkit") ? webkit : chromium).launch(), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
const fx = new Fixture((path, req, res) => { res.setHeader("content-security-policy", CSP); return !path.startsWith("/api/") && (sendFile(files, req, res, path) || (res.writeHead(404).end(), true)); }), url = await fx.start(), id = data.ID.idle;
const text = (n: number): Item => ({ kind: "text", uuid: `x${n}`, text: `Answer ${n}. ${"One more line of text for this answer. ".repeat(6)}` }), page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
page.setDefaultTimeout(4000);
let part = 0;
fx.snapshot[id] = { items: Array.from({ length: 12 }, (_, n) => text(n + 30)) };
fx.on.set(`GET /api/sessions/${id}/earlier`, (_: unknown, u: URL) => (u.searchParams.has("peek") ? { more: true } : { items: [{ kind: "user", text: `Question ${++part}` }, ...Array.from({ length: 6 }, (_, n) => text(part * 100 + n))], before: part < 3 ? `at:${part}` : null }));
await page.goto(`${url}/#/s/acme/${id}`); await page.waitForSelector("#log .md"); await sleep(400);
for (let n = 1, first = "Answer 30."; n <= 3; n++) {
  await page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); await sleep(100);
  const top = () => page.locator("#log > .md", { hasText: first }).evaluate((x) => x.getBoundingClientRect().top), was = await top();
  await page.locator(".earlier button").tap(); await page.waitForFunction((q) => document.querySelector("#log")!.textContent!.includes(q), `Question ${n}`); await sleep(300);
  assert.ok(Math.abs((await top()) - was) <= 1, `page ${n}: what you read moved from ${was} to ${await top()}`);
  first = `Answer ${n * 100}.`;
}
await page.locator("#newest button").tap(); await sleep(600);
assert.ok(await page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight < 2; }), "the round button goes to the end");
// A long file, so the bar has to stick.
fx.on.set("GET /api/diff", { text: `@@ -1,90 +1,90 @@\n${Array.from({ length: 90 }, (_, n) => `+const line${n} = ${n};`).join("\n")}`, cut: false });
await page.locator("#topaction button").first().tap(); await page.locator(".tiles [data-kind=diff]").tap(); await sleep(400); await page.locator('.tree button:has(span:text-is("total.ts"))').tap(); await sleep(400);
await page.waitForSelector(".lines .c-word"); // the worker of the colours runs here, with the real rule
await page.locator(".lines > div > button").nth(4).tap(); assert.ok(await page.locator(".remark textarea").evaluate((x) => x === document.activeElement), "the box has the cursor"); await page.keyboard.type("Why?"); await page.locator('.remark button:text-is("Add comment")').tap(); await sleep(300);
const gap = () => page.evaluate(() => { const b = document.querySelector(".remarkbar")!.getBoundingClientRect(), p = document.querySelector(".remarkbar")!.closest(".panel")!.getBoundingClientRect(); return Math.round(p.bottom - b.bottom); });
if (out) await page.screenshot({ path: `${out}-start.png` });
assert.ok(Math.abs(await gap()) <= 1, `at the start the bar is ${await gap()} px from the bottom`);
await page.evaluate(() => { document.querySelector(".remarkbar")!.closest(".panel")!.scrollTop = 1e6; }); await sleep(200); if (out) await page.screenshot({ path: `${out}-end.png` });
assert.ok(Math.abs(await gap()) <= 1, `at the end the bar is ${await gap()} px from the bottom`);
const over = await page.evaluate(() => document.querySelector(".remarkbar")!.getBoundingClientRect().top - document.querySelector(".file .next")!.getBoundingClientRect().bottom); assert.ok(over >= 0, `the bar covers the Next button by ${-over} px`);
// Diagrams: drawn, with the letters of the page, and saved as a picture.
const said: string[] = []; page.on("console", (m) => { if (m.type() === "error") said.push(m.text()); });
fx.snapshot[id] = { items: [data.flow, ...Object.values(data.kinds)].map((t, n) => ({ kind: "text", uuid: `d${n}`, text: t })) };
await page.goto(`${url}/#/`); await sleep(200); await page.goto(`${url}/#/s/acme/${id}`);
await page.waitForFunction((n) => document.querySelectorAll(".drawn img").length === n, Object.keys(data.kinds).length + 1, { timeout: 20_000 });
const flat = await page.locator(".drawn img").evaluateAll(async (all) => { const bad: number[] = []; for (const [n, x] of (all as HTMLImageElement[]).entries()) { await x.decode(); if (x.getBoundingClientRect().height < 40) bad.push(n); } return bad; });
assert.deepEqual([flat, said], [[], []], "every diagram has a picture, and the browser blocks nothing");
await page.locator(".drawn").first().tap(); await page.waitForSelector(".big .area img"); await sleep(300); if (out) await page.screenshot({ path: `${out}-diagram.png` });
assert.ok(await page.locator(".big .area").evaluate((a) => { const i = a.querySelector("img")!.getBoundingClientRect(), b = a.getBoundingClientRect(); return i.width > 100 && i.left >= b.left && i.right <= b.right + 1 && i.bottom <= b.bottom + 1; }), "the large view shows all of it");
console.log("ok"); await browser.close(); fx.stop();
