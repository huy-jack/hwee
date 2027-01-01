/** A small server with made-up answers. The test decides what it says and when, and it writes down every request. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { sendDownload, type SessionFiles } from "../src/files.ts";
import type { FileText } from "../src/filetext.ts";
import type { Gallery, Piece } from "../src/gallery.ts";
import { findMedia, sendMedia } from "../src/media.ts";
import type { Stops } from "../src/live.ts";
import type { Moves } from "../src/moved.ts";
import type { TerminalInfo, ToPage } from "../src/terminals.ts";
import type { Item } from "../src/transcript.ts";
import * as data from "./data.ts";
import { report } from "./pdfs.ts";

import type { Link, TicketLook } from "../src/tickets.ts";
export type Files = (path: string, req: IncomingMessage, res: ServerResponse) => boolean;
/** Real files, sent by the real code: a browser plays them in parts. */
const INVITE = "https://box.example.ts.net/#/invite/";
const PLAYED = mkdtempSync(join(tmpdir(), "page-media-"));
for (const [name, bytes] of Object.entries({ "voice.wav": data.WAV, "demo.webm": data.WEBM, "broken.mp4": Buffer.from("no video") })) writeFileSync(join(PLAYED, name), bytes);
/** What is in each file of a session. */
export const BYTES = Buffer.from("made up for a test\n"), KEPT = join(PLAYED, "file");
writeFileSync(KEPT, BYTES);
/** What the reader gets of a PDF. Only the reader says which version it wants. */
export const REPORT = report(), PAGES = join(PLAYED, "report.pdf");
writeFileSync(PAGES, REPORT);
/** An answer that is a file to keep. The real code sends it. */
class Sent { path: string; pages: boolean; constructor(path: string, pages: boolean) { this.path = path; this.pages = pages; } }
type Answer = unknown | ((body: any, url: URL) => unknown);

