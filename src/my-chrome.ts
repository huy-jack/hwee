import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { isConnected, nameOf, onChrome, originOf, shownChromes, tellChrome } from "./chromes.ts";
import { DOOR, HEADER, openDoor, type Uses } from "./door.ts";
import { HttpError } from "./http.ts";
import { openSessions, tellSites, useChrome } from "./link.ts";

/*
 * Claude in your own Chrome. Playwright comes to the door here. Then Hwee asks the extension for a line of its own for this
 * Playwright, and joins the two. Hwee looks into nothing that goes through. What is refused, the extension refuses.
 */
const SOON = 10_000, /** As the extension waits for your answer, and a little more. */ ANSWER = 5 * 60_000 + 5_000, /** A picture of a long page. */ MAX = 256 * 1024 * 1024;
type Said = { used: boolean; sites: string[]; passwords: string[]; /** Sessions whose next step is refused, because of a password in the tab where Claude works. */ waits: string[] };
/** What each Chrome said last. Gone when its line is gone. */
const said = new Map<string, Said>();
const texts = (x: unknown) => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string").slice(0, 100) : []);

/* ---------- your yes ---------- */
type Ask = { n: number; chrome: string; key: string; timer: NodeJS.Timeout };
/** By the name of the browser of a session, which stays the same after /clear. */
const asks = new Map<string, Ask>(), /** Why the last try ended. */ why = new Map<string, string>();
let count = 0;
const watchers = new Set<() => void>();
/** An open Browser panel shows a change at once. */
export function onMine(f: () => void): () => void { watchers.add(f); return () => watchers.delete(f); }
const changed = () => { for (const f of watchers) f(); };
export type Mine = { chromes: { id: string; name: string; on: boolean }[]; /** This session has it. `used`: you did not stop it in Chrome. */ has?: { name: string; on: boolean; password: boolean; sites: string[] }; /** It waits for your yes in this Chrome. */ asks?: string; text?: string };
export function mineOf(browser: string, uses?: Uses): Mine {
  const state = uses && said.get(uses.id), ask = asks.get(browser), text = why.get(browser);
  return {
    chromes: shownChromes().chromes.map(({ id, name, on }) => ({ id, name, on })),
    ...(uses && { has: { name: nameOf(uses.id) ?? uses.name, on: isConnected(uses.id), password: Boolean(state?.passwords.includes(uses.key)), sites: state?.sites ?? [] } }),
    ...(ask && { asks: nameOf(ask.chrome) ?? "Chrome" }), ...(text && { text }),
  };
}
/** The session opened again, and meanwhile you stopped it in Chrome or removed that Chrome. */
export const isOver = (uses: Uses): boolean => nameOf(uses.id) === null || said.get(uses.id)?.used === false;
function endAsk(browser: string, text?: string): void {
  const ask = asks.get(browser);
  if (!ask) return;
  clearTimeout(ask.timer); asks.delete(browser);
  if (text) why.set(browser, text);
  changed();
}
/** You pressed "Use my Chrome". The answer comes from that Chrome, up to 5 minutes later. */
export function askChrome(browser: string, title: string, id: unknown): void {
  const name = typeof id === "string" ? nameOf(id) : null;
  if (!name) throw new HttpError(404, "This Chrome is not in the list any more.");
  if (asks.has(browser)) throw new HttpError(409, "Hwee waits for your answer in Chrome already.");
  const n = ++count, key = randomUUID();
  if (!tellChrome(id as string, { ask: n, key, title })) throw new HttpError(409, `${name} is not connected. Turn on the Hwee extension there.`);
  why.delete(browser);
  asks.set(browser, { n, chrome: id as string, key, timer: setTimeout(() => endAsk(browser, `No answer in ${name}.`), ANSWER) });
  changed();
}
export async function stopChrome(browser: string): Promise<void> {
  const ask = asks.get(browser), uses = (await openSessions()).sessions.find((s) => s.browser === browser)?.chrome;
  why.delete(browser);
  if (ask) { endAsk(browser); tellChrome(ask.chrome, { cancel: ask.n }); }
  // Both sides: the extension ends it for every session, and it is the one that counts.
  if (uses) { tellChrome(uses.id, { stop: 1 }); await useChrome(browser, null); }
  changed();
}
async function hear(id: string, m: Record<string, any> | null): Promise<void> {
  if (!m) {
    const was = said.get(id); said.delete(id); if (was?.waits.length) void tellSites(id, was.sites, []).catch(() => {}); // else Claude hears of a password, and not that the Chrome is gone
    for (const l of [...joined]) if (l.chrome === id) l.end("This Chrome is not connected any more");
    for (const [browser, a] of asks) if (a.chrome === id) endAsk(browser, `${nameOf(id) ?? "This Chrome"} is not connected any more.`);
    return changed();
  }
  if (typeof m.failed === "string") return tickets.get(m.failed)?.fail(String(m.why).slice(0, 200));
  if (m.state) {
    said.set(id, { used: m.state.used === true, sites: texts(m.state.sites), passwords: texts(m.state.passwords), waits: texts(m.state.waits) });
    changed();
    const mine = (await openSessions()).sessions.filter((s) => s.browser && s.chrome?.id === id);
    // You stopped it in Chrome, or nobody used it for 30 minutes.
    if (!said.get(id)?.used) for (const s of mine) { why.set(s.browser!, `${nameOf(id) ?? "This Chrome"} was stopped. Press the button to use it again.`); await useChrome(s.browser!, null); }
    else if (mine.length) await tellSites(id, said.get(id)!.sites, said.get(id)!.waits);
    return changed();
  }
  const [browser, ask] = [...asks].find(([, a]) => a.n === m.answer && a.chrome === id) ?? [];
  if (!browser || !ask) return;
  if (m.yes !== "yes") return endAsk(browser, m.yes === "busy" ? "Another question is open in this Chrome. Answer it first, then try again." : `You said no in ${nameOf(id)}, or nobody answered.`);
  try { await useChrome(browser, { id, key: ask.key, name: nameOf(id) ?? "Chrome" }); endAsk(browser); await tellSites(id, said.get(id)?.sites ?? [], said.get(id)?.waits ?? []); } catch (e) { endAsk(browser, (e as Error).message); }
}
onChrome((id, m) => void hear(id, m).catch((e: Error) => console.error(`A Chrome said something that failed: ${e.message}`)));

