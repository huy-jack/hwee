import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import type { Uses } from "./door.ts";
import { HttpError } from "./http.ts";
import { holdBrowser, openSessions, useChrome } from "./link.ts";
import { isOver, mineOf, onMine, type Mine } from "./my-chrome.ts";
import { mineName, notedBrowser } from "./own.ts";
import type { Session } from "./sessions.ts";
import { hasProfile } from "./tidy.ts";
import { CACHE, EXT } from "./paths.ts";

/*
 * The browser that Claude uses, on your screen. Each session starts Playwright's MCP server with a name of its own
 * (PLAYWRIGHT_MCP_BIND in live.ts). That server then shares its browser on a socket file that only you can open, and
 * writes a small file about it. This part reads those files, and starts one process for each open Browser panel.
 */
const SHARED = process.env.PWTEST_SERVER_REGISTRY ?? join(process.env.PLAYWRIGHT_BROWSERS_PATH || `${CACHE}/ms-playwright`, "b");
const MAX_VIEWS = 4;
/** How often a panel looks for a browser that opened or closed. */
const LOOK_MS = 2_000;
/** Your control ends by itself after 2 minutes without a sign of life (HOLD_MS in hold.ts). */
const RENEW_MS = 30_000;
/** Claude finishes its step in the browser first: its answer could show what you type. */
const WAIT_MS = 60_000;

/** A browser of a session. `lib` is the Playwright that runs it. `remote`: Playwright did not start it, as Chrome on your Mac, so it is never closed from here. */
export type Shared = { name: string; endpoint: string; lib: string; kind: "chromium" | "firefox" | "webkit"; remote: boolean };
export type Tab = { id: number; url: string; title: string };
export type Touch =
  | { t: "seen" } | { t: "tab"; id: number }
  | { t: "move"; x: number; y: number } | { t: "down" | "up"; x: number; y: number; right: boolean; count: number } | { t: "wheel"; x: number; y: number; dx: number; dy: number }
  | { t: "type"; text: string } | { t: "key"; key: string } | { t: "go"; url: string } | { t: "nav"; to: "back" | "forward" | "reload" } | /** Is the cursor in a text field now? The answer is a "field". */ { t: "field" }
  | /** The page gets this size until you give the browser back, for a phone. "own": its own size again. */ { t: "fit"; width: number; height: number } | { t: "own" };
export type ToView = { type: "browsers"; browsers: Shared[] } | { type: "check" } | /** Every page gets its own size back. */ { type: "own" } | { type: "touch"; events: Touch[] } | /** Closes these browsers, and then itself. */ { type: "end"; browsers: Shared[] };
export type FromView = { type: "frame"; data: string; width: number; height: number } | { type: "tabs"; tabs: Tab[]; shown: number } | { type: "problem"; text: string } | { type: "field"; on: boolean };
/** Can there be text in a password field? Never the text. */
type Checked = { type: "checked"; secret: boolean };
type Owned = { type: "owned" };
/** What the page gets. `control`: "wait" means Claude first finishes its step. */
export type ScreenEvent = FromView | { type: "open"; view: string } | /** `logins`: the session has a profile. `others`: sessions that use the same Chrome on your Mac. `hidden`: Claude has a browser open, but it is not found. */ { type: "about"; logins: boolean; remote: boolean; others: string[]; hidden: boolean; /** Your own Chromes, and the one that this session uses. */ mine: Mine } | { type: "control"; control: "claude" | "wait" | "you"; text?: string };