export class Fixture {
  sessions = data.sessions();
  others = data.others();
  /** What keeps an idle session open until you say yes. */ stops: Record<string, Stops> = {};
  pins = [data.ID.pinned]; cleared: Record<string, { to: string; at: number }> = {};
  tells: string[] = [];
  /** Sessions that go to another profile. `carries` is false with an older session service. */ moves: Record<string, Moves> = {}; carries = true;
  errors: string[] = [];
  locked = false;
  /** Whether an invite link opens from the internet. */
  funnel: boolean | null = true;
  /** Your own Chromes, in Settings, Security. */
  chromes = { left: 0, open: false, extension: { version: "1.2.0", url: "https://github.com/huy-jack/hwee/releases/download/v1.37.0/hwee-extension.zip" }, chromes: [] as { id: string; name: string; made: number; seen: number; on: boolean; old: boolean }[] };
  /** What the login screen offers, and what Settings, Security shows. */
  ways = { password: true, passkey: false };
  access: any = { open: false, can: true, invite: null, passkeys: [{ id: "k1", name: "iPhone, Safari", made: data.NOW - 3 * 86_400_000, used: data.NOW - 7_200_000, site: "" }, { id: "k2", name: "Mac, Chrome", made: data.NOW - 40 * 86_400_000, used: null, site: "old-name.example.ts.net" }],
    logins: [{ id: "l1", name: "Linux, Chrome", passkey: false, key: "", made: data.NOW - 86_400_000, seen: data.NOW, here: true }, { id: "l2", name: "iPhone, app", passkey: true, key: "iPhone, Safari", made: data.NOW - 3 * 86_400_000, seen: data.NOW - 7_200_000, here: false }] };
  /** Settings, Phone and devices. */
  phone: any = { tailscale: { app: "linux", state: "on", account: "anna@example.com", network: "example.ts.net", name: "box.example.ts.net", way: "public", address: "https://box.example.ts.net", ends: data.NOW + 124 * 86_400_000, soon: false, peers: [{ id: "p1", name: "macbook", os: "macOS" }] },
    tried: { ok: true, at: data.NOW - 120_000 }, open: false, now: data.NOW, keys: 2, newer: "", link: null, came: null,
    devices: [{ id: "l1", name: "Linux, Chrome", here: true, passkey: false, hears: false, seen: data.NOW }, { id: "l2", name: "iPhone, app", here: false, passkey: true, hears: true, seen: data.NOW - 7_200_000 }, { id: "l3", name: "iPhone, Safari", here: false, passkey: true, hears: false, seen: data.NOW - 3 * 86_400_000 }] };
  /** What the server keeps from the settings page. */
  settings: any = { start: { acme: { folder: "", model: "", effort: "", mode: "", worktree: false }, "private": { folder: "", model: "", effort: "", mode: "", worktree: false } }, run: "risky", steps: "folded", warnAt: 80, quiet: null, reopen: true, idleHours: 0, days: 14, voice: "v3", awake: false, updates: "tell" };
  /** If the computer really stays awake. Undefined: the server follows the switch at once. */ awake: any = undefined;
  /** The to-do list of Acme. Undefined: a server from before there was one. */ agenda: any = undefined; /** The row that Undo brings back. */ gone: any = null;
  /** What is new since the last update. Undefined: nothing, or a server from before it said that. */ news: any = undefined;
  prompts: Record<string, string[]> = { acme: ["Run the tests and fix what fails", "merge", "Explain this in simple words, with one example for each part"], "private": [] };
  profiles: any[] = [{ id: "acme", name: "Acme", colour: "pink", first: "~/dev/acme/shop" }, { id: "private", name: "Private", colour: "teal", first: "~/dev" }];
  details: any = { profiles: [
    { id: "acme", name: "Acme", dir: "~/.claude-acme", normal: false, folders: ["~/dev/acme"], colour: "pink", keys: false, exists: true, login: "CLAUDE_CONFIG_DIR=~/.claude-acme claude auth login" },
    { id: "private", name: "Private", dir: "~/.claude", normal: true, folders: [], colour: "teal", keys: false, exists: true, login: "claude auth login" }], found: ["~/.claude-client"] };
  /** Memory and disk of the server. Null: nothing measures them, so the page shows nothing. */
  health: any = null;
  /** Who uses the memory. One that closed is no longer in it. */
  users: any = structuredClone(data.users);
  /** `limits` is false on a Mac. `measures` is false on a Linux without python3. */ measures = true; limits = true;
  /** New versions of Hwee. Null: this server knows nothing about them. The first is what each look at the list brings, the second is for the settings. */
  update: any = null; updates: any = null;
  /** Your labels, by session. */
  labels: Record<string, { text: string; colour: string }> = {};
  /** What a session says when its page opens. */
  snapshot: Record<string, object> = {};
  /** What a session made. Most made nothing. */
  results: Record<string, object> = {};
  /** Its pictures, videos and sound. Most have none. */
  galleries: Record<string, object> = {};
  /** Its files. Without an entry: what the texts of its snapshot name. */
  files: Record<string, SessionFiles> = {};
  /** What you deleted. */ batches: any[] = []; /** Why a picture stays, by its id. */ locks: Record<string, string> = {}; media: any = null; #reads = 0;
  /** The ticket of a session, the ones to choose from, and what Claude is connected to in each profile. */
  tickets: Record<string, TicketLook> = {}; named = data.named; links: Record<string, Link[]> = {};
  /** Answers for one address, for example "POST /api/sessions". They win over the normal ones. */
  on = new Map<string, Answer>();
  /** The open terminals, what each shows when a page comes, and what was typed or sent to it. */
  terminals: TerminalInfo[] = []; screens: Record<string, string> = {}; typed: string[] = [];
  #lines = new Map<string, Set<WebSocket>>();
  log: string[] = [];
  /** The key of each message, in the order they came. */
  keys: string[] = [];
  /** Requests that wait until `release`, so a test can look at "Loading…". */
  hold: RegExp | null = null;
  open = 0;
  /** What the notifications count, by profile. */ waiting: Record<string, number> = { acme: 9, private: 2 };
  /** Everything that came in or went out, to see when the page is quiet. */
  count = 0;
  #held: (() => void)[] = [];
  #streams = new Map<string, Set<ServerResponse>>();
  #server: Server;
  #files: Files;

