import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { basename, WINDOWS } from "./src/path.ts";
import { codexWorktree } from "./src/codex-files.ts";
import { chosenAfter } from "./src/chosen.ts";
import { DENIED } from "./src/codex.ts";
import { endHolder } from "./src/holder.ts";
import { HttpError, json, parseFolder, parseProfile, parseText, readBody } from "./src/http.ts";
import { catalog, dropMoves, isUnused, live, LiveSession, moves, whatStops, type LiveEvent, type Photo } from "./src/live.ts";
import { prepareGroups } from "./src/contain.ts";
import { promptAt } from "./src/earlier.ts";
import type { Leaves, Open } from "./src/link.ts";
import { folderOf, locate } from "./src/locate.ts";
import { CODEX_EFFORTS, EFFORTS, MODES, type Mode } from "./src/modes.ts";
import { carried, cancelMove, carry, dropFailed, isArriving, isLeaving, leaveMoves, rights, settleMoves } from "./src/move.ts";
import { cameFrom, moveOf, noteCopy, onMove } from "./src/moved.ts";
import { sessionPart } from "./src/part.ts";
import { FILES_DIR, gitTop, isCodex, nameOf, type Profile, wrongFolder } from "./src/profile.ts";
import { reopenAll, saveOpen, waits } from "./src/reopen.ts";
import { claude, listRunning, savedNames, type Session } from "./src/sessions.ts";
import { dropSocket, holdSocket, LINK, SOCKET } from "./src/socket.ts";
import { whenTold } from "./src/windows.ts";
import { readState } from "./src/state.ts";
import { stopIn } from "./src/stop.ts";
import { codexCopy, findTranscript, parseLines, readFrom, readTail, readTodos, toItems } from "./src/transcript.ts";

/**
 * The session service: it holds every open session, and nothing else. The page service (server.ts) can restart
 * without it. It writes only what it needs to open a session again. Your settings and marks belong to the page service.
 */
const PART = sessionPart(), STARTED = Date.now();

const MAX_PHOTOS = 5;
const MAX_PHOTO = 2_100_000;
function parseMode(value: unknown): Mode {
  if (!MODES.includes(value as Mode)) throw new HttpError(400, "Unknown permission mode.");
  return value as Mode;
}
function parseModel(value: unknown): string {
  if (typeof value !== "string" || !/^[\w.:[\]-]{1,80}$/.test(value)) throw new HttpError(400, "Unknown model.");
  return value;
}
function parseEffort(value: unknown) {
  const effort = EFFORTS.find((e) => e === value);
  if (!effort) throw new HttpError(400, "Unknown effort level.");
  return effort;
}
function codexEffort(value: unknown) {
  const level = CODEX_EFFORTS.find((e) => e === value);
  if (!level) throw new HttpError(400, "Unknown effort level.");
  return level;
}
/** The browser makes photos smaller first. The limit keeps one history line within what the page reads back. */
function parseMessage(body: Record<string, any>): { text: string; photos: Photo[] } {
  const photos = body.photos ?? [];
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS) throw new HttpError(400, `Send at most ${MAX_PHOTOS} photos.`);
  for (const p of photos) {
    if (typeof p?.data !== "string" || p.data.length > MAX_PHOTO || !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(p.data)) throw new HttpError(400, "A photo is too large, or not a JPEG.");
    if (typeof p.thumb !== "string" || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,60000}$/.test(p.thumb)) throw new HttpError(400, "Bad photo preview.");
  }
  return { text: photos.length ? String(body.text ?? "").trim() : parseText(body.text), photos: photos.map((p: Photo) => ({ type: "image/jpeg", data: p.data, thumb: p.thumb })) };
}
/** The first line you wrote. A message that is only an attached file is named after it. */
function titleOf(text: string): string {
  const mention = /@"([^"]*)"/g;
  const own = text.replace(mention, (all, path: string) => (path.startsWith(`${FILES_DIR}/`) ? "" : all)).trim();
  return own.split("\n")[0].slice(0, 80) || basename([...text.matchAll(mention)][0]?.[1] ?? "Photo");
}

