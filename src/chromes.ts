import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { HttpError } from "./http.ts";
import { logins } from "./logins.ts";
import { BUILD } from "./part.ts";
import { extensionUrl, isHigher } from "./release.ts";
import { readState, writeState } from "./state.ts";
import { tryState } from "./try-state.ts";

/*
 * Your own Chrome, on another computer. Its extension opens a WebSocket to here, so that computer needs no open port. It has
 * a secret of its own and never your login: with this secret nobody can open a session. What Claude may do in that Chrome is
 * decided in the extension, not here: Claude can change the files of this computer, and it cannot change your Chrome.
 */
/** Of the messages between the extension and Hwee. Goes up when an old extension can no longer work with this Hwee. */
export const SPEAKS = 1;
/** The version of the extension that belongs to this Hwee, as in extension/public/manifest.json. An older one still works, but nothing updates it: Hwee and the extension say it. */
export const NEWEST = "1.1.0";
export const LINE_LASTS = 5 * 60_000;
const MAX_CHROMES = 10, MAX_NAME = 40, /** Lines that did not say who they are. A stranger must not be able to hold many. */ MAX_WAITING = 10, /** The time for that. */ SOON = 10_000, HOUR = 3_600_000;
/**
 * The extension gives a sign of life every 5 seconds, and Hwee answers. After three missing ones the line is lost: a computer
 * that sleeps closes nothing. Hwee never asks by itself: each question woke a sleeping Mac, so it slept only 2 seconds of every 10.
 */
const QUIET = Number(process.env.DASHBOARD_QUIET_MS ?? 16_000);
/** Why Hwee ended a line. The extension does something else for each. */
export const ENDS = { unknown: 4401, code: 4403, late: 4408, twice: 4409, old: 4426 } as const;

type Chrome = { id: string; /** Of the secret. The secret itself is only in that Chrome. */ hash: string; name: string; /** The extension that it was connected with. No other one can use the secret. */ origin: string; made: number; seen: number };
let all = readState<{ chromes: Chrome[] }>("chromes.json", { chromes: [] }).chromes;
const save = (next: Chrome[]) => { writeState("chromes.json", { chromes: next }); all = next; };
const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
const isSame = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/* ---------- the line that you copy ---------- */
/** In memory, so a restart ends it. Only one, so there is never one that you forgot. */
let line: { hash: string; /** The login that made it. The line ends with it. */ by: string; made: number } | null = null;
function live(now: number) {
  if (line && !(now >= line.made && now - line.made < LINE_LASTS && logins(now).some((l) => l.id === line!.by))) line = null;
  return line;
}
/** `site` is the address of the page that asks: that browser is the one that you connect, so the address works there. */
export function newLine(site: string, by: string, now = Date.now()): { line: string; left: number } {
  if (all.length >= MAX_CHROMES) throw new HttpError(409, `You have ${MAX_CHROMES} Chromes. Remove one first.`);
  const token = randomBytes(32).toString("hex");
  line = { hash: hashOf(token), by, made: now };
  return { line: `${site}/#/chrome/${token}`, left: LINE_LASTS };
}
export const endLine = (): void => { line = null; };
const lines = new Map<string, WebSocket>();
/** What the extension at the other end of a line runs. Before 1.1.0 it did not say it. */
const runs = new WeakMap<WebSocket, string>(), isOld = (ws?: WebSocket) => Boolean(ws) && isHigher(NEWEST, runs.get(ws!) ?? "1.0.0");
/** For Settings. Never a secret, and never the line: you see that once. */
export const shownChromes = (now = Date.now()) => ({ left: live(now) ? line!.made + LINE_LASTS - now : 0, extension: { version: NEWEST, url: extensionUrl(BUILD?.version) }, chromes: all.map(({ id, name, made, seen }) => ({ id, name, made, seen, on: lines.has(id), old: isOld(lines.get(id)) })) });
export function removeChrome(id: unknown): void {
  if (!all.some((c) => c.id === id)) throw new HttpError(404, "This Chrome is not in the list any more.");
  save(all.filter((c) => c.id !== id)); // first: else it could come back at once
  lines.get(id as string)?.close(ENDS.unknown, "removed");
}