/* ---------- which browsers there are ---------- */
/** One such file never changes: a new browser gets a new one. Old ones stay there for weeks, so each is read once. */
const files = new Map<string, Shared>();
export function parseShared(text: string): Shared | null {
  try {
    const d = JSON.parse(text), kind = d.browser?.browserName;
    if (![d.title, d.endpoint, d.playwrightLib].every((x) => typeof x === "string" && x) || !["chromium", "firefox", "webkit"].includes(kind)) return null;
    // Claude closed a browser and opened another one: the same server shares that one as "name (2)". It is still the browser of this session.
    const name = d.title.replace(/ \(\d+\)$/, "");
    // Playwright notes how it started a browser. Nothing noted means that it only joined one.
    return { name, endpoint: d.endpoint, lib: d.playwrightLib, kind, remote: !d.browser.userDataDir && !Object.keys(d.browser.launchOptions ?? {}).length };
  } catch { return null; }
}
const answers = (path: string) => new Promise<boolean>((done) => {
  const probe = connect(path, () => { probe.destroy(); done(true); });
  probe.on("error", () => done(false));
});
/** The open browsers with one of these names. A closed one can leave its file, so each must answer. */
export async function sharedBrowsers(names: Set<string>, dir = SHARED): Promise<Shared[]> {
  if (!names.size) return [];
  const now = await readdir(dir).catch(() => [] as string[]);
  for (const f of files.keys()) if (!now.includes(f)) files.delete(f);
  await Promise.all(now.filter((f) => !files.has(f)).map(async (f) => {
    const shared = parseShared(await readFile(join(dir, f), "utf8").catch(() => ""));
    if (shared) files.set(f, shared); // else it can be half written now
  }));
  const mine = [...files.values()].filter((s) => names.has(s.name));
  return (await Promise.all(mine.map(async (s) => ((await answers(s.endpoint)) ? [s] : [])))).flat();
}

/** Marks the sessions that have a browser open, for the button on the page. The name itself stays here. */
export async function withBrowsers(sessions: Session[]): Promise<Session[]> {
  const nameNow = (s: Session) => (s.browser && s.chrome ? mineName(s.browser) : s.browser), open = new Set((await sharedBrowsers(new Set(sessions.flatMap((s) => nameNow(s) ?? [])))).map((b) => b.name));
  return sessions.map((all) => { const { browser: _, used: __, chrome: ___, ...s } = all, name = nameNow(all); return name && open.has(name) ? { ...s, browsing: true } : s; });
}

/* ---------- what you do in it ---------- */
const KEY = /^((Control|Alt|Shift)\+){0,3}([a-z0-9]|Enter|Tab|Backspace|Delete|Escape|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|F([1-9]|1[0-2]))$/;
const isAt = (e: any) => [e.x, e.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 20_000);
const isSide = (n: unknown) => Number.isInteger(n) && (n as number) >= 240 && (n as number) <= 2_000;
/** Null when it is not something the page sends. The answer never repeats what came in: it can be a password. */
export function parseTouch(e: any): Touch | null {
  switch (e?.t) {
    case "seen": case "field": case "own": return { t: e.t };
    case "fit": return isSide(e.width) && isSide(e.height) ? { t: "fit", width: e.width, height: e.height } : null;
    case "tab": return Number.isInteger(e.id) ? { t: "tab", id: e.id } : null;
    case "move": return isAt(e) ? { t: "move", x: e.x, y: e.y } : null;
    case "down": case "up": return isAt(e) ? { t: e.t, x: e.x, y: e.y, right: e.right === true, count: [2, 3].includes(e.count) ? e.count : 1 } : null;
    case "wheel": return isAt(e) && [e.dx, e.dy].every((n) => Number.isFinite(n) && Math.abs(n) <= 20_000) ? { t: "wheel", x: e.x, y: e.y, dx: e.dx, dy: e.dy } : null;
    case "type": return typeof e.text === "string" && e.text !== "" && e.text.length <= 5_000 ? { t: "type", text: e.text } : null;
    case "key": return typeof e.key === "string" && KEY.test(e.key) ? { t: "key", key: e.key } : null;
    case "go": return typeof e.url === "string" && e.url.length <= 8_000 && URL.canParse(e.url) && /^https?:$/.test(new URL(e.url).protocol) ? { t: "go", url: e.url } : null;
    case "nav": return ["back", "forward", "reload"].includes(e.to) ? { t: "nav", to: e.to } : null;
    default: return null;
  }
}