/** A free name made from the first words. Claude Code would open a worktree that has the same name, or write over its branch. */
function worktreeName(title: string): string {
  const words = title.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("đ", "d").replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 32).replace(/-+$/, "");
  return `${words || "session"}-${randomBytes(3).toString("hex")}`;
}

/** Codex gives a new conversation its id, and refuses one that another program has open. So its answer comes first, and with a no your text stays in the box. */
async function begun(s: LiveSession): Promise<LiveSession> {
  if (isCodex(s.profile)) try { await s.ready(); } catch (e) {
    s.close();
    const why = (e as Error).message;
    throw /active writer/.test(why) ? new HttpError(409, "This session is open in another program of Codex. Close it there first.") : new HttpError(502, `Codex did not start: ${why}`);
  }
  return s;
}

const resuming = new Set<string>();
type Again = Pick<ConstructorParameters<typeof LiveSession>[0], "model" | "effort" | "halted">;
async function resumeHere(profile: Profile, id: string, mode: Mode, again?: Again): Promise<LiveSession> {
  if (resuming.has(id)) throw new HttpError(409, "This session is already opening.");
  resuming.add(id);
  try {
    const { session, path } = await locate(profile, id);
    const owned = live.get(id);
    if (owned) return owned;
    if (session.control !== "resume" || !path) throw new HttpError(409, "This session is open in another program. Take it over, or close it there.");
    const { items, lines } = await readTail(path);
    return await begun(new LiveSession({ profile, cwd: folderOf(session.cwd), title: session.title, mode, resume: id, ...rights(cameFrom(id)), history: items, answeredAt: session.answeredAt, stop: stopIn(lines), ...(again ?? chosenAfter(id, lines)) }));
  } finally {
    resuming.delete(id);
  }
}

/** A second conversation with everything up to one answer. The first one, and all files, stay as they are. */
async function copyOf(profile: Profile, id: string, upTo: string, mode: Mode): Promise<LiveSession> {
  const { session } = await locate(profile, id, 3_000), path = await findTranscript(profile, id);
  const { items, lines } = path ? await readTail(path) : { items: [], lines: [] }, end = items.findIndex((i) => i.kind === "text" && i.uuid === upTo);
  const codex = isCodex(profile), copy = codex ? codexCopy(lines, upTo) : undefined, to = codex ? copy?.turn : upTo;
  if (end < 0 || !to) throw new HttpError(404, "This answer is not saved yet, or it is too far back.");
  const next = await begun(new LiveSession({ profile, cwd: folderOf(session.cwd), title: `Copy: ${session.title.slice(0, 90)}`, mode, copy: { of: id, upTo: to }, ...rights(cameFrom(id)), history: [...(copy?.history ?? items.slice(0, end + 1)), { kind: "note", text: "This is a copy. The first conversation stays as it is. Files on the computer are the same for both." }] }));
  noteCopy(id, { profile, id: next.id }, true);
  return next;
}

/**
 * A new conversation from right before one of your messages, which now has another text. The first one closes, and stays as it is in the list.
 * Files on the computer do not go back. Nothing changes before the new one runs: until then your text and the first one are safe.
 */
