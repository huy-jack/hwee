/**
 * Notifications from end to end: a real Hwee, `public/sw.js` in a real Chromium, and the buttons back to the session.
 *   node page-check/pushes.ts [--out=folder for the picture]
 * Two things are not real: the service that runs the sessions, so that no Claude is needed, and the push service, which hands each message to the browser.
 */
import "../scripts/fresh-state.ts";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNet, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { fakePush } from "../scripts/fake-push.ts";
import { fakeTailscale } from "../scripts/fake-tailscale.ts";
import { hashPassword } from "../src/login.ts";
import type { Session } from "../src/sessions.ts";
import { socketAt } from "../src/socket.ts";

const ROOT = join(import.meta.dirname, ".."), dir = mkdtempSync(join(tmpdir(), "hwee-push-")), state = join(dir, "state"), PASSWORD = "test-only-1", out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
let faults = 0; const check = (is: unknown, what: string) => { console.log(`${is ? "ok   " : "FAULT"} ${what}`); if (!is) faults++; }, pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (is: () => unknown, ms = 8_000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(40)) if (await is()) return true; return false; };
const port = await new Promise<number>((done) => { const s = createNet().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
mkdirSync(state); mkdirSync(join(dir, "claude")); writeFileSync(join(dir, "bin"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
writeFileSync(join(state, "password"), hashPassword(PASSWORD)); writeFileSync(join(state, "settings.json"), JSON.stringify({ updates: "off" }));
writeFileSync(join(state, "profiles.json"), JSON.stringify({ profiles: [{ id: "main", name: "Main", dir: join(dir, "claude"), colour: "pink" }] }));

/* ---------- the service that runs the sessions ---------- */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, answers: string[] = []; let broken = false; const open = new Map<number, Session>();
const session = (n: number, command?: string): Session => ({ id: id(n), profile: "main", title: `Session ${n}`, cwd: dir, control: "full", status: command ? "needs-you" : "busy", updatedAt: Date.now(), answeredAt: 0, line: "", prs: [], ...(command && { ask: { requestId: `r${n}`, tool: "Bash", text: command, whole: true, more: 0 } }) });
const sessions = createServer(async (req, res) => {
  const say = (status: number, value: object) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value)), at = req.url!.match(/^\/api\/sessions\/([^/]+)\/answer$/);
  let text = ""; for await (const part of req.setEncoding("utf8")) text += part;
  if (!at) return say(200, { sessions: [...open.values()], limits: [], moves: [], part: "", started: 0 });
  if (broken) return void req.socket.destroy();
  const n = Number(at[1].slice(-12)), { requestId, decision } = JSON.parse(text);
  if (open.get(n)?.ask?.requestId !== requestId) return say(409, { error: "This request was already answered." });
  answers.push(`${n} ${requestId} ${decision}`); open.set(n, session(n)); say(200, {});
});
await new Promise<void>((done) => sessions.listen(socketAt(state, port), done));

/* ---------- Hwee ---------- */
const push = await fakePush(), { endpoint, keys } = push.device("phone");
const redirect = `import https from "node:https"; import http from "node:http"; import { syncBuiltinESMExports } from "node:module"; https.request = (to, then) => http.request({ host: "127.0.0.1", port: ${push.port}, path: to.path, method: to.method, headers: to.headers, agent: false }, then); syncBuiltinESMExports();`;
const server = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(redirect)}`, join(ROOT, "server.ts")], { env: { ...process.env, HOME: dir, DASHBOARD_STATE_DIR: state, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_TAILSCALE: fakeTailscale().command, DASHBOARD_CLAUDE_BIN: join(dir, "bin"), DASHBOARD_PUSH_POLL_MS: "100" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise<void>((done, fail) => { server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`))); });
server.removeAllListeners("exit");