  constructor(files: Files) {
    this.#files = files;
    this.#server = createServer((req, res) => void this.#answer(req, res));
    const sockets = new WebSocketServer({ noServer: true });
    this.#server.on("upgrade", (req, socket, head) => {
      const [, id, query] = req.url!.match(/^\/api\/terminals\/([^/]+)\/ws(.*)$/)!;
      if (this.locked || !this.terminals.some((t) => t.id === id)) return void socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
      sockets.handleUpgrade(req, socket, head, (ws) => {
        const all = this.#lines.get(id) ?? new Set(), size = new URLSearchParams(query); this.#lines.set(id, all.add(ws)); this.count++;
        ws.on("close", () => all.delete(ws)).on("message", (m) => { this.count++; this.typed.push(String(m)); });
        this.tell(id, { type: "screen", data: this.screens[id] ?? "~/dev/shop $ ", cols: Number(size.get("cols")) || 80, rows: Number(size.get("rows")) || 24, limitGb: 6 });
      });
    });
  }
  async start(port = 0) { await new Promise<void>((r) => this.#server.listen(port, "127.0.0.1", r)); return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`; }
  stop() { this.drop(); this.cut(); this.#server.close(); this.#server.closeAllConnections(); }
  /** As the server does: the session leaves every row, and goes under the row of `key`. "": under none. */
  attach(session: string, key: string, profile: string) { for (const r of this.agenda.rows) { r.sessions = (r.sessions ?? []).filter((x: any) => x.id !== session); if (r.key === key) r.sessions.unshift({ id: session, profile, closed: false }); } }
  send(id: string, ...events: object[]) { for (const s of this.#streams.get(id) ?? []) for (const e of events) s.write(`data: ${JSON.stringify(e)}\n\n`); }
  /** The connection of each open session breaks. */
  drop() { for (const set of this.#streams.values()) for (const s of set) s.destroy(); this.#streams.clear(); }
  /** To each page that shows this terminal. A text is output of the shell. */
  tell(id: string, m: ToPage | string) { this.count++; for (const ws of this.#lines.get(id) ?? []) ws.send(typeof m === "string" ? `0${m}` : `1${JSON.stringify(m)}`); }
  /** The lines to the terminals break. */
  cut() { for (const all of this.#lines.values()) for (const ws of all) ws.terminate(); }
  release() { this.hold = null; for (const go of this.#held.splice(0)) go(); }
  /** An error answer for one address. */
  fail(what: string, error: string, status = 409) { this.on.set(what, () => { throw Object.assign(new Error(error), { status }); }); }
  get(id: string) { return [...this.sessions, ...this.others].find((s) => s.id === id)!; }

  async #answer(req: IncomingMessage, res: ServerResponse) {
    this.count++; res.on("finish", () => { this.count++; });
    const url = new URL(req.url!, "http://x"), what = `${req.method} ${url.pathname}`;
    if (this.#files(url.pathname, req, res)) return;
    let body: any = null, chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString();
    if (raw) try { body = JSON.parse(raw); } catch { body = `${raw.length} bytes`; }
    if (req.headers["idempotency-key"]) this.keys.push(String(req.headers["idempotency-key"]));
    this.log.push(`${req.method} ${req.url}${raw ? ` ${JSON.stringify(body)}` : ""}`);
    const json = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
    if (this.locked && url.pathname !== "/api/login" && !/^\/api\/((invite|phone)\/(ask|add)|passkey\/(ask|login))$/.test(url.pathname)) return json(401, { error: "Log in first." });
    const stream = url.pathname.match(/^\/api\/sessions\/([^/]+)\/stream$/);
    if (stream) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      const id = stream[1], set = this.#streams.get(id) ?? new Set(); this.#streams.set(id, set.add(res));
      res.on("close", () => set.delete(res));
      const s = this.get(id), full = s.control === "full";
      res.write(`data: ${JSON.stringify({ type: "snapshot", edits: true, session: s, items: data.items(), partial: "", pending: [], work: [], todos: [], move: this.moves[id] ?? {}, ...(full ? { mode: "default", model: "default", effort: "", halted: null, init: null, meter: null } : {}), ...this.snapshot[id] })}\n\n`);
      return;
    }
    const screen = url.pathname.match(/^\/api\/sessions\/([^/]+)\/screen$/);
    if (screen) { // send to it with "screen <id>"
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).write(": open\n\n");
      const id = `screen ${screen[1]}`, set = this.#streams.get(id) ?? new Set(); this.#streams.set(id, set.add(res));
      res.on("close", () => set.delete(res));
      return;
    }
    if (what === "GET /api/media") { const found = await findMedia(PLAYED, url.searchParams.get("path")!.split("/").pop()!); return typeof found === "string" ? json(404, { error: found }) : sendMedia(req, res, found, url.searchParams.has("save")); }
    this.open++;
    try {
      if (this.hold?.test(`${req.method} ${req.url}`)) { this.open--; await new Promise<void>((r) => this.#held.push(r)); this.open++; }
      const own = this.on.get(what), value = own === undefined ? this.#normal(what, url, body) : typeof own === "function" ? own(body, url) : own;
      if (value instanceof Sent) sendDownload(req, res, { handle: await open(value.pages ? PAGES : KEPT), path: value.path, size: value.pages ? REPORT.length : BYTES.length, changed: data.NOW });
      else if (value === undefined) json(404, { error: "Not found." });
      else if (Buffer.isBuffer(value)) res.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=600" }).end(value);
      else if (value instanceof Int16Array) res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store", "x-sample-rate": "44100" }).end(Buffer.from(value.buffer));
      else json(200, value);
    } catch (e: any) { json(e.status ?? 500, { error: e.message, full: e.full }); }
    finally { this.open--; }
  }
  /** `peek`: the real server asks nobody then, so a new session has only the number. */
  #ticket(id: string, peek: boolean): TicketLook { const t = this.tickets[id] ?? data.ticketLook(); return peek ? { ...t, ticket: null, at: 0, problem: "", trouble: "" } : t; }
  /** The page asks for every session: the server also finds those that the list does not know yet. */
  #pulls(id: string) { const s = this.get(id); return s?.pulls?.length ? { prs: data.bitbucketPrs(), more: 0 } : s?.prs.length ? { prs: data.prs(), more: 2 } : { prs: [], more: 0 }; }
  #filesOf(id: string): SessionFiles { return this.files[id] ?? data.filesIn((this.snapshot[id] as { items?: Item[] } | undefined)?.items ?? data.items()); }
  /** With the words of the real server when it refuses. */
  #fileOf(id: string, file: string | null) {
    const { files, open } = this.#filesOf(id), f = files.find((x) => x.id === file), no = (status: number, why: string) => Object.assign(new Error(why), { status });
    if (!open) throw no(403, "This is the public address. Turn on Tailscale on this device to open files.");
    if (!f) throw no(404, "This file is not there any more, or Claude did not name it in this session.");
    return f;
  }
  #normal(what: string, url: URL, body: any): unknown {
    const q = url.searchParams, profile = q.get("profile") ?? body?.profile;
    switch (what) {
      case "GET /api/sessions": { // a new device has no profile yet, and one can be removed: then it is the first one
        const at = this.profiles.some((p) => p.id === profile) ? profile : this.profiles[0].id, own = at === "acme";
        return { profile: at, profiles: this.profiles, sessions: own ? this.sessions : at === "private" ? this.others : [], errors: this.errors, pins: own ? this.pins : [], cleared: this.cleared, labels: this.labels, moves: this.moves, carries: this.carries, tells: this.tells, settings: this.settings, awake: this.awake ?? { state: this.settings.awake ? "on" : "off", why: "", system: "windows", partly: false }, health: this.health, update: this.update, measures: this.measures, limits: this.limits, waiting: this.waiting, ...(own && this.agenda && { agenda: this.agenda }), ...(this.news && { news: this.news }) };
      }
      case "GET /api/login": return this.ways;
      case "GET /api/logins": return this.access;
      case "POST /api/invite/new": this.access = { ...this.access, invite: { name: body.name, made: data.NOW, left: 600_000 } }; return { link: `${INVITE}${"0123456789abcdef".repeat(4)}`, made: data.NOW, open: this.funnel };
      case "POST /api/invite/cancel": this.access = { ...this.access, invite: null }; return {};
      case "POST /api/invite/ask": return { challenge: "AAAA", rp: { name: "Hwee", id: "127.0.0.1" }, user: { id: "AAAA", name: "Anna", displayName: "Anna" }, pubKeyCredParams: [{ alg: -7, type: "public-key" }] };
      case "POST /api/invite/add": return {};
      case "GET /api/chromes": return this.chromes;
      case "POST /api/chromes/new": this.chromes = { ...this.chromes, left: 300_000 }; return { line: `https://box.example.ts.net/#/chrome/${"0123456789abcdef".repeat(4)}`, left: 300_000 };
      case "POST /api/chromes/cancel": this.chromes = { ...this.chromes, left: 0 }; return {};
      case "POST /api/chromes/remove": this.chromes = { ...this.chromes, chromes: this.chromes.chromes.filter((c) => c.id !== body.id) }; return {};
      case "GET /api/phone": return this.phone;
      case "POST /api/phone/new": this.phone = { ...this.phone, link: { made: data.NOW, left: 600_000 } }; return { link: `https://box.example.ts.net/#/phone/${"0123456789abcdef".repeat(4)}`, made: data.NOW };
      case "POST /api/phone/cancel": this.phone = { ...this.phone, link: null }; return {};
      case "POST /api/phone/ask": return this.#normal("POST /api/invite/ask", url, body);
      case "POST /api/phone/add": case "POST /api/passkey/login": this.locked = false; return {};
      case "POST /api/passkey/ask": return { challenge: "AAAA", rpId: "127.0.0.1", allowCredentials: [], userVerification: "required" };
      case "POST /api/logout": this.locked = true; return {};
      case "POST /api/logins/end": this.access = { ...this.access, logins: this.access.logins.filter((l: any) => l.id !== body.id) }; return {};
      case "POST /api/passkeys/remove": this.access = { ...this.access, passkeys: this.access.passkeys.filter((k: any) => k.id !== body.id) }; return {};
      case "GET /api/profiles": return this.details;
      case "GET /api/profiles/check": return profile === "private" ? { ok: false, text: "Not logged in." } : { ok: true, text: "Logged in as me@example.com (max)" };
      case "POST /api/profiles/save": {
        const old = this.details.profiles.find((p: any) => p.id === body.id), id = body.id ?? body.name.toLowerCase(), one = { ...old, normal: false, exists: true, login: `CLAUDE_CONFIG_DIR=${body.dir} claude auth login`, colour: "blue", ...body, id };
        this.details = { profiles: old ? this.details.profiles.map((p: any) => (p === old ? one : p)) : [...this.details.profiles, one], found: this.details.found.filter((f: string) => f !== body.dir) };
        this.profiles = this.details.profiles.map((p: any) => ({ id: p.id, name: p.name, colour: p.colour, first: "~/dev" }));
        return { id, profile: id, profiles: this.profiles };
      }
      case "POST /api/profiles/remove": this.profiles = this.profiles.filter((p) => p.id !== body.id); this.details = { ...this.details, profiles: this.details.profiles.filter((p: any) => p.id !== body.id) }; return { profiles: this.profiles };
      case "GET /api/catalog": return data.catalog;
      case "GET /api/files": return { files: q.get("docs") ? ["docs/notes.md", "README.md"].filter((f) => f.toLowerCase().includes(q.get("q")!.toLowerCase())) : ["src/", "src/total.ts", "a file.txt"].filter((f) => f.includes(q.get("q")!)) };
      case "POST /api/files": return { path: `/home/me/.local/share/claude-dashboard/files/0a1b2c3d/${q.get("name")}` };
      case "GET /api/exists": return { found: /^(~\/|src\/|docs\/|a file|README)/.test(q.get("name")!) };
      case "GET /api/server": return { health: this.health, ...this.users };
      case "GET /api/server/history": return { points: data.points(q.get("range")!) };
      case "GET /api/usage": return data.uses;
      case "GET /api/profiles/room": return data.rooms;
      case "GET /api/server/disk": case "POST /api/server/clean": return { places: data.places };
      case "GET /api/version": return { id: "abc1234", date: "2026-12-20", started: data.NOW - 60 * 60_000 };
      case "GET /api/update": case "POST /api/update/check": case "POST /api/update/start": return this.updates;
      case "POST /api/update/skip": this.updates = { ...this.updates, skipped: body.version !== "" }; this.update = { ...this.update, next: body.version ? "" : this.updates.next.version }; return this.updates;
      case "POST /api/settings": {
        const s = this.settings;
        this.settings = profile ? { ...s, start: { ...s.start, [profile]: { ...s.start[profile], [body.key]: body.value } } } : { ...s, [body.key]: body.value };
        return { settings: this.settings };
      }
      case "GET /api/terminals": return { terminals: this.terminals };
      case "POST /api/terminals/open": { const t: TerminalInfo = { id: `t${this.terminals.length + 1}`, session: body.session, profile: body.profile, cwd: body.cwd, name: "zsh", busy: false, made: data.NOW }; this.terminals = [...this.terminals, t]; if (body.text) this.screens[t.id] = `~/dev/shop $ ${body.text}`; return t; }
      case "POST /api/terminals/close": this.terminals = this.terminals.filter((t) => t.id !== body.id); return {};
      case "GET /api/folder": return { git: q.get("cwd")!.includes("acme") };
      case "GET /api/folders": return data.look(profile, q.get("path")!);
      case "GET /api/tickets/links": return { links: this.links[profile] ?? (q.has("fresh") ? data.links : null) };
      case "POST /api/tickets/connect": return { links: (this.links[profile] = (this.links[profile] ?? data.links).map((l) => (l.service !== body.service ? l : body.on ? data.linked[l.service] : { ...l, state: "off", where: [] }))) };
      case "POST /api/agenda/add": { const key = `own:n${this.agenda.rows.length}`; if (body.session) this.attach(body.session, "", profile); this.agenda.rows.push(data.todoRow(key, body.text, body.session ? { sessions: [{ id: body.session, profile, closed: false }] } : {})); return { key }; }
      case "POST /api/agenda/attach": this.attach(body.session, body.key, profile); return {};
      case "POST /api/agenda/remove": this.gone = this.agenda.rows.find((r: any) => r.key === `own:${body.id}`); this.agenda.rows = this.agenda.rows.filter((r: any) => r !== this.gone); this.agenda.undo = true; return {};
      case "POST /api/agenda/undo": if (this.gone) this.agenda.rows.push(this.gone); this.gone = null; this.agenda.undo = false; return {};
      case "POST /api/agenda/first": { const row = this.agenda.rows.find((r: any) => r.key === body.key); if (body.on && !row.first) row.was = row.group; row.first = body.on; row.group = body.on ? "move" : row.was ?? row.group; row.state = data.stateOf(row.step, undefined, undefined, row.first); return {}; }
      // Your priority, and without it again the one of the ticket or label, which the row kept.
      case "POST /api/agenda/level": { const row = this.agenda.rows.find((r: any) => r.key === body.key); row.theirs ??= { level: row.level, priority: row.priority, from: row.from }; Object.assign(row, body.level === null ? row.theirs : { level: body.level, priority: ["", "Low", "Medium", "High", "Urgent"][body.level], from: "you" }); return {}; }
      case "POST /api/agenda/owner": this.agenda.owners = (this.agenda.owners ?? []).map((o: any) => (o.name === body.owner ? { ...o, here: body.here ?? true, picked: body.here !== null } : o)); return {};
      case "POST /api/agenda/link": { const row = this.agenda.rows.find((r: any) => r.key === body.key); row.session = { id: body.session, profile, closed: false, more: 0 }; if (row.sessions) this.attach(body.session, body.key, profile); return {}; }
      case "POST /api/agenda/show": this.agenda.on = body.on; return {};
      case "POST /api/news/seen": { const items = this.news.items.filter((i: any) => !body.ids.includes(i.id)); this.news = items.length ? { ...this.news, items } : undefined; return {}; }
      case "POST /api/agenda/look": this.agenda.sources = this.agenda.sources.map((x: any) => ({ ...x, at: data.NOW })); return {};
      case "GET /api/prompts": return { prompts: this.prompts[profile] };
      case "POST /api/prompts/add": return { prompts: (this.prompts[profile] = [...this.prompts[profile], body.text]) };
      case "POST /api/prompts/remove": return { prompts: (this.prompts[profile] = this.prompts[profile].filter((p) => p !== body.text)) };
      case "GET /api/doc": return data.doc;
      case "GET /api/media/info": { const path = q.get("path")!; return { path: `/home/me/dev/shop/${path}`, type: path.endsWith(".wav") ? "audio/wav" : "video/webm", size: 1_234_567, changed: data.NOW - 60 * 60_000 }; }
      case "POST /api/speak/words": return { lines: body.lang === "vi" ? ["Tôi đã sửa tổng tiền.", "Còn một bài kiểm thử thất bại."] : ["The total is right now.", "One test still fails."] };
      case "POST /api/speak/sound": return new Int16Array(44_100 * 30); // silence, longer than a test looks at it
      case "GET /api/trash": return { batches: this.batches };
      case "POST /api/trash/empty": this.batches = []; return { batches: [] };
      case "POST /api/trash/restore": { const b = this.batches.find((x) => x.id === body.batch); this.batches = this.batches.filter((x) => x !== b); for (const g of Object.values(this.galleries) as Gallery[]) for (const p of g.groups.flatMap((x) => x.pieces)) if (p.deleted?.batch === body.batch) Object.assign(p, p.deleted, { deleted: null, show: "file", file: { size: 184_000, changed: data.NOW } }); return { done: b.files.map((f: any) => f.path), kept: [] }; }
      case "GET /api/allmedia": { if (q.has("fresh")) this.#reads = 0; const looks = this.#reads++ < 2 ? { done: this.#reads * 60, of: 189 } : null; return looks ? { ...data.allMedia, looks, ...(this.media ?? { at: 0, talks: [] }) } : (this.media ??= structuredClone(data.allMedia)); }
      case "POST /api/allmedia/clean": { const gone = this.media.talks.filter((t: any) => body.talks.some((x: any) => x.id === t.id)); this.media = { ...this.media, talks: this.media.talks.filter((t: any) => !gone.includes(t)) }; this.batches = [...this.batches, { id: "b9", at: data.NOW, title: gone[0].title, files: Array.from({ length: 214 }, (_, i) => ({ path: `/x/${i}.png`, size: 700_000, changed: 1 })) }]; return { batches: ["b9"], files: 214, bytes: 149_800_000, kept: [{ name: "logo.png", why: "It is in Git." }] }; }
      case "GET /api/image": return data.pictureOf(q.get("path")!);
      case "GET /api/image/info": return { path: "/home/me/dev/shop/shots/new-page.png", size: 1_234_567, changed: data.NOW - 60 * 60_000, names: ["a.png", "new-page.png", "z.png"] };
      case "GET /api/diff": return { text: data.diff, cut: q.get("path") === "src/total.ts" };
      case "GET /api/pr/files": return { files: data.prFiles };
      case "GET /api/search": return { sessions: data.found, more: false };
      case "GET /api/push": return { key: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" };
    }
    const m = what.match(/^(GET|POST) \/api\/sessions\/[^/]+\/(\w+)$/);
    if (m?.[1] === "GET" && (m[2] === "shot" || m[2] === "photo")) return m[2] === "shot" ? data.pictureOf(`${q.get("key")}-${({ "77-0": "800x600", "9006-0": "390x844" } as Record<string, string>)[q.get("key")!] ?? "1280x800"}.png`) : data.PNG;
    if (m?.[1] === "GET" && m[2] === "files") return this.#filesOf(what.split("/")[3]);
    if (m?.[1] === "GET" && m[2] === "download") return new Sent(this.#fileOf(what.split("/")[3], q.get("file")).path, q.has("v"));
    if (m?.[1] === "GET" && m[2] === "file") { const { path, size, changed } = this.#fileOf(what.split("/")[3], q.get("file")); return { path, size, changed, text: BYTES.toString(), first: 1, end: null, before: 0, left: 0, line: 0 } satisfies FileText; }
    if (m?.[1] === "GET" && m[2] === "output") { const out = data.outputs[q.get("work")!]; if (!out) throw Object.assign(new Error("The output is no longer there. The computer deletes temporary files after some time."), { status: 404 }); return out; }
    if (m?.[1] === "POST" && m[2] === "clean") {
      const all = (this.galleries[what.split("/")[3]] as Gallery).groups.flatMap((g) => g.pieces), go = body.pieces.flatMap((w: any) => all.filter((p) => p.id === w.id && !this.locks[p.id])), files = go.map((p: Piece) => ({ path: p.path, ...p.file! }));
      for (const p of go) Object.assign(p, { file: null, show: p.copy ? "copy" : "none", deleted: { batch: "b1", until: data.NOW + 7 * 86_400_000 } });
      if (files.length) this.batches = [{ id: "b1", at: data.NOW, title: "Two pull requests", files }, ...this.batches];
      return { batch: files.length ? "b1" : null, files: files.length, bytes: files.length * 184_000, kept: body.pieces.filter((w: any) => this.locks[w.id]).map((w: any) => ({ name: all.find((p) => p.id === w.id)!.name, why: this.locks[w.id] })) };
    }
    if (m?.[1] === "GET") return { recall: { first: "The total at the checkout is one cent too low for some baskets. Find out why, and fix it.", last: "Now the same for the invoice, please.", branch: "fix-rounding", ticket: "SHOP-41" }, locks: { locks: this.locks }, ticket: this.#ticket(what.split("/")[3], q.has("peek")), tickets: this.named, gallery: this.galleries[what.split("/")[3]] ?? { groups: [], named: {} }, results: this.results[what.split("/")[3]] ?? { done: [], shots: [], links: [], files: [], media: [] }, pending: { pending: [data.bash] }, context: data.context, mcp: { servers: data.mcp }, changes: { folders: data.folders() }, prs: this.#pulls(what.split("/")[3]), search: { matches: data.matches }, prompts: { prompts: ["Make the total right.", "Look at these files", "A long prompt ".repeat(12)] } }[m[2]];
    if (m && (m[2] === "ticketstatus" || m[2] === "ticketcomment")) {
      const look = this.tickets[what.split("/")[3]], t = look.ticket!, to = t.statuses.find((s) => s.id === body.status);
      return (this.tickets[what.split("/")[3]] = { ...look, at: data.NOW, ticket: to ? { ...t, statusId: to.id, status: { name: to.name, group: to.group } } : { ...t, talk: [...t.talk, { id: `c${t.talk.length + 1}`, who: "dev-one", at: data.NOW, text: body.text }] } });
    }
    if (m?.[2] === "label") { const id = what.split("/")[3]; if (body.text) this.labels[id] = body; else delete this.labels[id]; return { label: body.text ? body : null }; }
    if (m?.[2] === "stop" || m?.[2] === "end") { const id = what.split("/")[3]; this.users.users = this.users.users.filter((u: any) => u.session?.id !== id); return {}; }
    if (m?.[2] === "closeidle" || m?.[2] === "close") {
      const id = what.split("/")[3], s = this.get(id), stops = m[2] === "closeidle" ? this.stops[id] ?? null : null;
      if (!stops) { if (s) { s.control = "resume"; s.status = "stopped"; } this.users.users = this.users.users.filter((u: any) => u.session?.id !== id); }
      return m[2] === "close" ? {} : { closed: !stops, stops };
    }
    if (m?.[2] === "move") return this.others[0];
    if (m) return m[2] === "copy" ? this.get(data.ID.idle) : {};
    return what.startsWith("POST ") ? {} : undefined;
  }
}
