import { statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { WebSocketServer } from "ws";
import { prepareGroups } from "./src/contain.ts";
import { HttpError, json, parseProfile, readBody } from "./src/http.ts";
import { terminalPart } from "./src/part.ts";
import { isAbsolute } from "./src/path.ts";
import { dropSocket, holdSocket, LINK, TERM_SOCKET } from "./src/socket.ts";
import { closeAll, findTerminal, listTerminals, moveTerminals, onceEmpty, openTerminal, parseSize } from "./src/terminals.ts";
import { whenTold } from "./src/windows.ts";

/**
 * The terminal service: it holds your open shells, and nothing else. The page service (server.ts) and the session
 * service (host.ts) can restart without it. It listens only on a file that you alone can open, and the page service
 * checks who comes.
 */
const PART = terminalPart(), STARTED = Date.now();

async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.headers["x-link"] !== LINK) throw new HttpError(503, "The page and the service that holds your terminals have different versions. Close your terminals, then restart that service: systemctl --user restart hwee-terminals.");
  const at = `${req.method} ${req.url}`;
  if (at === "GET /list") return json(res, 200, { terminals: listTerminals(), part: PART, started: STARTED });
  const body = await readBody(req);
  switch (at) {
    case "POST /open": {
      // Any folder: it is that of a session which is there already, and a shell can go everywhere anyway.
      const profile = parseProfile(body.profile), cwd = String(body.cwd);
      if (!isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(400, `Folder not found: ${cwd}`);
      if (typeof body.session !== "string" || (body.text !== undefined && typeof body.text !== "string")) throw new HttpError(400, "Bad request.");
      return json(res, 200, await openTerminal({ session: body.session, profile, cwd, text: body.text, ...parseSize(body) }));
    }
    case "POST /close": {
      findTerminal(String(body.id))?.close();
      return json(res, 200, {});
    }
    case "POST /moved": moveTerminals(String(body.from), String(body.to)); return json(res, 200, {});
    // After an update: this older version goes on for the shells that are open. It ends with the last one, and systemd starts the new one.
    case "POST /renew": if (!import.meta.main) throw new HttpError(409, "The terminals run in the same program as the page."); json(res, 200, { waits: listTerminals().length }); return onceEmpty(() => setTimeout(() => { if (listTerminals().length) return; stop(); process.exit(0); }, 100)); // one that opened in between: it waits for that one too
    default: throw new HttpError(404, "Not found.");
  }
}
const server = createServer((req, res) => void answer(req, res).catch((e) => {
  const status = e instanceof HttpError ? e.status : 500;
  if (status === 500) console.error(e);
  if (!res.headersSent) json(res, status, { error: (e as Error).message });
}));
const sockets = new WebSocketServer({ noServer: true, maxPayload: 4_000_000 });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url!, "http://terminals"), term = findTerminal(url.pathname.slice("/ws/".length));
  socket.on("error", () => socket.destroy());
  if (!term || !url.pathname.startsWith("/ws/") || req.headers["x-link"] !== LINK) return void socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
  const cols = Number(url.searchParams.get("cols")), rows = Number(url.searchParams.get("rows"));
  sockets.handleUpgrade(req, socket, head, (ws) => term.attach(ws, cols && rows ? parseSize({ cols, rows }) : null));
});

export const listen = (): Promise<void> => holdSocket(server, TERM_SOCKET, "terminal", () => prepareGroups("terminal"));
export function stop(): void { closeAll(); dropSocket(TERM_SOCKET); }

if (import.meta.main) {
  await listen();
  console.log(`Terminal service ${PART} on ${TERM_SOCKET}`);
  whenTold(() => { stop(); process.exit(0); });
}
