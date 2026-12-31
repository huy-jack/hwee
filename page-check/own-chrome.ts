/**
 * For the checks of "your own Chrome": a real Chromium with the real extension, a real page service, and small sites. Only the session service is a stand-in.
 * --window: with a real window, as you use it (on a server: xvfb-run -a node ...). --sharp: a screen with double density, as on a Mac.
 */
import "../scripts/fresh-state.ts";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer as createHttp, type Server } from "node:http";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page, type Worker } from "playwright-core";
import { WebSocket } from "ws";
import { fakeTailscale } from "../scripts/fake-tailscale.ts";
import { HEADER, type Uses } from "../src/door.ts";
import { readBody } from "../src/http.ts";
import { hashPassword } from "../src/login.ts";
import { socketAt } from "../src/socket.ts";

export const ROOT = join(import.meta.dirname, ".."), PASSWORD = "test-only-1";
export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const freePort = () => new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
export async function until(what: string, ok: () => unknown, ms = 10_000): Promise<void> { for (const end = Date.now() + ms; !(await ok()); await pause(50)) if (Date.now() > end) throw new Error(`Not in time: ${what}`); }

/** The result of a check, line by line. */
export class Checks {
  faults = 0; count = 0;
  is(ok: unknown, what: string, more?: unknown): void { this.count++; console.log(`${ok ? "ok   " : "FAULT"} ${what}`); if (!ok) { this.faults++; if (more !== undefined) console.log(`      ${(typeof more === "string" ? more : JSON.stringify(more))?.slice(0, 600)}`); } }
  part(name: string): void { console.log(`\n${name}`); }
  end(): number { console.log(this.faults ? `\n${this.faults} faults in ${this.count} checks` : `\nAll good: ${this.count} checks.`); return this.faults ? 1 : 0; }
}