async function editOf(profile: Profile, id: string, uuid: string, mode: Mode, { text, photos }: { text: string; photos: Photo[] }): Promise<{ session: Session; back: { text: string; photos: Photo[] }[] }> {
  const codex = isCodex(profile);
  if (!/^[\w-]{1,100}$/.test(uuid)) throw new HttpError(400, "Say which message you edit.");
  const { session } = await locate(profile, id), owned = live.get(id), said = owned?.items.find((i) => i.kind === "user" && i.uuid === uuid);
  if (session.profile !== profile) throw new HttpError(409, "This session belongs to a different profile.");
  if (session.control !== "full" && session.control !== "resume") throw new HttpError(409, "This session is open in another program. Take it over, or close it there.");
  if (said?.kind === "user" && said.queued) throw new HttpError(409, "This message is still waiting.");
  const path = await findTranscript(profile, id), at = path ? await promptAt(path, uuid, 400) : null;
  if (at?.mid || (said?.kind === "user" && said.mid)) throw new HttpError(409, "This message arrived during the turn, or together with another one. So nothing can start right before it. Edit the message before it.");
  if (!at) throw new HttpError(404, "This message is not in the saved conversation.");
  if (codex && !at.beforeTurn) throw new HttpError(409, "This older message has no Codex turn to edit.");
  const title = at.parent || at.beforeTurn ? `Edit: ${session.title.replace(/^((Edit|Copy): )+/, "").slice(0, 90)}` : titleOf(text);
  const next = new LiveSession({
    profile, cwd: folderOf(session.cwd), title, mode, ...(codex ? { copy: { of: id, before: at.beforeTurn } } : at.parent ? { copy: { of: id, upTo: at.parent } } : {}), ...rights(cameFrom(id)), model: owned && owned.model !== "default" ? owned.model : undefined, effort: CODEX_EFFORTS.find((e) => e === owned?.effort),
    history: [...at.before, { kind: "note", text: "You edited your message here. The conversation from before is in the list. Files on the computer stay as they are." }],
  });
  try { await next.ready(); } catch (e) { next.close(); throw new HttpError(502, `The new session did not start, so nothing changed here: ${(e as Error).message}`); }
  noteCopy(id, { profile, id: next.id }, Boolean(at.parent || at.beforeTurn));
  const back = owned ? await owned.giveUp() : [];
  next.say(text, photos);
  return { session: next.summary(), back };
}