/* ---------- the connection ---------- */
export const CHROME_PATH = "/api/chrome/ws";
export const isExtension = (origin?: string): origin is string => /^chrome-extension:\/\/[a-p]{32}$/.test(origin ?? "");
const cleanName = (name: unknown) => (typeof name === "string" ? name.replace(/\s/g, " ").replace(/\p{C}/gu, "").replace(/ +/g, " ").trim().slice(0, MAX_NAME) : "") || "Chrome";
/** Who is it? A number says why not. The words are the same whatever is wrong: a stranger must not learn if a line was ever good. */
function admit(text: string, origin: string, now = Date.now()): { chrome: Chrome; secret?: string; version: string } | number {
  let m: any; try { m = JSON.parse(text); } catch { return ENDS.unknown; }
  if (m?.speaks !== SPEAKS) return ENDS.old;
  const version = typeof m.version === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(m.version) ? m.version : "";
  if (typeof m.line === "string") {
    if (!live(now) || !isSame(hashOf(m.line), line!.hash) || all.length >= MAX_CHROMES) return ENDS.code;
    line = null; // it works once, also when the disk is full
    const secret = randomBytes(32).toString("base64url"), chrome: Chrome = { id: randomBytes(8).toString("hex"), hash: hashOf(secret), name: cleanName(m.name), origin, made: now, seen: now };
    save([...all, chrome]);
    return { chrome, secret, version };
  }
  const chrome = all.find((c) => c.id === m.id);
  return chrome && typeof m.secret === "string" && chrome.origin === origin && isSame(hashOf(m.secret), chrome.hash) ? { chrome, version } : ENDS.unknown;
}
/** Not with every sign of life: that would write to the disk all day. */
function saw(id: string, now = Date.now()): void {
  if (!all.some((c) => c.id === id && now - c.seen >= HOUR)) return;
  all = all.map((c) => (c.id === id ? { ...c, seen: now } : c)); tryState("chromes.json", { chromes: all });
}
// What comes before the secret is read is one short message.
const wss = new WebSocketServer({ noServer: true, maxPayload: 100_000, perMessageDeflate: false });
let waiting = 0;
/** The extension opened a line. The server looked already if it may come from there. */
export function joinChrome(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  const origin = req.headers.origin;
  if (!isExtension(origin)) throw new HttpError(403, "Wrong origin.");
  if (waiting >= MAX_WAITING) throw new HttpError(503, "Too many at once. Try again.");
  waiting++;
  let waits = true; const done = () => { if (waits) { waits = false; waiting--; } };
  socket.once("close", done);
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on("error", () => {}); // "close" comes after it
    const late = setTimeout(() => ws.close(ENDS.late, "too late"), SOON);
    ws.once("close", () => clearTimeout(late));
    ws.once("message", (first) => {
      clearTimeout(late); done();
      let who: ReturnType<typeof admit>;
      try { who = admit(String(first), origin); } catch (e) { console.error(`A Chrome was not saved: ${(e as Error).message}`); return ws.close(1011, "not saved"); }
      if (typeof who === "number") return ws.close(who, "refused");
      if (who.version) runs.set(ws, who.version);
      keep(ws, who.chrome);
      ws.send(JSON.stringify({ welcome: who.chrome.name, newest: NEWEST, ...(who.secret && { id: who.chrome.id, secret: who.secret }) }));
    });
  });
}
const ALIVE = '{"alive":1}';
export const nameOf = (id: string): string | null => all.find((c) => c.id === id)?.name ?? null;
/** The extension that a Chrome was connected with. */
export const originOf = (id: string): string | null => all.find((c) => c.id === id)?.origin ?? null;
export const isConnected = (id: string): boolean => lines.has(id);
/** False when it is not connected. */
export function tellChrome(id: string, m: object): boolean { const ws = lines.get(id); if (ws?.readyState !== WebSocket.OPEN) return false; ws.send(JSON.stringify(m)); return true; }
/** For src/my-chrome.ts. Null: the line is closed. */
let heard: (id: string, m: Record<string, any> | null) => void = () => {};
export const onChrome = (f: typeof heard): void => { heard = f; };
function keep(ws: WebSocket, { id }: Chrome): void {
  const old = lines.get(id); lines.set(id, ws); old?.close(ENDS.twice, "another line");
  const quiet = setTimeout(() => ws.terminate(), QUIET);
  if (old) heard(id, null);
  ws.on("message", (data) => {
    quiet.refresh(); saw(id);
    const text = String(data);
    if (text === ALIVE) return ws.send(ALIVE);
    let m: any; try { m = JSON.parse(text); } catch { return; }
    if (m && typeof m === "object" && lines.get(id) === ws) heard(id, m);
  });
  ws.once("close", () => { clearTimeout(quiet); if (lines.get(id) === ws) { lines.delete(id); heard(id, null); } });
}