/* ---------- the open panels ---------- */
type View = { id: string; /** The address it was opened with. After /clear the session has another one. */ session: string; name: string; child: ChildProcess; control: "claude" | "wait" | "you"; /** It gave the page another size. */ fits: boolean; tell: (e: ScreenEvent) => void; closed: boolean };
const views = new Map<string, View>();
/** A panel shows the browsers with this name now. */
export const isShown = (name: string) => [...views.values()].some((v) => v.name === name);
/** Few variables on purpose: with DEBUG set, Playwright would write every key you press to the log. */
export const VIEW_ENV = () => Object.fromEntries(["PATH", "HOME", "USER", "LANG", "XDG_RUNTIME_DIR", "TMPDIR"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
/** Its browser is closed, so there is nothing to control. Else a panel would keep Claude away from the next one. */
export function endControl(name: string): void { for (const v of views.values()) if (v.name === name && v.control !== "claude") {
  v.control = "claude"; v.tell({ type: "control", control: "claude" });
  if (v.fits) { v.fits = false; if (v.child.connected) v.child.send({ type: "own" } satisfies ToView); } // else the next browser gets the size of your phone
} }
/** Claude opened a browser, and did not close it. The first step is noted before the browser is there, so a short time without one is normal. */
export const isMissing = (name: string, now = Date.now()): boolean => { const n = notedBrowser(name); return n?.open === true && now - n.used > 10_000; };
/** What the panel says about the browser, next to its picture. */
async function about(name: string, mine: Shared[], uses?: Uses): Promise<ScreenEvent> {
  // In your own Chrome each session has tabs of its own.
  const remote = !uses && mine.some((b) => b.remote), others: string[] = [];
  if (remote) {
    const open = (await openSessions()).sessions.filter((s) => s.browser && s.browser !== name), there = await sharedBrowsers(new Set(open.map((s) => s.browser!)));
    others.push(...open.filter((s) => there.some((b) => b.remote && b.name === s.browser)).map((s) => s.title));
  }
  return { type: "about", logins: await hasProfile(name), remote, others, hidden: !uses && !mine.length && isMissing(name), mine: mineOf(name, uses) };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function showScreen(res: ServerResponse, session: string, name: string): Promise<void> {
  if (views.size >= MAX_VIEWS) throw new HttpError(409, `The browser is open in ${MAX_VIEWS} places already. Close one first.`);
  const child = fork(join(import.meta.dirname, `browser-view${EXT}`), [], { env: VIEW_ENV(), execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const view: View = { id: randomUUID(), session, name, child, control: "claude", fits: false, closed: false, tell: (e) => { if (!view.closed) res.write(`data: ${JSON.stringify(e)}\n\n`); } };
  views.set(view.id, view);
  let said = "", chrome: string | undefined, first = true;
  const look = async () => {
    let uses = (await openSessions()).sessions.find((s) => s.browser === name)?.chrome;
    if (uses && isOver(uses)) { await useChrome(name, null); uses = undefined; }
    if (!first && uses?.key !== chrome) endControl(name); // what you controlled is not shown any more
    first = false; chrome = uses?.key;
    const browsers = await sharedBrowsers(new Set([uses ? mineName(name) : name]));
    if (child.connected) child.send({ type: "browsers", browsers } satisfies ToView);
    const e = await about(name, browsers, uses), now = JSON.stringify(e);
    if (now !== said) { said = now; view.tell(e); }
  };
  const timers = [
    setInterval(() => void look().catch(() => {}), LOOK_MS),
    setInterval(() => { if (view.control === "you") holdBrowser(name, true).catch(() => {}); }, RENEW_MS),
    setInterval(() => res.write(": keep-alive\n\n"), 20_000),
  ];
  const off = onMine(() => void look().catch(() => {}));
  // Your control is not given back here: a phone drops the page when you look up a code in another app.
  const end = () => { if (view.closed) return; view.closed = true; timers.forEach(clearInterval); off(); views.delete(view.id); if (child.connected) child.disconnect(); res.end(); };
  res.on("close", end);
  child.on("error", end); child.on("exit", end); // the page connects again by itself
  child.on("message", (m: FromView | Checked | Owned) => { if (m.type !== "checked" && m.type !== "owned") view.tell(m); });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
  view.tell({ type: "open", view: view.id });
  await look().catch(() => {}); // again in 2 seconds
}

/** Else you still have it on another device. */
const release = async (view: View) => { if (![...views.values()].some((v) => v.name === view.name && v.control !== "claude")) await holdBrowser(view.name, false); };
/** Asks the process of a panel. Null: no answer in 3 seconds. */
const ask = <T extends Checked | Owned>(view: View, what: "check" | "own", type: T["type"]) => new Promise<T | null>((done) => {
  if (!view.child.connected) return done(null);
  const end = (m: T | null) => { clearTimeout(timer); view.child.off("message", hear); done(m); }, hear = (m: FromView | Checked | Owned) => { if (m.type === type) end(m as T); };
  const timer = setTimeout(end, 3_000, null);
  view.child.on("message", hear); view.child.send({ type: what } satisfies ToView);
});
/** Claude can read every field of a page, so you hear it before you give the browser back. Not known counts as yes. */
const holdsSecret = async (view: View) => view.child.connected && (await ask<Checked>(view, "check", "checked"))?.secret !== false;
/** While you have control, Claude's browser tools are refused. A password that is still in its field would else be in Claude's next look at the page. */
async function takeControl(view: View): Promise<void> {
  const put = (control: View["control"], text?: string) => { view.control = control; view.tell({ type: "control", control, text }); };
  const waits = () => !view.closed && view.control === "wait"; // you can change your mind
  if (view.control !== "claude") return;
  put("wait");
  try {
    for (const end = Date.now() + WAIT_MS; ; await pause(300)) {
      const { ready } = await holdBrowser(view.name, true);
      if (!waits()) { if (!view.closed) await release(view); return; }
      if (ready) return put("you");
      if (Date.now() > end) { await holdBrowser(view.name, false); return put("claude", "Claude still works in the browser. Try again, or press Stop first."); }
    }
  } catch (e) { put("claude", (e as Error).message); }
}
/** `secret`: you still have control, because a password is in the page. */
export async function touchScreen(session: string, body: Record<string, any>): Promise<{ secret?: true }> {
  const view = views.get(String(body.view));
  if (!view || view.session !== session) throw new HttpError(409, "This view of the browser is closed. It opens again by itself.");
  if (body.control === true) { void takeControl(view); return {}; }
  if (body.control === false) {
    if (view.control === "you" && body.anyway !== true && (await holdsSecret(view))) return { secret: true };
    if (view.fits) { await ask<Owned>(view, "own", "owned"); view.fits = false; } // before Claude can look at it
    view.control = "claude"; view.tell({ type: "control", control: "claude" });
    await release(view);
    return {};
  }
  const events = Array.isArray(body.events) && body.events.length <= 200 ? body.events.map(parseTouch) : [null];
  if (events.some((e) => e === null)) throw new HttpError(400, "The browser cannot do that.");
  if (view.control !== "you" && events.some((e) => e!.t !== "seen" && e!.t !== "tab")) throw new HttpError(409, "Take control first.");
  for (const e of events) if (e!.t === "fit" || e!.t === "own") {
    // A second panel would note the changed size as the own size of the page.
    if ([...views.values()].some((v) => v !== view && v.name === view.name && v.fits)) throw new HttpError(409, "The page has the size of another device now.");
    view.fits = e!.t === "fit";
  }
  if (view.child.connected) view.child.send({ type: "touch", events: events as Touch[] } satisfies ToView);
  return {};
}