const browser = await chromium.launch({ channel: "chromium", args: ["--no-sandbox"] }); // the small one shows no notifications
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["notifications"] }), page = await context.newPage(), origin = `http://127.0.0.1:${port}`;
  // There is no push service for this browser, so it gets an address of ours. All after it is real.
  await page.addInitScript(({ endpoint, keys }) => { const sub = { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: async () => true }; PushManager.prototype.getSubscription = async () => sub as any; }, { endpoint, keys });
  for (const n of [1, 2, 3, 4, 5, 6, 7]) open.set(n, session(n));
  await page.goto(`${origin}/`); await page.locator("#main input").fill(PASSWORD); await page.locator("#main button").first().click(); await page.locator("#main input[type=password]").waitFor({ state: "detached" });
  await page.locator("#bell").click(); const choice = page.locator('#dialog label:has-text("Allow and Deny") input'); await choice.waitFor(); check(!(await choice.isChecked()), "the buttons are off at first"); await choice.click();
  const saved = () => JSON.parse(readFileSync(join(state, "push.json"), "utf8")).devices[0]; check(await until(() => saved()?.buttons === true), "your choice is saved for this device"); await page.locator("#dialog").getByText("a short command with its buttons").waitFor(); check(await choice.isChecked(), "and the page shows it on"); await pause(400) /* the switch moves */; if (out) { mkdirSync(out, { recursive: true }); await page.screenshot({ path: join(out, "choice.png") }); }
  await page.locator("#dialog .panelhead button").first().click();

  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker"), cdp = await context.newCDPSession(page);
  const found = new Promise<string>((done) => cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations: [r] }) => { if (r) done(r.registrationId); })); await cdp.send("ServiceWorker.enable"); const registrationId = await found;
  await worker.evaluate(() => { const w = self as any; w.icon = []; w.navigator.setAppBadge = async (n: number) => { w.icon.push(n); if (w.ill) throw new Error("no icon"); }; });
  const icon = () => worker.evaluate(() => (self as any).icon.at(-1)), looks = () => worker.evaluate(() => (self as any).icon.length), deliver = (data: string) => cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data });
  const shown = (n: number): Promise<{ title: string; body: string; buttons: string[] }[]> => worker.evaluate(async (tag) => (await (self as any).registration.getNotifications({ tag })).map((x: any) => ({ title: x.title, body: x.body, buttons: x.actions.map((a: any) => a.title) })), id(n));
  /** Claude asks, Hwee sees it twice, encrypts the note and sends it, and the browser gets it. */
  const ask = async (n: number, command: string) => { open.set(n, session(n, command)); if (!await until(() => push.got.length)) throw new Error(`No notification for session ${n}`); for (const { note } of push.got.splice(0)) await deliver(JSON.stringify(note)); await until(async () => (await shown(n)).length); return (await shown(n))[0]; };
  /** What the browser does when you press: the same event with the real notification. */
  const press = (n: number, action: string) => worker.evaluate(async ([tag, action]) => {
    const w = self as any, [notification] = await w.registration.getNotifications({ tag }), e = new w.NotificationEvent("notificationclick", { notification, action }); let work: Promise<unknown> = Promise.resolve();
    e.waitUntil = (p: Promise<unknown>) => { work = p; }; w.dispatchEvent(e); await work;
  }, [id(n), action]);

  let x = await ask(1, "npm test"); check(x.title === "Session 1" && x.body === "npm test\nAsks to run a command · Main" && x.buttons.join() === "Deny,Allow", `the whole command, Deny and Allow: ${JSON.stringify(x)}`); check(await icon() === 1, "1 on the icon");
  x = await ask(2, "npm run build"); check(await icon() === 2, "2 on the icon");
  const list = await page.evaluate(() => fetch("/api/sessions?profile=main").then((r) => r.json())), here = list.sessions.filter((s: Session) => s.status === "needs-you").length; check(here === 2 && list.waiting.main === here, `the notifications and the list count the same: ${list.waiting.main} and ${here}`);
  await press(1, "allow"); check(answers.join() === "1 r1 allow", `with the login of this device it answers its own request, not the newest: ${answers}`); check(!(await shown(1)).length && (await shown(2)).length === 1, "it is gone, and the other one stays");
  await press(2, "deny"); check(answers.at(-1) === "2 r2 deny", "Deny denies"); check(!(await shown(2)).length, "nothing is left of it");
  x = await ask(3, "rm -rf build"); check(!x.buttons.length && !x.body.includes("rm"), `a risky command: no buttons, and the command stays private: ${x.body}`);
  check(await icon() === 1, "two answers later the next notification has the right number again");

  await ask(4, "npm run lint"); open.set(4, session(4)); await press(4, "allow"); [x] = await shown(4); check(x?.body === "This request was already answered. Tap to open the session." && !x.buttons.length, `answered on another device: ${x?.body}`);
  await ask(5, "npm run e2e"); await worker.evaluate(() => { const w = self as any; w.real = w.fetch; w.fetch = async () => { throw new TypeError("Failed to fetch"); }; }); await press(5, "allow"); [x] = await shown(5); check(x?.body.startsWith("Hwee gave no clear reply, so it is not sure"), `no connection: ${x?.body}`); await worker.evaluate(() => { const w = self as any; w.fetch = w.real; });
  open.set(8, session(8)); await pause(400); await ask(8, "npm run slow"); broken = true; await press(8, "allow"); broken = false; [x] = await shown(8); check(x?.body.startsWith("Hwee gave no clear reply"), `the session service stops in the middle: ${x?.body}`);
  await ask(6, "npm run docs"); const cookies = await context.cookies(), before = answers.length; await context.clearCookies(); await press(6, "allow"); [x] = await shown(6); check(x?.body.startsWith("You are logged out on this device") && answers.length === before, `a device without a login can allow nothing: ${x?.body}`); await context.addCookies(cookies);

  await worker.evaluate(() => { (self as any).ill = true; }); const count = await looks(); x = await ask(7, "npm run shots"); check(x && await looks() === count + 1, "an icon that fails does not hold up the notification"); await worker.evaluate(() => { (self as any).ill = false; });
  await deliver(JSON.stringify({ title: "Test", body: "x", tag: "t", url: "/" })); await pause(200); check(await looks() === count + 1, "a notification without a number leaves the icon alone");
  await deliver(JSON.stringify({ title: "Last", body: "x", tag: "z", url: "/", waiting: 0 })); check(await until(async () => await icon() === 0), "0 is a number too");
  await worker.evaluate(() => { (self as any).WindowClient.prototype.focus = async () => {}; }); await press(7, ""); check(await until(() => page.url().endsWith(`#/s/main/${id(7)}`), 2_000) && answers.length === before, "a tap beside the buttons opens the session and answers nothing");
} catch (e) { check(false, (e as Error).stack ?? String(e)); } finally {
  await browser.close(); server.kill("SIGKILL"); sessions.closeAllConnections(); sessions.close(); push.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(faults ? `${faults} faults` : "All good."); process.exit(faults ? 1 : 0);
