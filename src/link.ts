import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream";
import { HttpError } from "./http.ts";
import type { Meter } from "./live.ts";
import { moveMarks } from "./marks.ts";
import type { Answer } from "./once.ts";
import type { Profile } from "./profile.ts";
import type { Session } from "./sessions.ts";
import { LINK, SOCKET } from "./socket.ts";

/** The sessions that are open in the dashboard, both profiles together. */
export type Open = { sessions: Session[]; limits: { profile: Profile; fiveHour: Meter["fiveHour"] }[]; moves: { n: number; from: string; to: string }[]; part: string; started: number; /** Not open again yet, because almost no memory is free. */ waits: number };

const down = () => new HttpError(503, "The service that runs your sessions is not running. It starts again by itself in a few seconds.");
/** Cut off after it had your message or your click: it can have done it already. */
const cutOff = () => new HttpError(503, "The service that runs your sessions stopped before it answered. Look at the session before you send this again.");
// Its own connection for each request: a kept one is dead after a restart of the session service.
const to = (method: string, path: string, headers: Record<string, string> = {}) => request({ socketPath: SOCKET, agent: false, method, path, headers: { ...headers, "x-link": LINK } });

function ask(method: string, path: string, body?: object): Promise<any> {
  return new Promise((done, fail) => {
    const up = to(method, path, body && { "content-type": "application/json" });
    up.setTimeout(5_000, () => up.destroy(new HttpError(503, "The service that runs your sessions did not answer in 5 seconds.")));
    up.on("error", (e) => fail(e instanceof HttpError ? e : down()));
    up.on("response", async (answer) => {
      try {
        let text = "";
        for await (const chunk of answer.setEncoding("utf8")) text += chunk;
        const data = JSON.parse(text);
        if (answer.statusCode === 200) done(data); else fail(new HttpError(answer.statusCode!, data.error));
      } catch { fail(down()); } // cut off in the middle
    });
    up.end(body && JSON.stringify(body));
  });
}

export async function openSessions(): Promise<Open> {
  const open: Open = await ask("GET", "/live");
  for (const m of open.moves) moveMarks(m.from, m.to);
  if (open.moves.length) await ask("POST", "/moved", { n: open.moves.at(-1)!.n });
  return open;
}
/** The memory of each open session, measured by its own group. */
export const openMemory = (): Promise<{ sessions: { id: string; pid: number; mb: number | null; limitGb: number }[] }> => ask("GET", "/memory");
/** The session service itself looks if one is unused, so none is closed that just got a message. */
export const closeUnused = (hours: number): Promise<void> => ask("POST", "/close-unused", { hours });

/** Claude's browser tools are refused while you have control. `ready`: no step of Claude runs in the browser now. */
export const holdBrowser = (name: string, on: boolean): Promise<{ ready: boolean }> => ask("POST", "/hold", { name, on });
/** Before the dashboard closes the browser of a session. `quiet`: only when nobody used it for that long. Always undo it with the next one. */
export const shutBrowser = (name: string, quiet?: number): Promise<{ ready: boolean }> => ask("POST", "/shut", { name, on: true, quiet });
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