async function stopBackground(profile: Profile, id: string): Promise<void> {
  const { session, jobId, path } = await locate(profile, id);
  if (session.control !== "background" || !jobId) throw new HttpError(409, "Only a background session can be stopped from here.");
  // A new session saves its first line after a few seconds. Stopped before that, its work is lost.
  if (!path) throw new HttpError(409, "This session has saved nothing yet. Try again in a few seconds.");
  await claude(profile, ["stop", jobId]);
  for (let i = 0; i < 20; i++) {
    if (!(await listRunning(profile, 0)).some((s) => s.sessionId === id && s.status)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new HttpError(504, "The session did not stop within 10 seconds. Nothing was resumed.");
}

/**
 * Closes the program that has this session open: a terminal, or Claude Desktop. `pid` is the one that your dialog
 * named, so a program that opened the session after that stays open.
 */
async function closeElsewhere(profile: Profile, id: string, pid: unknown): Promise<void> {
  if ([...live.values()].some((s) => s.memory()?.pid === pid)) throw new HttpError(409, "This session is open here already.");
  const there = (await listRunning(profile, 0)).find((s) => s.sessionId === id && s.held?.pid === pid);
  if (!there) throw new HttpError(409, "The program that had this session open has changed. Nothing was closed. Look at the session again.");
  if (!(await findTranscript(profile, id))) throw new HttpError(409, "This session has saved nothing yet, so its text would be lost. Close it there.");
  await endHolder(there.on!, there.held!.pid, id);
  await new Promise((r) => setTimeout(r, 1_000)); // a program that starts it again does so at once
  const again = (await listRunning(profile, 0)).find((s) => s.sessionId === id && s.held?.pid !== live.get(id)?.memory()?.pid);
  if (again) throw new HttpError(409, "It closed, but it is still open in another program. Look at the session again.");
}

/** Snapshot first, then changes. A reconnecting phone gets a new snapshot, so there is nothing to replay. */
async function stream(req: IncomingMessage, res: ServerResponse, profile: Profile, id: string): Promise<void> {
  const send = (event: object) => { res.write(`data: ${JSON.stringify(event)}\n\n`); };
  const open = () => res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
  const timers: NodeJS.Timeout[] = [];
  let stopped = false;
  let unsubscribe = () => {}, unmove = () => {};
  req.on("close", () => { stopped = true; timers.forEach(clearInterval); unsubscribe(); unmove(); });
  const tellMoves = () => { unmove = onMove((m) => { if (m.from.id === id || m.to.id === id) send({ type: "move", move: moveOf(id) }); }); };

  const owned = live.get(id);
  if (owned) {
    open();
    tellMoves();
    send({ type: "snapshot", edits: true, move: moveOf(id), session: owned.summary(), mode: owned.mode, model: owned.model, effort: owned.effort, halted: owned.halted, items: owned.items.slice(-400), partial: owned.partial, pending: owned.pending, init: owned.init, work: owned.workNow, todos: owned.todos, meter: owned.meter, suggestion: owned.suggestion });
    unsubscribe = owned.subscribe((e: LiveEvent) => { send(e); if (e.type === "closed") res.end(); });
  } else {
    const { session, path } = await locate(profile, id, 3_000);
    const tail = path ? await readTail(path) : { items: [], next: 0, lines: [] };
    let todos = await readTodos(profile, id);
    if (stopped) return;
    open();
    tellMoves();
    send({ type: "snapshot", edits: true, move: moveOf(id), session, items: tail.items, partial: "", pending: [], work: [], todos });
    let next = tail.next;
    let known = `${session.control}/${session.status}`;
    let working = false;
    timers.push(setInterval(async () => {
      if (working) return;
      working = true;
      try {
        if (path) {
          const more = await readFrom(path, next);
          next = more.next;
          parseLines(more.text).flatMap(toItems).forEach((item) => send({ type: "item", item }));
        }
        const latest = await readTodos(profile, id);
        if (JSON.stringify(latest) !== JSON.stringify(todos)) send({ type: "todos", todos: (todos = latest) });
        const now = await locate(profile, id, 4_000);
        // Opened before the first save: the page reconnects and gets the conversation.
        if (!path && now.path) { send({ type: "closed" }); res.end(); return; }
        const state = `${now.session.control}/${now.session.status}`;
        if (state !== known) {
          known = state;
          if (now.session.control !== session.control) { send({ type: "closed" }); res.end(); }
          else send({ type: "status", status: now.session.status });
        }
      } catch { /* A list call can fail once; the next tick tries again. */ } finally { working = false; }
    }, 1_500));
  }
  timers.push(setInterval(() => res.write(": keep-alive\n\n"), 20_000));
}

async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.headers["x-link"] !== LINK) throw new HttpError(409, `The page is newer than the service that runs your sessions. Restart that service: systemctl --user restart ${process.env.DASHBOARD_UNIT ?? "claude-dashboard"}-sessions`);
  if (req.method === "GET" && url.pathname === "/live") {
    const all = [...live.values()];
    await Promise.all(all.map(async (s) => s.takeName(await savedNames(s.profile, s.id).catch(() => ({ name: "", made: "" })))));
    return json(res, 200, { sessions: all.map((s) => ({ ...s.summary(), browser: s.browser, used: s.browserUsed, ...(s.chrome && { chrome: s.chrome }) })), limits: all.map((s) => ({ profile: s.profile, fiveHour: s.meter.fiveHour })), moves, part: PART, started: STARTED, waits: waits(), carries: true } satisfies Open);
  }
  // What a move of this session stops, and what goes along by itself.
  if (req.method === "GET" && url.pathname === "/leaves") {
    const s = live.get(url.searchParams.get("id") ?? "");
    return json(res, 200, s ? { work: s.workNow.map((w) => w.title), unread: s.halted ? s.halted.unsent.length : s.items.filter((i) => i.kind === "user" && i.queued).length, model: s.model } satisfies Leaves : {});
  }
  if (req.method === "GET" && url.pathname === "/memory") return json(res, 200, { sessions: [...live.values()].map((s) => s.memory()).filter((m) => m !== null) });
  if (req.method === "GET" && url.pathname === "/api/catalog") return json(res, 200, await catalog(parseProfile(url.searchParams.get("profile")), parseFolder(url.searchParams.get("cwd"))));
  const match = url.pathname.match(/^\/api\/sessions\/([0-9a-f-]{36})\/(\w+)$/);
  if (req.method === "GET" && match) {
    const [, id, what] = match;
    if (what === "stream") return stream(req, res, parseProfile(url.searchParams.get("profile")), id);
    const session = live.get(id);
    if (!session) throw new HttpError(409, "This session is not open in the dashboard.");
    if (what === "pending") return json(res, 200, { pending: session.pending });
    if (what === "context") return json(res, 200, await session.context());
    if (what === "mcp") return json(res, 200, { servers: await session.mcp() });
  }
  if (req.method !== "POST") throw new HttpError(404, "Not found.");
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  const body = await readBody(req, url.pathname === "/api/sessions" || ["message", "edit", "move"].includes(match?.[2] ?? "") ? MAX_PHOTOS * (MAX_PHOTO + 61_000) + 500_000 : undefined);

  if (url.pathname === "/moved") { dropMoves(body.n); return json(res, 200, {}); }
  if (url.pathname === "/carried") { carried(String(body.id)); return json(res, 200, {}); }
  if (url.pathname === "/hold") {
    const session = [...live.values()].find((s) => s.browser === body.name);
    if (!session) throw new HttpError(409, "This session is not open in the dashboard.");
    return json(res, 200, { ready: session.hold(body.on === true) });
  }
  if (url.pathname === "/chrome-sites") { for (const s of live.values()) if (s.chrome?.id === body.id) s.setSites(body.sites, Array.isArray(body.waits) && body.waits.includes(s.chrome!.key)); return json(res, 200, {}); }
  if (url.pathname === "/chrome") {
    const session = [...live.values()].find((s) => s.browser === body.name);
    if (!session) throw new HttpError(409, "This session is not open in the dashboard.");
    await session.useChrome(body.uses ?? null);
    return json(res, 200, {});
  }
  if (url.pathname === "/shut") {
    const session = [...live.values()].find((s) => s.browser === body.name);
    if (!session) throw new HttpError(409, "This session is not open in the dashboard.");
    if (body.on === true) return json(res, 200, { ready: session.shutBrowser(typeof body.quiet === "number" ? body.quiet : undefined) });
    session.unshutBrowser(body.gone === true);
    return json(res, 200, {});
  }
  if (url.pathname === "/close-unused") { for (const s of live.values()) if (isUnused(s, body.hours) && !isLeaving(s.id) && !isArriving(s.id)) s.close(); return json(res, 200, {}); }
  if (url.pathname === "/api/sessions") {
    const { text, photos } = parseMessage(body);
    const cwd = parseFolder(body.cwd);
    const profile = parseProfile(body.profile);
    const wrong = wrongFolder(profile, cwd);
    if (wrong) throw new HttpError(400, wrong);
    const title = titleOf(text);
    if (body.worktree === true && gitTop(cwd) !== cwd) throw new HttpError(400, "This folder is not the top of a Git project, so it cannot have a worktree.");
    if (body.worktree === true && text.startsWith("!")) throw new HttpError(400, "A session in its own worktree starts with a message, not with a shell command.");
    const codex = isCodex(profile), mode = parseMode(body.mode), model = body.model ? parseModel(body.model) : undefined;
    const effort = body.effort ? (codex ? codexEffort : parseEffort)(body.effort) : undefined;
    const branch = body.worktree === true ? worktreeName(title) : undefined;
    const start = (folder: string) => begun(new LiveSession({ profile, cwd: folder, title, ...(!codex && branch ? { worktree: branch } : {}), mode, model, effort }));
    const session = codex && branch ? await codexWorktree(profile, cwd, branch, start) : await start(cwd);
    session.say(text, photos);
    return json(res, 201, session.summary());
  }
  if (!match) throw new HttpError(404, "Not found.");
  const [, id, action] = match;
  const owned = live.get(id);
  const needOwned = (): LiveSession => {
    if (!owned) throw new HttpError(409, "This session is not open in the dashboard.");
    return owned;
  };

  const leaves = isLeaving(id), comes = isArriving(id);
  if (leaves && !["move", "cancelmove"].includes(action)) throw new HttpError(409, `This session continues in ${nameOf(leaves.to.profile)} now. Wait for the first answer there, or cancel the move.`);
  if (comes && !["answer", "interrupt", "close", "cancelmove"].includes(action)) throw new HttpError(409, `Wait for the first answer in ${nameOf(comes.to.profile)}. Until then this session can still go back.`);

  switch (action) {
    case "move": {
      const { text, photos } = parseMessage(body);
      if (body.kind !== "whole" && body.kind !== "brief") throw new HttpError(400, "Say what goes along.");
      const next = await carry({ id, profile: parseProfile(body.profile), to: parseProfile(body.to), kind: body.kind, brief: body.kind === "brief" ? parseText(body.brief).slice(0, 20_000) : "", text, photos, mode: owned ? owned.mode : parseMode(body.mode), model: body.model ? parseModel(body.model) : undefined, effort: body.effort ? parseEffort(body.effort) : undefined });
      return json(res, 201, next.summary());
    }
    case "cancelmove": cancelMove(id); return json(res, 200, {});
    case "dropmove": return json(res, 200, dropFailed(id, body.id));
    case "message": {
      const { text, photos } = parseMessage(body);
      if (body.steer === true) {
        const current = needOwned();
        if (parseProfile(body.profile) !== current.profile) throw new HttpError(409, "This session belongs to a different profile.");
        await current.steer(text, photos);
        return json(res, 200, current.summary());
      }
      const session = owned ?? (await resumeHere(parseProfile(body.profile), id, parseMode(body.mode)));
      session.say(text, photos);
      return json(res, 200, session.summary());
    }
    case "takeback": {
      const back = await needOwned().takeBack(parseText(body.uuid));
      if (!back) throw new HttpError(409, "Too late: Claude has read this message already.");
      return json(res, 200, back);
    }
    case "run": {
      const command = parseText(body.command);
      const session = owned ?? (await resumeHere(parseProfile(body.profile), id, parseMode(body.mode)));
      return json(res, 200, { id: session.run(command) });
    }
    case "stopshell": {
      if (!needOwned().stopShell(parseText(body.id))) throw new HttpError(409, "It already ended.");
      return json(res, 200, {});
    }
    case "stopwork": {
      if (!(await needOwned().stopWork(parseText(body.id)))) throw new HttpError(409, "It already ended.");
      return json(res, 200, {});
    }
    case "takeover": {
      if (body.pid === undefined) await stopBackground(parseProfile(body.profile), id);
      else if (!owned) await closeElsewhere(parseProfile(body.profile), id, body.pid);
      return json(res, 200, (await resumeHere(parseProfile(body.profile), id, parseMode(body.mode))).summary());
    }
    case "stop": await stopBackground(parseProfile(body.profile), id); return json(res, 200, {});
    case "end": await closeElsewhere(parseProfile(body.profile), id, body.pid); return json(res, 200, {});
    case "continue": {
      if (!needOwned().halted) throw new HttpError(409, "This session already goes on.");
      needOwned().goOn();
      return json(res, 200, {});
    }
    case "leave": needOwned().leaveIt(); return json(res, 200, {});
    case "copy": return json(res, 201, (await copyOf(parseProfile(body.profile), id, String(body.upTo), parseMode(body.mode))).summary());
    case "edit": return json(res, 201, await editOf(parseProfile(body.profile), id, String(body.uuid), parseMode(body.mode), parseMessage(body)));
    case "interrupt": {
      if (body.back === true) return json(res, 200, { back: await needOwned().stop() });
      if (body.waits !== undefined && !needOwned().isWaiting(parseText(body.waits))) throw new HttpError(409, "Claude has read this message already.");
      await needOwned().interrupt(); // Claude reads next what waits
      return json(res, 200, {});
    }
    case "close": needOwned().close(); return json(res, 200, {});
    // Looks and closes in one step, so none is closed that just got a message from another device. When something would stop, it stays open and the page asks you.
    case "closeidle": {
      const session = needOwned(), stops = whatStops(session);
      if (!stops) session.close();
      return json(res, 200, { closed: !stops, stops });
    }
    case "mode": await needOwned().setMode(parseMode(body.mode)); return json(res, 200, {});
    case "model": await needOwned().setModel(parseModel(body.model)); return json(res, 200, {});
    case "effort": await needOwned().setEffort(isCodex(needOwned().profile) ? body.effort === "" ? "" : codexEffort(body.effort) : parseEffort(body.effort)); return json(res, 200, {});
    case "rename": needOwned().rename(parseText(body.title).replace(/\s+/g, " ").slice(0, 100)); return json(res, 200, {});
    case "answer": {
      const session = needOwned();
      const pending = session.pending.find((p) => p.requestId === body.requestId);
      if (!pending) throw new HttpError(409, "This request was already answered.");
      if (body.decision === "always") {
        if (!session.allowAlways(pending.requestId)) throw new HttpError(409, "Claude Code does not offer Always allow for this action.");
        return json(res, 200, {});
      }
      if (body.decision !== "allow" && body.decision !== "deny") throw new HttpError(400, "Choose allow or deny.");
      if (body.decision === "deny") {
        session.answer(pending.requestId, { behavior: "deny", message: typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : DENIED });
      } else if (pending.tool === "AskUserQuestion") {
        const answers = Object.entries(body.answers ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "");
        if (!answers.length) throw new HttpError(400, "Answer the question first.");
        session.answer(pending.requestId, { behavior: "allow", updatedInput: { ...pending.input, answers: Object.fromEntries(answers) } });
      } else {
        session.answer(pending.requestId, { behavior: "allow", updatedInput: pending.input });
      }
      return json(res, 200, {});
    }
    default: throw new HttpError(404, "Not found.");
  }
}

