import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline, type Duplex } from "node:stream";
import type { Uses } from "./door.ts";
import { HttpError } from "./http.ts";
import type { Meter } from "./live.ts";
import { carryAgenda, moveAgenda } from "./agenda.ts";
import { moveMarks, takeAlong } from "./marks.ts";
import { allMoves } from "./moved.ts";
import type { Answer } from "./once.ts";
import type { Profile } from "./profile.ts";
import type { Session } from "./sessions.ts";
import { LINK, SOCKET, TERM_SOCKET } from "./socket.ts";
import type { TerminalInfo } from "./terminals.ts";

/** The sessions that are open in the dashboard, both profiles together. */
export type Open = { sessions: Session[]; limits: { profile: Profile; fiveHour: Meter["fiveHour"] }[]; moves: { n: number; from: string; to: string }[]; part: string; started: number; /** It can move a session to another profile. Not there from an older one. */ carries?: true; /** Not open again yet, because almost no memory is free. */ waits: number };

const RUNS = { [SOCKET]: "runs your sessions", [TERM_SOCKET]: "holds your terminals" };
const down = (at = SOCKET) => new HttpError(503, `The service that ${RUNS[at]} is not running. It starts again by itself in a few seconds.`);
/** Cut off after it had your message or your click: it can have done it already. */
const cutOff = () => new HttpError(503, "The service that runs your sessions stopped before it answered. Look at the session before you send this again.");
// Its own connection for each request: a kept one is dead after a restart of the session service.
const to = (method: string, path: string, headers: Record<string, string> = {}, at = SOCKET) => request({ socketPath: at, agent: false, method, path, headers: { ...headers, "x-link": LINK } });

function ask(method: string, path: string, body?: object, at = SOCKET): Promise<any> {
  return new Promise((done, fail) => {
    const up = to(method, path, body && { "content-type": "application/json" }, at);
    up.setTimeout(5_000, () => up.destroy(new HttpError(503, `The service that ${RUNS[at]} did not answer in 5 seconds.`)));
    up.on("error", (e) => fail(e instanceof HttpError ? e : down(at)));
    up.on("response", async (answer) => {
      try {
        let text = "";
        for await (const chunk of answer.setEncoding("utf8")) text += chunk;
        const data = JSON.parse(text);
        if (answer.statusCode === 200) done(data); else fail(new HttpError(answer.statusCode!, data.error));
      } catch { fail(down(at)); } // cut off in the middle
    });
    up.end(body && JSON.stringify(body));
  });
}

export async function openSessions(): Promise<Open> {
  const open: Open = await ask("GET", "/live");
  for (const m of open.moves) { moveMarks(m.from, m.to); moveAgenda(m.from, m.to); await ask("POST", "/moved", { from: m.from, to: m.to }, TERM_SOCKET).catch(() => {}); } // without that service there is no terminal to move
  for (const m of open.carries ? allMoves().filter((m) => m.state === "done" && !m.told) : []) { takeAlong(m.from, m.to); carryAgenda(m.from, m.to); await ask("POST", "/carried", { id: m.to.id }); }
  if (open.moves.length) await ask("POST", "/moved", { n: open.moves.at(-1)!.n });
  return open;
}
/** The memory of each open session, measured by its own group. */
export const openMemory = (): Promise<{ sessions: { id: string; pid: number; mb: number | null; limitGb: number }[] }> => ask("GET", "/memory");
/** Of an open session. An older service does not know it, and a closed one has nothing: then it is null. */
export type Leaves = { work: string[]; unread: number; /** What it runs with now. */ model: string };
export const leaves = (id: string): Promise<Leaves | null> => ask("GET", `/leaves?id=${id}`).then((r) => (r.work ? r : null), () => null);
/** The session service itself looks if one is unused, so none is closed that just got a message. */
export const closeUnused = (hours: number): Promise<void> => ask("POST", "/close-unused", { hours });

/** Claude's browser tools are refused while you have control. `ready`: no step of Claude runs in the browser now. */
export const holdBrowser = (name: string, on: boolean): Promise<{ ready: boolean }> => ask("POST", "/hold", { name, on });
/** Before the dashboard closes the browser of a session. `quiet`: only when nobody used it for that long. Always undo it with the next one. */
export const shutBrowser = (name: string, quiet?: number): Promise<{ ready: boolean }> => ask("POST", "/shut", { name, on: true, quiet });
/** This session works in your own Chrome, or not any more. */
export const useChrome = (name: string, uses: Uses | null): Promise<void> => ask("POST", "/chrome", { name, uses });
/** What this Chrome allows now, and the sessions that wait there for you to finish with a password. */
export const tellSites = (id: string, sites: string[], waits: string[]): Promise<void> => ask("POST", "/chrome-sites", { id, sites, waits });
export const unshutBrowser = (name: string, gone: boolean): Promise<void> => ask("POST", "/shut", { name, on: false, gone });