/* ---------- the line of each Playwright ---------- */
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX, perMessageDeflate: false });
type Ticket = { chrome: string; got: (ws: WebSocket) => void; fail: (why: string) => void };
/** Each works once, for a few seconds. */
const tickets = new Map<string, Ticket>(), joined = new Set<{ chrome: string; end: (why: string) => void }>();
export const LINE = /^\/api\/chrome\/line\/([\w-]{43})$/;
/** The extension opens what Hwee asked for. The server looked already if it may come from there. */
export function joinLine(req: IncomingMessage, socket: Duplex, head: Buffer, ticket: string): void {
  const t = tickets.get(ticket);
  if (!t || originOf(t.chrome) !== req.headers.origin) throw new HttpError(404, "Not found.");
  tickets.delete(ticket);
  wss.handleUpgrade(req, socket, head, (ws) => { ws.on("error", () => {}); t.got(ws); });
}
let word = "";
export const beginDoor = (host: string): void => { word = openDoor(host); };
const isWord = (x: unknown) => typeof x === "string" && word !== "" && x.length === word.length && timingSafeEqual(Buffer.from(x), Buffer.from(word));
export const isDoor = (path: string): boolean => DOOR.test(path);
/** Playwright comes. Claude reads why it was refused. */
export async function joinDoor(req: IncomingMessage, socket: Duplex, head: Buffer, path: string): Promise<void> {
  const [, chrome, key] = path.match(DOOR)!, { remoteAddress, localAddress } = req.socket;
  if (req.headers.origin || req.headers["x-forwarded-for"] || remoteAddress !== localAddress || !isWord(req.headers[HEADER])) throw new HttpError(404, "Not found.");
  const name = nameOf(chrome), title = (await openSessions()).sessions.find((s) => s.chrome?.key === key)?.title;
  if (!name) throw new HttpError(404, "The user removed this Chrome from Hwee.");
  if (title === undefined) throw new HttpError(403, "This session does not use the user's Chrome now. The user can turn it on in the Browser panel, with Use my Chrome.");
  const ticket = randomBytes(32).toString("base64url");
  const line = await new Promise<WebSocket>((got, fail) => {
    const no = (text: string) => { clearTimeout(timer); tickets.delete(ticket); fail(new HttpError(503, text)); }, timer = setTimeout(no, SOON, `${name} did not answer. Its computer can be asleep. Ask the user to wake it, then try again.`);
    tickets.set(ticket, { chrome, got: (ws) => { clearTimeout(timer); got(ws); }, fail: no });
    if (!tellChrome(chrome, { open: ticket, key, title })) no(`${name} is not connected. Ask the user to open that Chrome and to turn on the Hwee extension, then try again.`);
  });
  if (socket.destroyed || line.readyState !== line.OPEN) { line.close(); return void socket.destroy(); }
  wss.handleUpgrade(req, socket, head, (up) => {
    const both = { chrome, end: (why: string) => { joined.delete(both); up.close(1000, why); line.close(1000, why); } };
    joined.add(both); up.on("error", () => {});
    for (const [from, to] of [[up, line], [line, up]]) { from.on("message", (data) => { if (to.readyState === to.OPEN) to.send(String(data)); }); from.once("close", () => both.end("closed")); }
  });
}