const server = createServer(async (req, res) => {
  try { await handle(req, res, new URL(req.url ?? "/", "http://host")); } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) res.end();
    else json(res, status, { error: (e as Error).message });
  }
});

/** Refuses when another one runs: two of them would write to the same conversations. */
export const listen = (): Promise<void> => holdSocket(server, SOCKET, "session", prepareGroups);
/** Opens the sessions of the last run again. */
export function begin(): void {
  setInterval(() => { for (const s of live.values()) s.tellEnded(); }, 3_000);
  void reopenAll((o) => resumeHere(o.profile, o.id, o.mode, { model: o.model === "default" ? undefined : o.model, effort: o.effort || undefined, halted: o.busy || o.unsent.length ? { unsent: o.unsent } : null }), readState("settings.json", { reopen: true }).reopen !== false, settleMoves).catch(console.error);
}
export async function stop(): Promise<void> {
  leaveMoves();
  saveOpen(true);
  // Windows ends Claude Code at once when Hwee ends. So it gets the time to save the conversation first.
  const ends = [...live.values()].map((s) => (WINDOWS ? s.end(true) : s.close(true)));
  if (WINDOWS) await Promise.race([Promise.all(ends), new Promise((r) => setTimeout(r, 4_000))]);
  dropSocket(SOCKET);
}

if (import.meta.main) {
  await listen();
  begin();
  console.log(`Session service ${PART} on ${SOCKET}`);
  whenTold(() => void stop().finally(() => process.exit(0)));
}