/** Hands a request over, and its answer back as it comes. When you leave the page, the session service hears that too. */
export function forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
  return new Promise((done, fail) => {
    const headers: Record<string, string> = {};
    for (const name of ["content-type", "content-length"]) if (req.headers[name]) headers[name] = String(req.headers[name]);
    const up = to(req.method!, req.url!, headers);
    up.on("error", (e: NodeJS.ErrnoException) => { if (!res.headersSent) fail(req.method === "GET" || e.code === "ECONNREFUSED" || e.code === "ENOENT" ? down() : cutOff()); });
    up.on("response", (answer) => {
      for (const name of ["content-type", "cache-control", "x-accel-buffering"]) if (answer.headers[name]) res.setHeader(name, answer.headers[name]);
      res.writeHead(answer.statusCode!);
      pipeline(answer, res, () => done()); // cut off on one side: the other side ends too
    });
    res.on("close", () => up.destroy());
    req.pipe(up);
  });
}

/** The most that a message can have: the session service has the same limit, and refuses the rest itself. */
const MAX_BODY = 12_000_000;
export async function wholeBody(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []; let size = 0;
  for await (const part of req) { size += part.length; if (size > MAX_BODY) throw new HttpError(413, "Message too long."); parts.push(part); }
  return Buffer.concat(parts);
}
/** Hands a message over that is here already, and waits for the answer, also when the page is gone by then: the next request with the same key gets it. */
export function relay(path: string, body: Buffer): Promise<Answer> {
  return new Promise((done, fail) => {
    const up = to("POST", path, { "content-type": "application/json", "content-length": String(body.length) });
    up.on("error", (e: NodeJS.ErrnoException) => fail(e.code === "ECONNREFUSED" || e.code === "ENOENT" ? down() : cutOff()));
    up.on("response", async (answer) => {
      const parts: Buffer[] = [];
      try { for await (const part of answer) parts.push(part); } catch { return fail(cutOff()); }
      done({ status: answer.statusCode!, headers: { "content-type": answer.headers["content-type"] ?? "application/json", "cache-control": "no-store" }, body: Buffer.concat(parts) });
    });
    up.end(body);
  });
}

/* ---------- your terminals, in a service of their own ---------- */
export type OpenTerminals = { terminals: TerminalInfo[]; part: string; started: number };
export const openTerminals = (): Promise<OpenTerminals> => ask("GET", "/list", undefined, TERM_SOCKET);
export const newTerminal = (o: { session: unknown; profile: unknown; cwd: unknown; text: unknown; cols: unknown; rows: unknown }): Promise<TerminalInfo> => ask("POST", "/open", o, TERM_SOCKET);
export const closeTerminal = (id: unknown): Promise<void> => ask("POST", "/close", { id }, TERM_SOCKET);
/** After an update: the old version of that service ends as soon as no terminal is open in it. */
export const renewTerminals = (): Promise<{ waits: number }> => ask("POST", "/renew", {}, TERM_SOCKET);

/** Ends a line that wants a WebSocket, with the reason as a normal answer. */
export function refuseLine(socket: Duplex, status: number, text: string): void {
  if (!socket.writable) return void socket.destroy();
  const body = JSON.stringify({ error: text });
  socket.end(`HTTP/1.1 ${status} Refused\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}
/** Joins the line of your browser with the terminal. Who comes is checked before this. Your login does not go along. */
export function joinTerminal(req: IncomingMessage, socket: Duplex, head: Buffer, path: string): void {
  const up = to("GET", path, { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": String(req.headers["sec-websocket-version"]), "sec-websocket-key": String(req.headers["sec-websocket-key"]) }, TERM_SOCKET);
  up.on("error", () => refuseLine(socket, 503, down(TERM_SOCKET).message));
  up.on("response", (answer) => { answer.resume(); refuseLine(socket, answer.statusCode!, "This terminal is closed."); });
  up.on("upgrade", (answer, inner, first) => {
    if (socket.destroyed) return void inner.destroy();
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${answer.headers["sec-websocket-accept"]}\r\n\r\n`);
    if (first.length) socket.write(first);
    if (head.length) inner.write(head);
    pipeline(socket, inner, () => {}); pipeline(inner, socket, () => {}); // cut off on one side: the other side ends too
  });
  socket.on("close", () => up.destroy());
  up.end();
}