/* ---------- the sites ---------- */
export type Seen = { host: string; url: string; method: string; cookie: string; body: string };
/** "shop.test" and "extra.test" are sites that the test allows. "mail.test" and "deep.shop.test" are never allowed. */
export async function sites(pages: (host: string, path: string, port: number) => { html: string; headers?: Record<string, string>; status?: number } | null): Promise<{ port: number; seen: Seen[]; server: Server }> {
  const seen: Seen[] = [], port = await freePort(), server = createHttp(async (req, res) => {
    const host = (req.headers.host ?? "").split(":")[0], url = req.url ?? "/"; let body = ""; for await (const c of req) body += c;
    if (url === "/favicon.ico") return void res.writeHead(404).end();
    seen.push({ host, url, method: req.method!, cookie: req.headers.cookie ?? "", body });
    const page = pages(host, url.split("?")[0], port);
    res.writeHead(page?.status ?? (page ? 200 : 404), { "content-type": "text/html; charset=utf-8", "set-cookie": `login=COOKIE-${host}; HttpOnly; Path=/`, "x-secret": `HEADER-${host}`, ...page?.headers });
    if (url.endsWith("&slow")) { res.write("<!doctype html><title>Slow</title>".padEnd(2_000)); await pause(300); } // the page is there, and its fields come later
    res.end(page?.html ?? "nothing");
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { port, seen, server };
}

/* ---------- everything together ---------- */
export type Fake = { id: string; title: string; browser: string; chrome?: Uses };
export async function ownChrome({ sessions, flags = [], beside = [], real }: { sessions: Fake[]; /** Both services run already: nothing is a stand-in. */ real?: { port: number; state: string }; flags?: string[]; /** Folders of other extensions. */ beside?: string[] }) {
  const dir = mkdtempSync(join(tmpdir(), "hwee-own-")), ext = join(dir, "extension"), state = real?.state ?? join(dir, "state"), port = real?.port ?? await freePort();
  execFileSync(process.execPath, [join(ROOT, "scripts/extension.ts"), ext]);
  if (!real) mkdirSync(state); if (!real) writeFileSync(join(state, "password"), hashPassword(PASSWORD)); if (!real) writeFileSync(join(state, "settings.json"), JSON.stringify({ updates: "off" }));
  const told: { path: string; body: any }[] = [], host = createHttp(async (req, res) => {
    if (req.url === "/live") return void res.end(JSON.stringify({ sessions: sessions.map((s) => ({ profile: "private", cwd: dir, control: "full", status: "idle", updatedAt: 1, answeredAt: 0, line: "", prs: [], ...s })), limits: [], moves: [], part: "", started: 1, waits: 0 }));
    const body = await readBody(req); told.push({ path: req.url!, body });
    if (req.url === "/chrome") { const s = sessions.find((x) => x.browser === body.name)!; if (body.uses) s.chrome = body.uses; else delete s.chrome; }
    res.end(JSON.stringify({ ready: true }));
  });
  if (!real) await new Promise<void>((r) => host.listen(socketAt(state, port), r));
  let server: ChildProcess | undefined;
  const start = () => new Promise<void>((done, fail) => {
    server = spawn(process.execPath, [join(ROOT, "server.ts")], { env: { ...process.env, HOME: dir, DASHBOARD_STATE_DIR: state, DASHBOARD_PORT: String(port), DASHBOARD_HOST: "127.0.0.1", DASHBOARD_SPLIT: "1", DASHBOARD_TAILSCALE: fakeTailscale().command }, stdio: ["ignore", "pipe", process.argv.includes("--loud") ? "inherit" : "ignore"] });
    server.stdout!.on("data", (d) => { if (String(d).includes("Hwee on")) done(); }); server.once("exit", (code) => fail(new Error(`The server ended: ${code}`)));
  });
  const stop = () => new Promise<void>((done) => { if (!server) return done(); server.removeAllListeners("exit"); server.once("exit", () => done()); server.kill("SIGTERM"); });
  if (!real) await start();
  // Started without Playwright, so it can let go: Chrome does not stop an extension while a debugger holds it.
  const all = [ext, ...beside].join(","), debugPort = await freePort();
  const chrome = spawn(chromium.executablePath(), [...(process.argv.includes("--window") ? [] : ["--headless=new"]), ...(process.argv.includes("--sharp") ? ["--force-device-scale-factor=2"] : []), `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(dir, "profile")}`, `--disable-extensions-except=${all}`, `--load-extension=${all}`, "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--window-size=1000,800", "--host-resolver-rules=MAP *.test 127.0.0.1", ...flags, "about:blank"], { env: { ...process.env, HOME: dir }, stdio: ["ignore", "ignore", "pipe"] });
  const at = await new Promise<string>((done, fail) => { let said = ""; chrome.stderr.on("data", (d) => { const url = (said += d).match(/DevTools listening on (\S+)/)?.[1]; if (url) done(url); }); chrome.once("exit", () => fail(new Error(`Chromium did not start: ${said}`))); });
  const base = `http://127.0.0.1:${port}`, held: Browser = await chromium.connectOverCDP(at), own = {
    dir, ext, port, base, state, at, debugPort, told, start, stop, sessions, server: () => server!,
    held, browser: held.contexts()[0], id: "", cookie: "", word: "",
    async worker(): Promise<Worker> { for (const end = Date.now() + 10_000; Date.now() < end; await pause(100)) for (const w of own.browser.serviceWorkers()) if (await w.evaluate(() => (globalThis as any).chrome.runtime.getManifest().name).catch(() => "") === "Hwee") return w; throw new Error("The extension did not start."); },
    async popup(): Promise<Page> { const p = await own.browser.newPage(); await p.setViewportSize({ width: 300, height: 460 }); await p.goto(`chrome-extension://${own.id}/popup.html`); await p.evaluate(() => { document.querySelector("details")!.open = true; }); return p; },
    /** By its name, on the button of the extension. */
    async allow(site: string): Promise<void> { const p = await own.popup(); await p.locator("#more").fill(site); await p.locator("#add button").click(); await p.locator("#sites li").first().waitFor(); await p.close(); },
    async ask(path: string, body?: object): Promise<any> { const r = await fetch(`${base}${path}`, { method: body ? "POST" : "GET", headers: { cookie: own.cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }), data = await r.json(); if (!r.ok) throw new Error(data.error); return data; },
    /** The small window of the extension. */
    async question(ms = 8_000): Promise<Page> { let p: Page | undefined; await until("the small window", () => (p = own.browser.pages().find((x) => x.url().endsWith("/ask.html"))), ms); await p!.locator("#title:not(:empty)").waitFor(); return p!; },
    async answer(yes: boolean): Promise<string> { const q = await own.question(), text = await q.locator("body").innerText(); await own.press(q, yes ? "#yes:enabled" : "#no:enabled"); return text; },
    /** The press closes the window, sometimes before Playwright has its answer. */
    async press(q: Page, button: string): Promise<void> { const e = await q.locator(button).click().then(() => null, (x: Error) => x); await until("the window closes", () => q.isClosed(), 3_000).catch((late) => { throw e ?? late; }); },
    async connect(name = "Mac, private"): Promise<void> {
      const r = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) }); own.cookie = r.headers.getSetCookie()[0].split(";")[0];
      const { line } = await own.ask("/api/chromes/new", {}), p = await own.popup();
      await p.locator("#line").fill(line); await p.locator("#name").fill(name); await p.locator("#connect button").click(); await p.locator("#who").waitFor(); await until("connected", async () => (await own.ask("/api/chromes")).chromes[0]?.on); await p.close();
    },
    chrome: async (): Promise<string> => (await own.ask("/api/chromes")).chromes[0].id,
    async use(session: Fake, site?: string): Promise<string> { await own.ask(`/api/sessions/${session.id}/chrome`, { do: "use", chrome: await own.chrome() }); const text = await own.answer(true); await until("the session has it", () => session.chrome); if (site) await own.allow(site); return text; },
    door: (uses: Uses) => `ws://127.0.0.1:${port}/api/chrome/claude/${uses.id}/${uses.key}`,
    async raw(uses: Uses, headers?: Record<string, string>): Promise<Raw> { return Raw.open(own.door(uses), headers ?? { [HEADER]: own.word }); },
    async end(): Promise<void> {
      await own.held.close().catch(() => {}); await new Promise<void>((done) => { chrome.removeAllListeners("exit"); chrome.once("exit", () => done()); chrome.kill("SIGTERM"); });
      await stop(); host.closeAllConnections(); host.close();
      const keep = process.argv.find((a) => a.startsWith("--keep="))?.slice(7); if (keep) cpSync(ext, keep, { recursive: true });
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
  // Else this Playwright of the test answers a question of a page at once.
  own.browser.on("dialog", () => {});
  own.id = new URL((await own.worker()).url()).host;
  own.word = JSON.parse(readFileSync(join(state, `chrome-door-${port}.json`), "utf8")).word;
  return own;
}

/** No Playwright, only raw commands: what a program on the computer of Hwee can send. */
export class Raw {
  events: any[] = []; closed = "";
  #ws: WebSocket; #n = 0; #waits = new Map<number, (m: any) => void>();
  constructor(ws: WebSocket) { this.#ws = ws; ws.on("message", (d) => { const m = JSON.parse(String(d)); if (m.id) { this.#waits.get(m.id)?.(m); this.#waits.delete(m.id); } else this.events.push(m); }); ws.on("close", (code, why) => { this.closed = `${code} ${why}`; }); }
  static open(url: string, headers: Record<string, string>): Promise<Raw> {
    return new Promise((done, fail) => {
      const ws = new WebSocket(url, { headers, perMessageDeflate: false }), raw = new Raw(ws);
      ws.on("open", () => done(raw)); ws.on("error", fail);
      ws.on("unexpected-response", async (_, res) => { let text = ""; for await (const c of res) text += c; fail(new Error(`${res.statusCode} ${text}`)); });
    });
  }
  /** Never throws: gives `error` or `result`. */
  send(method: string, params: object = {}, sessionId?: string, ms = 8_000): Promise<{ result?: any; error?: { message: string } }> {
    const id = ++this.#n;
    return Promise.race([new Promise<any>((r) => { this.#waits.set(id, r); this.#ws.send(JSON.stringify({ id, method, params, sessionId })); }), pause(ms).then(() => ({ error: { message: "NO ANSWER" } }))]);
  }
  /** As Playwright starts. Gives the session of the last tab. */
  async begin(): Promise<string> { await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }); return this.tab(); }
  tab(): string { return this.tabs().at(-1)!; }
  tabs(): string[] { const gone = new Set(this.events.filter((e) => e.method === "Target.detachedFromTarget").map((e) => e.params.sessionId)); return this.events.filter((e) => e.method === "Target.attachedToTarget" && !e.sessionId).map((e) => e.params.sessionId).filter((s) => !gone.has(s)); }
  async setUp(s: string): Promise<void> { for (const m of ["Page.enable", "Runtime.enable", "Network.enable", "Log.enable"]) await this.send(m, {}, s); await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, s); }
  /** The value, or the error as text. */
  async run(s: string, expression: string, more: object = {}): Promise<any> { const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, ...more }, s); return r.error ? `ERROR ${r.error.message}` : r.result.exceptionDetails ? `THROWN ${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}` : r.result.result.value; }
  /** Everything that came, as one text. */
  all(): string { return JSON.stringify(this.events); }
  close(): void { this.#ws.close(); }
}
