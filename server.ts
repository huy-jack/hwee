import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "./src/path.ts";
import { findMedia, sendMedia } from "./src/media.ts";
import { KEYS_SAY } from "./src/secrets.ts";
import { showScreen, touchScreen, withBrowsers } from "./src/browser.ts";
import { askChrome, beginDoor, isDoor, joinDoor, joinLine, LINE, stopChrome } from "./src/my-chrome.ts";
import { clearLogins, closeBrowser, closeQuiet, sweepUnused } from "./src/tidy.ts";
import { CHROME_PATH, endLine, isExtension, joinChrome, newLine, removeChrome, shownChromes } from "./src/chromes.ts";
import { endHelpers } from "./src/connect.ts";
import { earlier, promptAt } from "./src/earlier.ts";
import { earlierPrompts, findDocs, findFiles, findImage, imagesBeside, MAX_DOC, MAX_IMAGE, MAX_UPLOAD, readDoc, saveFile, searchAll, searchConversation, sweepFiles } from "./src/extras.ts";
import { allMedia, cleanAll, othersThan } from "./src/allmedia.ts";
import { clean, locksIn } from "./src/clean.ts";
import { filesOf, openFileOf, sendDownload, type Opened } from "./src/files.ts";
import { textOf } from "./src/filetext.ts";
import { galleryOf } from "./src/gallery.ts";
import { emptyTrash, restore, sweepTrash, trashed } from "./src/trash.ts";
import { lookFolder } from "./src/folders.ts";
import { isHttps, isPublic, sourceOf } from "./src/gate.ts";
import { isKnown, ownNames, refusal } from "./src/hosts.ts";
import { HttpError, json, parseFolder, parseProfile, parseText, readBody } from "./src/http.ts";
import { withWaits, admission, can, cleanPlace, diskUse, endLeftovers, health, history, startHealth } from "./src/health.ts";
import { closeTerminal, closeUnused, forward, joinTerminal, leaves, newTerminal, openSessions, openTerminals, refuseLine, relay, renewTerminals, wholeBody } from "./src/link.ts";
import { askInvite, cancelInvite, newInvite, shownInvite, useInvite } from "./src/invites.ts";
import { isKey, once } from "./src/once.ts";
import { addOwn, agendaOf, attach, forgetAgenda, isKey as isRowKey, isLevel, isOwner, isSessionId, linkRow, lookAgenda, pickOwner, removeOwn, setFirst, setLevel, showAgenda, undoOwn } from "./src/agenda.ts";
import { withAsking } from "./src/asking.ts";
import { listAll, transcripts } from "./src/list.ts";
import { hashPassword, isPassword, TryLimit, writeSecret } from "./src/login.ts";
import { cookieOf, deviceName, endLogins, isApp, logins, noCookie, startLogin, whoIs, type Login } from "./src/logins.ts";
import { clearedIn, labelsIn, pins, setLabel, setPin, setTell, setViewed, setWarned, tells } from "./src/marks.ts";
import { askLink, closeLink, endLink, lastCame, newLink, shownLink, useLink } from "./src/phone-link.ts";
import { addPasskey, askLogin, askNew, hasPasskey, passkeys, removePasskey, siteOf, usePasskey } from "./src/passkeys.ts";
import { findProfile, gitTop, HOME, isCodex, profileIds, profiles, wrongFolder, type Profile } from "./src/profile.ts";
import { checkProfile, details, removeProfile, saveProfile, shown } from "./src/profiles.ts";
import { isLabelColour, labelText } from "./src/label.ts";
import { prLink } from "./src/prlinks.ts";
import { addPrompt, removePrompt, savedPrompts } from "./src/prompts.ts";
import { readPullFiles, readPulls, withPulls } from "./src/pulls.ts";
import { briefOf } from "./src/brief.ts";
import { recall } from "./src/recall.ts";
import { allMoves, moveOf, type Moves } from "./src/moved.ts";
import { rooms } from "./src/room.ts";
import { separate } from "./src/separate.ts";
import { severalOf, startSeveral, stopSeveral } from "./src/several.ts";
import { onceFor, targetsOf } from "./src/targets.ts";
import { addDevice, deviceOf, ENDS_SOON, findDevice, hearing, keepDevicesOf, parseDevice, publicKey, removeDevice, removeDevicesOf, send, tellAdded, tellEnds, tellInvited, waitingNow, watch } from "./src/push.ts";
import { describe } from "./src/sessions.ts";
import { awakeNow, beginAwake, keepAwake, stopAwake } from "./src/awake.ts";
import { change, settings } from "./src/settings.ts";
import { BUILD, terminalPart } from "./src/part.ts";
import { readOutput, readResults, readShot } from "./src/results.ts";
import { DIR } from "./src/state.ts";
import { readPage, rulesOf, sendFile } from "./src/static.ts";
import { shellName, whenTold } from "./src/windows.ts";
import { addComment, chooseTicket, connectTickets, forgetTickets, linksOf, listTickets, lookAgain, lookTicket, setStatus } from "./src/tickets.ts";
import { findTranscript } from "./src/transcript.ts";
import { tokenUse } from "./src/tokens.ts";
import { newsNow, sawNews } from "./src/news.ts";
import { look, newerVersion, shownUpdate, skip, startUpdate, updateNow, watchUpdates } from "./src/update.ts";
import { whoUses } from "./src/usage.ts";
import { isSpeakerAwake, speak, wakeSpeaker } from "./src/speak.ts";
import { LANGS, MAX_SENTENCE, type Lang } from "./src/speaker.ts";
import { summarize } from "./src/summary.ts";
import { hear, isAwake, NO_MODEL, readSound, wake } from "./src/voice.ts";
import { askTailscale, funnelNow, opens } from "./src/tailscale.ts";
import { VOICE_KEYS, voiceFiles, type Voice } from "./src/voices.ts";
import { readChanges, readDiff, readPrFile, trace } from "./src/work.ts";

const HOST = process.env.DASHBOARD_HOST ?? "127.0.0.1";
const PORT = Number(process.env.DASHBOARD_PORT ?? 5197);
const TOKEN_FILE = process.env.DASHBOARD_TOKEN_FILE ?? join(DIR, "token");
if (HOST === "0.0.0.0" || HOST === "::") throw new Error("Refusing to listen on every network: this server can run commands. Use 127.0.0.1, or the address of a private network such as Tailscale.");

if (!existsSync(TOKEN_FILE)) {
  mkdirSync(dirname(TOKEN_FILE), { recursive: true, mode: 0o700 });
  writeFileSync(TOKEN_FILE, `${randomBytes(24).toString("base64url")}\n`, { mode: 0o600 });
}
/** Only for a computer without a password yet: then this is the password. */
const TOKEN = readFileSync(TOKEN_FILE, "utf8").trim();
if (TOKEN.length < 24) throw new Error(`The token in ${TOKEN_FILE} is too short.`);
const sha = (s: string) => createHash("sha256").update(s).digest();
const isToken = (s: string) => timingSafeEqual(sha(s), sha(TOKEN));
const PASSWORD_FILE = process.env.DASHBOARD_PASSWORD_FILE ?? join(DIR, "password");
const passwordTime = () => (existsSync(PASSWORD_FILE) ? statSync(PASSWORD_FILE).mtimeMs : 0);
let tries = new TryLimit(), triesFor = passwordTime();
const canLogIn = (s: string) => (existsSync(PASSWORD_FILE) ? isPassword(s, readFileSync(PASSWORD_FILE, "utf8")) : isToken(s.trim()));

/** Every request that is not answered yet, and its login: they end together. One that holds back its body would else still be done after you logged that device out. */
type Line = { destroy(): unknown };
const asked = new Map<Line, string>();
const endAsked = (gone: string[]) => { for (const [res, id] of asked) if (gone.includes(id)) res.destroy(); };
/** Those that stay open: a restart does not wait for them. */
const pages = new Set<Line>();
const keepPage = (res: ServerResponse) => { pages.add(res); res.on("close", () => pages.delete(res)); };
/** You end these, so they also get no more notifications. After 90 days a login ends by itself, and then those go on: silence would look like "nothing needs you". */
function logOut(which: (l: Login) => boolean): void {
  const gone = endLogins(which);
  removeDevicesOf(gone); endAsked(gone);
}
function logIn(req: IncomingMessage, res: ServerResponse, key?: string): void {
  const https = isHttps(req.headers), old = whoIs(req.headers), { secret } = startLogin({ name: deviceName(req.headers["user-agent"]), https, key }, undefined, old?.id);
  if (old) endAsked([old.id]);
  res.setHeader("set-cookie", cookieOf(secret, https));
}
/** The password works only here and through Tailscale. On the open internet everybody could try it. */
const NOT_PUBLIC: Record<string, string> = { "/api/login": "log in with the password", "/api/password": "change the password", "/api/passkeys/new": "add a passkey", "/api/passkeys/add": "add a passkey", "/api/invite/new": "invite a person", "/api/phone/new": "add a device", "/api/chromes/new": "connect a Chrome" };
/** The address that a passkey is for. */
function siteFor(req: IncomingMessage) {
  const site = siteOf(req.headers);
  if (!site) throw new HttpError(409, "A passkey needs the https:// address of this computer.");
  return site;
}
/** If this computer can open its own address. Looked at beside the answers, so nothing waits for it. `at` is when. */
let tried: { address: string; at: number; ok: boolean | null; busy: boolean } = { address: "", at: 0, ok: null, busy: false };
function tryAddress(address: string): { ok: boolean | null; at: number } {
  if (tried.address !== address) tried = { address, at: 0, ok: null, busy: false };
  const one = tried;
  if (address && !one.busy && Date.now() - one.at > (one.ok ? 60_000 : 4_000)) { one.busy = true; void opens(address).then((ok) => { one.ok = ok; one.at = Date.now(); one.busy = false; }); }
  return { ok: one.ok, at: one.at };
}
/** Everything for Settings, Phone and devices, and for the steps to add one. */
async function phoneState(me: Login, open: boolean) {
  const now = await askTailscale(PORT), { command: _, config: __, sure: ___, ...tailscale } = now, hears = hearing(), all = logins(), keys = passkeys(), link = shownLink("page"), came = lastCame(), its = came ? all.filter((l) => l.key === came.key) : [];
  return {
    // The app of Windows has names that a Linux in WSL does not know, so a try from here says nothing.
    tailscale: { ...tailscale, soon: now.ends !== null && now.ends - Date.now() < ENDS_SOON }, tried: now.app === "windows" || now.state !== "on" ? { ok: null, at: 0 } : tryAddress(now.address), open, now: Date.now(), keys: keys.length, newer: newerVersion(),
    link: link && { made: link.made, left: link.left },
    came: came && { name: came.name, at: came.at, app: its.some((l) => isApp(l.name)), hears: its.find((l) => hears.has(l.id))?.id ?? "" },
    devices: all.map((l) => ({ id: l.id, name: l.name, here: l.id === me.id, passkey: keys.some((k) => k.id === l.key), hears: hears.has(l.id), seen: l.seen })),
  };
}
/** The wrong tries of the login screen and of "Change password" count together, for each device. */
function checkPassword(req: IncomingMessage, value: unknown): void {
  // Who can write that file already controls this computer, so a new password also ends the wait.
  if (triesFor !== passwordTime()) { tries = new TryLimit(); triesFor = passwordTime(); }
  const from = sourceOf(req.socket.remoteAddress, req.socket.localAddress, req.headers), wait = tries.wait(from);
  if (wait) throw new HttpError(429, `Too many wrong passwords. Try again in ${wait} min.`);
  if (typeof value !== "string" || !canLogIn(value)) { tries.fail(from); throw new HttpError(401, "That password is not correct."); }
}
/**
 * A Funnel that sends plain TCP on hides who comes: a stranger looks like you at home. Until it is off, nothing works
 * that the internet must not do. Asked only for those few requests, because Tailscale needs a moment to answer.
 * One that does not answer closes nothing. The result says if it really answered: only then may somebody remember it.
 */
async function refuseHidden(what: string): Promise<boolean> {
  const t = await askTailscale(PORT, { wait: 3_000 });
  if (t.way === "raw") throw new HttpError(403, `Tailscale Funnel sends this port on as plain TCP, so Hwee cannot see who comes from the internet. Until that Funnel is off, nobody can ${what}. On the computer, run: ${t.app === "linux" ? "sudo " : ""}tailscale funnel reset`);
  return t.sure;
}
/** Before a login, a request has this long to arrive as a whole. A sender who holds a line open and sends nothing must not keep it. */
const SOON = 10_000;

const ROOT = import.meta.dirname;
const VERSION = BUILD ? { id: BUILD.version, date: BUILD.date } : (() => { try { const [id, date] = execFileSync("git", ["log", "-1", "--format=%h %cs"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split(" "); return { id, date }; } catch { return { id: "", date: "" }; } })(), STARTED = Date.now();
const PAGE = readPage(ROOT);

/** The folder of a session that is open here. */
const openFolder = (id: string) => openSessions().then((open) => open.sessions.find((s) => s.id === id)?.cwd, () => undefined);
/** The name under which the browsers of a session are shared. */
const browserOf = async (id: string) => (await openSessions()).sessions.find((s) => s.id === id)?.browser;

/** What the session service answers. The rest is answered here, so it also works while that service restarts. */
const THERE = new Set("stream pending context mcp message takeback run stopshell stopwork takeover stop end continue leave copy edit interrupt close closeidle move cancelmove dropmove mode model effort rename answer".split(" "));

/** The ones in the list that go to another profile, or came from one. A new one is not there before its account has answered, except when it is open. */
function withMoves<T extends { id: string; control: string }>(sessions: T[]): { sessions: T[]; moves: Record<string, Moves> } {
  const starting = allMoves().filter((m) => m.state === "starting"), hidden = new Set(starting.map((m) => m.temp)), early = new Set(starting.map((m) => m.to.id)), here = sessions.filter((s) => !hidden.has(s.id) && (s.control === "full" || !early.has(s.id)));
  return { sessions: here, moves: Object.fromEntries(here.map((s) => [s.id, moveOf(s.id)] as const).filter(([, m]) => m.went || m.came)) };
}

const MANY = 20;
function parseIds(value: unknown): string[] {
  const ids = Array.isArray(value) ? [...new Set(value)] : [];
  if (!ids.length || ids.length > MANY || !ids.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id))) throw new HttpError(400, `Choose 1 to ${MANY} sessions.`);
  return ids as string[];
}
/** One of several. What the window showed can be old by the time it is its turn, so this looks again. */
async function moveOne({ profile, to, kind, text, mode }: { profile: Profile; to: Profile; kind: "whole" | "brief"; text: string; mode: unknown }, id: string): Promise<string> {
  const target = (await targetsOf(profile, id, {})).targets.find((t) => t.profile === to);
  if (!target || target.block) throw new HttpError(409, target?.why ?? "This session is in that profile already.");
  if (!target.model && target.models.length) throw new HttpError(409, `${target.name} cannot use the model of this session now. Continue it alone, then you can choose another one.`);
  await admit(new URL("http://x/"));
  const { status, body } = await relay(`/api/sessions/${id}/move`, Buffer.from(JSON.stringify({ profile, to, kind, text, mode, ...(kind === "brief" && { brief: await briefOf(profile, id) }) }))), answer = JSON.parse(String(body));
  if (status !== 201) throw new HttpError(status, answer.error);
  return answer.id;
}

/** These can start a new Claude Code process. */
const STARTS = new Set(["message", "run", "copy", "edit", "move"]);
/** 428 asks you first, and "anyway" is your yes. 503 is a no: with almost no memory left, one more process can end the others. */
async function admit(url: URL, id?: string): Promise<void> {
  const { answer, text } = admission(health(), settings().guard, url.searchParams.has("anyway"));
  if (answer === "yes" || (id && (await openFolder(id)) !== undefined)) return;
  throw Object.assign(new HttpError(answer === "ask" ? 428 : 503, text), { full: true });
}

/** A speech model takes up to 1.8 GB, so it does not start while the server has almost no memory left. */
function admitModel(awake: boolean): void {
  const { answer, text } = awake ? { answer: "yes", text: "" } : admission(health(), settings().guard, true);
  if (answer === "no") throw new HttpError(503, text);
}
function admitVoice(): Voice { const { voice } = settings(); admitModel(isAwake(voice)); return voice; }
function admitSpeaker(): void { admitModel(isSpeakerAwake()); wakeSpeaker(); }
function parseLang(value: unknown): Lang {
  if (!LANGS.includes(value as Lang)) throw new HttpError(400, "Choose English or Vietnamese.");
  return value as Lang;
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL, me: Login): Promise<void> {
  const match = url.pathname.match(/^\/api\/sessions\/([0-9a-f-]{36})\/(\w+)$/);
  if (match ? THERE.has(match[2]) : url.pathname === "/api/catalog" || (url.pathname === "/api/sessions" && req.method === "POST")) {
    const start = async () => { if (req.method === "POST" && (!match || STARTS.has(match[2]))) await admit(url, ["copy", "edit", "move"].includes(match?.[2] ?? "") ? undefined : match?.[1]); };
    const key = req.headers["idempotency-key"];
    if (req.method === "POST" && isKey(key)) { // a message: the same one again gets the first answer
      const body = await wholeBody(req), { status, headers, body: answer } = await once(key, async () => { await start(); return relay(req.url!, body); });
      return void res.writeHead(status, headers).end(answer);
    }
    await start();
    if (match?.[2] === "stream") keepPage(res);
    return forward(req, res);
  }
  if (req.method === "GET" && url.pathname === "/api/sessions") {
    // A new device, or one that looked at a profile that is gone, gets the first one.
    const profile = (findProfile(url.searchParams.get("profile")) ?? profiles()[0]).id;
    const open = await openSessions().then((o) => ({ sessions: o.sessions, waits: o.waits, carries: o.carries === true, problem: undefined }), (e: Error) => ({ sessions: [], waits: 0, carries: false, problem: e.message }));
    const all = await listAll(profile, open.sessions, pins(profile), settings().days, open.problem), { errors } = all, { sessions, moves } = withMoves(all.sessions);
    const listed = await withPulls(await withAsking(await withBrowsers(sessions)));
    return json(res, 200, { profile, profiles: shown(), sessions: listed, errors, pins: pins(profile), done: [] /* a page from before 1.27 that is still open reads it */, cleared: clearedIn(sessions), labels: labelsIn(sessions), moves, carries: open.carries, tells: tells(), settings: settings(), awake: awakeNow(), health: withWaits(health(), open.waits), update: updateNow(), agenda: agendaOf(profile, listed), news: newsNow(), waiting: waitingNow(), ...can, windows: shellName() });
  }
  if (url.pathname.startsWith("/api/terminals")) await admitTerminal(req);
  if (req.method === "GET" && url.pathname === "/api/terminals") return json(res, 200, { terminals: (await openTerminals()).terminals });
  if (req.method === "GET" && url.pathname === "/api/folder") { const cwd = parseFolder(url.searchParams.get("cwd")); return json(res, 200, { git: gitTop(cwd) === cwd }); }
  if (req.method === "GET" && url.pathname === "/api/folders") return json(res, 200, await lookFolder(parseProfile(url.searchParams.get("profile")), (url.searchParams.get("path") ?? "").slice(0, 1_000)));
  if (req.method === "GET" && url.pathname === "/api/profiles") return json(res, 200, details());
  if (req.method === "GET" && url.pathname === "/api/profiles/room") return json(res, 200, { rooms: await rooms(url.searchParams.has("fresh")) });
  if (req.method === "GET" && url.pathname === "/api/moves") return json(res, 200, { group: severalOf(parseProfile(url.searchParams.get("profile"))) });
  if (req.method === "GET" && url.pathname === "/api/moves/look") {
    const profile = parseProfile(url.searchParams.get("profile")), ask = onceFor();
    return json(res, 200, { sessions: await Promise.all(parseIds(url.searchParams.get("ids")?.split(",")).map((id) => targetsOf(profile, id, {}, ask).then((t) => ({ id, ...t }), (e: Error) => ({ id, error: e.message })))) });
  }
  if (req.method === "GET" && url.pathname === "/api/profiles/check") return json(res, 200, await checkProfile(parseProfile(url.searchParams.get("profile"))));
  if (req.method === "GET" && url.pathname === "/api/tickets/links") { const p = parseProfile(url.searchParams.get("profile")); return json(res, 200, { links: url.searchParams.has("fresh") ? await lookAgain(p) : linksOf(p) }); }
  if (req.method === "GET" && url.pathname === "/api/version") return json(res, 200, { ...VERSION, started: STARTED });
  if (req.method === "GET" && url.pathname === "/api/update") return json(res, 200, await shownUpdate());
  if (req.method === "GET" && url.pathname === "/api/usage") return json(res, 200, await tokenUse(parseProfile(url.searchParams.get("profile")), Number(url.searchParams.get("from")) || 0));
  if (url.pathname.startsWith("/api/server") && !can.measures) throw new HttpError(409, "Memory and disk are not measured, because python3 is missing on this computer.");
  if (req.method === "GET" && url.pathname === "/api/server") return json(res, 200, { health: health(), ...(await whoUses()) });
  if (req.method === "GET" && url.pathname === "/api/server/history") return json(res, 200, { points: await history(url.searchParams.get("range") === "weeks" ? "weeks" : "day") });
  if (req.method === "GET" && url.pathname === "/api/server/disk") return json(res, 200, { places: await diskUse(url.searchParams.has("fresh")) });
  if (req.method === "GET" && url.pathname === "/api/allmedia") return json(res, 200, allMedia(url.searchParams.has("fresh")));
  if (req.method === "GET" && url.pathname === "/api/trash") return json(res, 200, { batches: await trashed() });
  if (req.method === "GET" && url.pathname === "/api/push") return json(res, 200, { key: publicKey() });
  if (req.method === "GET" && url.pathname === "/api/exists") { // for the name after an "@"; outside your home folder it says nothing
    const path = resolve(parseFolder(url.searchParams.get("cwd")), String(url.searchParams.get("name") ?? "").replace(/^~(?=\/|$)/, HOME));
    return json(res, 200, { found: path === HOME || path.startsWith(`${HOME}/`) ? existsSync(path) : null });
  }
  if (req.method === "GET" && url.pathname === "/api/files") {
    const find = url.searchParams.get("docs") ? findDocs : findFiles;
    return json(res, 200, { files: await find(parseFolder(url.searchParams.get("cwd")), (url.searchParams.get("q") ?? "").slice(0, 200)) });
  }
  if (req.method === "GET" && url.pathname === "/api/doc") {
    const doc = await readDoc(url.searchParams.get("cwd") ?? "", url.searchParams.get("path") ?? "");
    if (doc === "keys") throw new HttpError(403, KEYS_SAY);
    if (doc === "missing") throw new HttpError(404, "This file does not exist, or it was moved.");
    if (doc === "not-markdown") throw new HttpError(400, "Only Markdown files can be shown here.");
    if (doc === "too-large") throw new HttpError(413, `The file is larger than ${MAX_DOC / 1_000_000} MB.`);
    return json(res, 200, doc);
  }
  if (req.method === "GET" && (url.pathname === "/api/image" || url.pathname === "/api/image/info")) {
    const image = await findImage(url.searchParams.get("cwd") ?? "", url.searchParams.get("path") ?? "");
    if (image === "keys") throw new HttpError(403, KEYS_SAY);
    if (image === "missing") throw new HttpError(404, "This file does not exist, or it was moved.");
    if (image === "not-image") throw new HttpError(400, "Only PNG, JPEG, GIF and WebP images can be shown here.");
    if (image === "too-large") throw new HttpError(413, `The image is larger than ${MAX_IMAGE / 1_000_000} MB.`);
    if (url.pathname === "/api/image/info") return json(res, 200, { path: image.path, size: image.size, changed: image.changed, names: await imagesBeside(image.path) });
    res.writeHead(200, { "content-type": image.type, "cache-control": "private, max-age=600" }); // the page adds the time of the last change to the address
    createReadStream(image.real).on("error", () => res.destroy()).pipe(res);
    return;
  }
  if (req.method === "GET" && (url.pathname === "/api/media" || url.pathname === "/api/media/info")) {
    const media = await findMedia(url.searchParams.get("cwd") ?? "", url.searchParams.get("path") ?? "");
    if (media === "keys") throw new HttpError(403, KEYS_SAY);
    if (media === "missing") throw new HttpError(404, "This file does not exist, or it was moved.");
    if (media === "not-media") throw new HttpError(400, "Only sound and video files can be played here.");
    if (url.pathname === "/api/media") return sendMedia(req, res, media, url.searchParams.has("save"));
    return json(res, 200, { path: media.path, type: media.type, size: media.size, changed: media.changed });
  }
  if (req.method === "GET" && url.pathname === "/api/prompts") return json(res, 200, { prompts: savedPrompts(parseProfile(url.searchParams.get("profile"))) });
  if (req.method === "GET" && url.pathname === "/api/search") {
    const profile = parseProfile(url.searchParams.get("profile")), q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
    if (q.length < 3) throw new HttpError(400, "Write at least 3 letters.");
    const gone = new AbortController();
    res.on("close", () => gone.abort()); // you typed on, or left
    const { hits, more } = await searchAll(await transcripts(profile), q, gone.signal);
    const sessions = await Promise.all(hits.map(async (h) => { const { title, cwd } = await describe(h.path), id = basename(h.path, ".jsonl").slice(-36); return { id, title: title || id.slice(0, 8), cwd, changed: h.changed, matches: h.matches }; }));
    return json(res, 200, { sessions, more });
  }
  if (req.method === "GET" && url.pathname === "/api/pr/files") {
    // The address is made here, so a request can never name another computer.
    const of = `${url.searchParams.get("repo")}`, n = url.searchParams.get("number"), link = prLink(url.searchParams.get("on") === "bitbucket" ? `https://bitbucket.org/${of}/pull-requests/${n}` : `https://github.com/${of}/pull/${n}`);
    if (!link) throw new HttpError(400, "This is not a pull request.");
    const files = await readPullFiles(parseProfile(url.searchParams.get("profile")), link);
    if ("error" in files) throw new HttpError(502, files.error);
    return json(res, 200, { files });
  }
  if (req.method === "GET" && url.pathname === "/api/pr/file") { // null: the page does without
    const link = prLink(`https://github.com/${url.searchParams.get("repo")}/pull/${url.searchParams.get("number")}`), blob = url.searchParams.get("blob") ?? "";
    if (!link || !/^[0-9a-f]{40,64}$/.test(blob)) throw new HttpError(400, "This is not a file of a pull request.");
    return json(res, 200, { file: await readPrFile(link, blob).catch(() => null) });
  }
  if (req.method === "GET" && url.pathname === "/api/diff") {
    const scope = url.searchParams.get("scope"), cwd = parseFolder(url.searchParams.get("cwd"));
    if ((scope !== "branch" && scope !== "open" && scope !== "session") || gitTop(cwd) !== cwd) throw new HttpError(400, "This is not a Git folder.");
    const id = url.searchParams.get("session") ?? "", path = scope === "session" && /^[0-9a-f-]{36}$/.test(id) ? await findTranscript(parseProfile(url.searchParams.get("profile")), id) : null;
    const diff = await readDiff(cwd, scope, url.searchParams.get("path") ?? "", url.searchParams.get("old") ?? undefined, path ? (await trace(path)).commits : []);
    if (diff === "hidden") throw new HttpError(400, "This file can hold keys, so its text is not shown.");
    if (diff === "missing") throw new HttpError(404, "No text changed in this file.");
    return json(res, 200, diff);
  }
  if (req.method === "GET" && match) {
    const [, id, what] = match;
    if (what === "screen") {
      const name = await browserOf(id);
      if (!name) throw new HttpError(409, "This session is not open in Hwee.");
      keepPage(res);
      return showScreen(res, id, name);
    }
    if (what === "download" || what === "file") await admitFile(req);
    const profile = parseProfile(url.searchParams.get("profile"));
    const path = await findTranscript(profile, id);
    if (what === "targets") {
      const open = await leaves(id), model = (url.searchParams.get("model") ?? "").slice(0, 80) || (open && open.model !== "default" ? open.model : "");
      return json(res, 200, { ...(await targetsOf(profile, id, { model })), ...(open && { open }) });
    }
    if (what === "brief") {
      const text = await briefOf(profile, id);
      if (!text) throw new HttpError(409, "This session has saved nothing yet. Try again in a few seconds.");
      return json(res, 200, { text });
    }
    if (what === "changes") {
      const seen = path ? await trace(path) : { edited: [], visited: [], commits: [] };
      return json(res, 200, { folders: await readChanges([...seen.edited, ...seen.visited, ...((cwd) => (cwd ? [cwd] : []))(await openFolder(id))], seen.commits) });
    }
    if (what === "prs") return json(res, 200, await readPulls(profile, id, path, url.searchParams.has("fresh")));
    if (what === "ticket") return json(res, 200, await lookTicket(profile, id, path, { fresh: url.searchParams.has("fresh"), peek: url.searchParams.has("peek") }));
    if (what === "recall") return json(res, 200, await recall(profile, id, path));
    if (what === "tickets") return json(res, 200, await listTickets(profile, path));
    if (what === "earlier") { // "peek" asks only if there is more than that many items
      const before = url.searchParams.get("before") ?? "", peek = Number(url.searchParams.get("peek") ?? NaN);
      if (!/^[\w:-]{1,200}$/.test(before)) throw new HttpError(400, "Say where the conversation on the page starts.");
      const found = path ? await earlier(path, before, peek >= 0 ? peek + 1 : undefined) : null;
      if (peek >= 0) return json(res, 200, { more: found !== null && (found.before !== null || found.items.length > peek) });
      if (!found) throw new HttpError(409, "The saved conversation changed. Open the session again.");
      return json(res, 200, found);
    }
    if (what === "search") {
      const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
      return json(res, 200, { matches: path && q ? await searchConversation(path, q) : [] });
    }
    if (what === "results") return json(res, 200, path ? await readResults(path) : { done: [], links: [], files: [], shots: [], media: [] });
    if (what === "locks") return json(res, 200, { locks: path ? await locksIn(path, await othersThan(id)) : {} });
    if (what === "gallery") return json(res, 200, path ? await galleryOf(path) : { groups: [], named: {} });
    if (what === "files") return json(res, 200, { ...(path ? await filesOf(path) : { files: [], named: {}, last: "", whole: true }), open: !isPublic(req.headers) });
    if (what === "download") {
      const file = await openAsked(path, url.searchParams.get("file"), res), version = url.searchParams.get("v");
      // Who reads it in parts says which version, and never gets parts of two.
      if (version !== null && Number(version) !== file.changed) { await file.handle.close(); throw new HttpError(409, "This file changed. Open it again."); }
      return sendDownload(req, res, file);
    }
    if (what === "file") {
      const file = await openAsked(path, url.searchParams.get("file"), res), line = url.searchParams.get("line") ?? "";
      try { return json(res, 200, await textOf(file, /^[1-9]\d{0,8}$/.test(line) ? Number(line) : 0)); }
      catch (e) { throw typeof (e as NodeJS.ErrnoException).errno === "number" ? new HttpError(503, DISK_SAYS_NOTHING) : e; } // only the system gives a number: a mistake here stays one
      finally { await file.handle.close().catch(() => {}); }
    }
    if (what === "shot") {
      const shot = path ? await readShot(path, url.searchParams.get("key") ?? "") : null;
      if (!shot) throw new HttpError(404, "This picture is not in the conversation any more.");
      res.writeHead(200, { "content-type": shot.type, "content-length": shot.data.length, "cache-control": "private, max-age=86400" }).end(shot.data); // a conversation only grows, so one place keeps its picture
      return;
    }
    if (what === "photo") { // of your own message. `of`: how many it had, because messages that Claude read together are saved as one
      const n = Number(url.searchParams.get("n")), photos = path ? (await promptAt(path, url.searchParams.get("uuid") || "-"))?.photos ?? [] : [], photo = photos.length === Number(url.searchParams.get("of")) ? photos[n] : undefined;
      if (!photo) throw new HttpError(404, "A photo of this message is not there any more.");
      const data = Buffer.from(photo.data, "base64");
      res.writeHead(200, { "content-type": photo.type, "content-length": data.length, "cache-control": "no-store" }).end(data);
      return;
    }
    if (what === "output") {
      const output = path ? await readOutput(path, url.searchParams.get("work") ?? "") : null;
      if (output === null) throw new HttpError(404, "This work is not in the conversation yet. Try again in a moment.");
      if (output === "gone") throw new HttpError(404, "The output is no longer there. The computer deletes temporary files after some time.");
      return json(res, 200, output);
    }
    if (what === "prompts") return json(res, 200, { prompts: await earlierPrompts(profile, (await openFolder(id)) ?? (path ? (await describe(path)).cwd : ""), path) });
  }
  if (req.method !== "POST") throw new HttpError(404, "Not found.");
  if (url.pathname === "/api/files") {
    if (req.headers["content-type"] !== "application/octet-stream") throw new HttpError(415, "Send the file itself.");
    try { return json(res, 201, { path: await saveFile(url.searchParams.get("name") ?? "", req) }); }
    catch (e) { throw (e as Error).message === "TOO_LARGE" ? new HttpError(413, `A file can be at most ${MAX_UPLOAD / 1_000_000} MB.`) : e; }
  }
  if (url.pathname === "/api/voice") {
    if (req.headers["content-type"] !== "application/octet-stream") throw new HttpError(415, "Send the recording itself.");
    return json(res, 200, { text: await hear(admitVoice(), await readSound(req)) });
  }
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  const body = await readBody(req);
  if (Object.hasOwn(NOT_PUBLIC, url.pathname)) await refuseHidden(NOT_PUBLIC[url.pathname]);

  switch (url.pathname) {
    case "/api/settings": {
      const profile = body.profile === undefined ? undefined : parseProfile(body.profile);
      if (profile && body.key === "folder" && body.value !== "") {
        const wrong = wrongFolder(profile, parseFolder(body.value));
        if (wrong) throw new HttpError(400, wrong);
      }
      if (body.key === "voice" && VOICE_KEYS.includes(body.value) && !voiceFiles(body.value)) throw new HttpError(409, NO_MODEL);
      const next = change(body.key, body.value, profile);
      if (!next) throw new HttpError(400, "This value is not allowed.");
      if (body.key === "warnAt") for (const p of profileIds()) setWarned(p, 0); // a new level gets its own warning
      if (body.key === "awake") await keepAwake(next.awake); // the page then shows at once if it works
      return json(res, 200, { settings: next });
    }
    case "/api/update/check": await look(); return json(res, 200, await shownUpdate());
    case "/api/update/start": await startUpdate(body.version, body.sessions === true); return json(res, 200, await shownUpdate());
    case "/api/update/skip": skip(body.version); return json(res, 200, await shownUpdate());
    case "/api/voice/wake": wake(admitVoice()); return json(res, 200, {});
    // Three steps for a spoken summary: is the voice there, what to say, and the sound of one sentence.
    case "/api/speak/wake": admitSpeaker(); return json(res, 200, {});
    case "/api/speak/words": {
      const profile = parseProfile(body.profile), lang = parseLang(body.lang), answer = parseText(body.text), gone = new AbortController();
      admitSpeaker(); // it loads while Claude writes, and without it nothing is written
      res.on("close", () => gone.abort()); // you pressed Stop, or left
      return json(res, 200, { lines: await summarize(profile, answer, lang, gone.signal) });
    }
    case "/api/speak/sound": {
      const lang = parseLang(body.lang), text = parseText(body.text);
      if (text.length > MAX_SENTENCE) throw new HttpError(413, "This sentence is too long to speak.");
      admitSpeaker();
      const sound = await speak({ text, lang });
      if (!sound) throw new HttpError(422, "There is nothing to speak in this sentence.");
      res.writeHead(200, { "content-type": "application/octet-stream", "x-sample-rate": sound.rate, "cache-control": "no-store" }).end(Buffer.from(sound.samples));
      return;
    }
    case "/api/profiles/save": { const id = saveProfile(body); return json(res, 200, { id, profile: id, profiles: shown() }); }
    case "/api/moves/stop": stopSeveral(parseProfile(body.profile)); return json(res, 200, {});
    case "/api/moves": {
      const profile = parseProfile(body.profile), to = parseProfile(body.to), text = parseText(body.text), kind = body.kind === "brief" ? "brief" : "whole", { mode } = body;
      const rows = await Promise.all(parseIds(body.ids).map(async (id) => { const path = await findTranscript(profile, id); return { id, title: (path && (await describe(path)).title) || id.slice(0, 8) }; }));
      return json(res, 200, { group: startSeveral({ profile, to, kind, rows }, { look: (id) => allMoves().find((m) => m.to.id === id), go: (id) => moveOne({ profile, to, kind, text, mode }, id) }) });
    }
    case "/api/profiles/separate": return json(res, 200, await separate(parseProfile(body.profile), parseFolder(body.cwd)));
    case "/api/profiles/remove": {
      // When the open sessions are not known, this fails: one of them could be in that profile.
      removeProfile(body.id, (await openSessions()).sessions.map((s) => s.profile));
      forgetTickets(body.id); forgetAgenda(body.id); // a new profile with this name must not get it
      return json(res, 200, { profiles: shown() });
    }
    case "/api/terminals/open": return json(res, 200, await newTerminal({ session: body.session, profile: body.profile, cwd: body.cwd, text: body.text, cols: body.cols, rows: body.rows }));
    case "/api/terminals/close": await closeTerminal(body.id); return json(res, 200, {});
    case "/api/tickets/connect": return json(res, 200, { links: await connectTickets(parseProfile(body.profile), body.service, body.on) });
    case "/api/server/end": {
      const pids: unknown[] = Array.isArray(body.pids) ? body.pids : [];
      if (!pids.length || pids.length > 200 || !pids.every((p): p is number => Number.isInteger(p) && (p as number) > 1)) throw new HttpError(400, "Choose what to end first.");
      await endLeftovers(pids);
      return json(res, 200, {});
    }
    case "/api/trash/restore": {
      const paths = body.paths === undefined ? undefined : Array.isArray(body.paths) ? body.paths.map(String) : [];
      return json(res, 200, await restore(String(body.batch), paths).catch((e: Error) => { throw new HttpError(409, e.message); }));
    }
    case "/api/trash/empty": await emptyTrash(); return json(res, 200, { batches: [] });
    case "/api/allmedia/clean": {
      const days = Number(body.days), talks: any[] = Array.isArray(body.talks) ? body.talks : [];
      if (![0, 7, 30].includes(days) || !talks.length || talks.length > 5_000) throw new HttpError(400, "Choose what to delete first.");
      return json(res, 200, await cleanAll(String(body.stamp), talks.map((t) => ({ profile: String(t?.profile), id: String(t?.id) })), days).catch((e: Error) => { throw new HttpError(409, e.message); }));
    }
    case "/api/server/clean": {
      if (!(await cleanPlace(String(body.id)))) throw new HttpError(400, "This cannot be emptied from here.");
      return json(res, 200, { places: await diskUse() });
    }
    case "/api/password": {
      checkPassword(req, body.now);
      if (typeof body.next !== "string" || body.next.length < 8 || body.next.length > 200) throw new HttpError(400, "The new password needs at least 8 characters.");
      writeSecret(PASSWORD_FILE, hashPassword(body.next));
      return json(res, 200, {});
    }
    case "/api/logout": {
      asked.delete(res); // this answer must still go out
      logOut((l) => l.id === me.id);
      res.setHeader("set-cookie", noCookie());
      return json(res, 200, {});
    }
    case "/api/logout-others": keepDevicesOf(me.id, body.endpoint); logOut((l) => l.id !== me.id); return json(res, 200, {});
    case "/api/logins/end": {
      if (body.id === me.id) throw new HttpError(400, "This is the device that you use now.");
      logOut((l) => l.id === body.id);
      return json(res, 200, {});
    }
    case "/api/passkeys/new": return json(res, 200, await askNew(siteFor(req)));
    case "/api/passkeys/add": await addPasskey(siteFor(req), body.answer, deviceName(req.headers["user-agent"])); return json(res, 200, {});
    // Who has the lost phone can be logged in with its passkey, so that ends too. Not on this device: you are the one who removes it.
    case "/api/passkeys/remove": removePasskey(body.id); logOut((l) => l.key === body.id && l.id !== me.id); return json(res, 200, {});
    case "/api/invite/new": {
      const site = siteFor(req), funnel = await funnelNow(PORT), { token, made } = newInvite(site, body.name, me.id);
      // After the #, so it is in no request and in no log. Null: Tailscale did not say if the open internet can come in.
      return json(res, 200, { link: `${site.origin}/#/invite/${token}`, made, open: funnel && funnel === "web" });
    }
    // Also at the public address: it only takes something away, and you can be out when you see that the link went to the wrong person.
    case "/api/invite/cancel": cancelInvite(); return json(res, 200, {});
    case "/api/phone/new": {
      // Not from the address of this page: you add a phone on the computer, and there that is http://127.0.0.1.
      const { address, state } = await askTailscale(PORT, { fresh: true });
      if (state !== "on") throw new HttpError(409, "Tailscale is off on this computer, so no phone can open Hwee. Run hwee phone here.");
      if (!address) throw new HttpError(409, "No https:// address leads to Hwee yet. Run hwee phone on this computer first.");
      return json(res, 200, newLink(address, me.id));
    }
    case "/api/phone/cancel": endLink(); return json(res, 200, {});
    // The page is open in the browser that you connect, so its own address is the right one.
    case "/api/chromes/new": return json(res, 200, newLine(`${isHttps(req.headers) ? "https" : "http"}://${req.headers.host}`, me.id));
    case "/api/chromes/cancel": endLine(); return json(res, 200, {});
    case "/api/chromes/remove": removeChrome(body.id); return json(res, 200, {});
    case "/api/push/on": {
      const device = parseDevice(body);
      if (!device) throw new HttpError(400, "This browser sent a bad subscription.");
      addDevice({ ...device, login: me.id });
      return json(res, 200, {});
    }
    // The to-do list. Each answer is empty, but Add names its row: the page shows the change at once, and the next list of sessions has the rows.
    case "/api/agenda/add": {
      // With a session: the new row is for it, and the session goes under it.
      if (body.session !== undefined && !isSessionId(body.session)) throw new HttpError(400, "This session is not known.");
      const key = addOwn(parseProfile(body.profile), parseText(body.text), body.session ?? "");
      if (key === "") throw new HttpError(409, "The list has 100 rows of your own. Remove one first.");
      return json(res, 200, key ? { key } : {});
    }
    case "/api/agenda/attach": {
      if (!isSessionId(body.session)) throw new HttpError(400, "This session is not known.");
      if (body.key !== "" && !isRowKey(body.key)) throw new HttpError(400, "This row is not known.");
      attach(parseProfile(body.profile), body.session, body.key);
      return json(res, 200, {});
    }
    case "/api/agenda/remove": removeOwn(parseProfile(body.profile), String(body.id)); return json(res, 200, {});
    case "/api/agenda/undo": undoOwn(parseProfile(body.profile)); return json(res, 200, {});
    case "/api/agenda/first": case "/api/agenda/link": {
      const p = parseProfile(body.profile);
      if (!isRowKey(body.key)) throw new HttpError(400, "This row is not known.");
      if (url.pathname.endsWith("/first")) setFirst(p, body.key, body.on === true);
      else if (isSessionId(body.session)) linkRow(p, body.key, body.session);
      else throw new HttpError(400, "This session is not known.");
      return json(res, 200, {});
    }
    // Your priority for a row. null: the one of Linear, Jira or a label again.
    case "/api/agenda/level": {
      if (!isRowKey(body.key)) throw new HttpError(400, "This row is not known.");
      if (!isLevel(body.level)) throw new HttpError(400, "A priority is a number from 0 to 4.");
      setLevel(parseProfile(body.profile), body.key, body.level);
      return json(res, 200, {});
    }
    // Where the pull requests and issues of one owner on GitHub show. null: in the profile that works most for it.
    case "/api/agenda/owner": {
      if (!isOwner(body.owner)) throw new HttpError(400, "This owner is not known.");
      if (body.here !== null && typeof body.here !== "boolean") throw new HttpError(400, "Say true, false or null.");
      pickOwner(parseProfile(body.profile), body.owner, body.here);
      return json(res, 200, {});
    }
    case "/api/agenda/show": showAgenda(parseProfile(body.profile), body.on === true); return json(res, 200, {});
    case "/api/agenda/look": await lookAgenda(parseProfile(body.profile)); return json(res, 200, {});
    case "/api/news/seen": sawNews(body.ids); return json(res, 200, {});
    case "/api/prompts/add": {
      const prompts = addPrompt(parseProfile(body.profile), parseText(body.text).slice(0, 2_000));
      if (!prompts) throw new HttpError(409, "You have 30 saved prompts. Remove one first.");
      return json(res, 200, { prompts });
    }
    case "/api/prompts/remove": return json(res, 200, { prompts: removePrompt(parseProfile(body.profile), parseText(body.text)) });
    case "/api/viewed": {
      const folder = parseFolder(body.folder), { path, stamp } = body;
      if (gitTop(folder) !== folder || typeof path !== "string" || !path || path.length > 1_000 || (stamp !== null && !/^[\w-]{1,60}$/.test(String(stamp)))) throw new HttpError(400, "This is not a changed file.");
      setViewed(folder, path, stamp);
      return json(res, 200, {});
    }
    case "/api/push/off": removeDevice(body.endpoint); return json(res, 200, {});
    case "/api/push/test": {
      const device = body.login === undefined ? findDevice(body.endpoint) : deviceOf(body.login);
      if (!device) throw new HttpError(409, "Notifications are off on this device.");
      const problem = await send(device, { title: "Test notification", body: "Notifications work on this device.", tag: "test", url: "/" });
      if (problem) throw new HttpError(502, problem);
      return json(res, 200, {});
    }
  }
  if (!match) throw new HttpError(404, "Not found.");
  const [, id, action] = match;
  switch (action) {
    case "pin": setPin(parseProfile(body.profile), id, body.on === true); return json(res, 200, {});
    case "browser": {
      const name = await browserOf(id);
      if (!name) throw new HttpError(409, "This session is not open in Hwee.");
      if (body.do !== "close" && body.do !== "clear") throw new HttpError(400, "Choose close or clear.");
      await (body.do === "close" ? closeBrowser(name) : clearLogins(name));
      return json(res, 200, {});
    }
    case "chrome": {
      const session = (await openSessions()).sessions.find((s) => s.id === id);
      if (!session?.browser) throw new HttpError(409, "This session is not open in Hwee.");
      if (isCodex(session.profile)) throw new HttpError(409, "The Hwee Chrome extension requires Claude Code.");
      if (body.do === "use") askChrome(session.browser, session.title, body.chrome); else if (body.do === "stop") await stopChrome(session.browser); else throw new HttpError(400, "Choose use or stop.");
      return json(res, 200, {});
    }
    case "clean": {
      const path = await findTranscript(parseProfile(body.profile), id), pieces: any[] = Array.isArray(body.pieces) ? body.pieces : [];
      if (!path || !pieces.length || pieces.length > 5_000) throw new HttpError(400, "Choose what to delete first.");
      return json(res, 200, await clean(path, pieces.map((p) => ({ id: String(p?.id), size: Number(p?.size), changed: Number(p?.changed) })), (await describe(path)).title || id.slice(0, 8), await othersThan(id)));
    }
    case "touch": return json(res, 200, await touchScreen(id, body));
    case "ticket": {
      const profile = parseProfile(body.profile), path = await findTranscript(profile, id);
      await chooseTicket(profile, id, path, body.ticket);
      return json(res, 200, await lookTicket(profile, id, path));
    }
    case "ticketstatus": { const profile = parseProfile(body.profile); return json(res, 200, await setStatus(profile, id, await findTranscript(profile, id), body.ticket, body.status)); }
    case "ticketcomment": { const profile = parseProfile(body.profile); return json(res, 200, await addComment(profile, id, await findTranscript(profile, id), body.ticket, body.text, body.tried)); }
    case "label": {
      if (body.text === "") { setLabel(id, null); return json(res, 200, { label: null }); }
      const text = labelText(body.text), { colour } = body;
      if (text === null || !isLabelColour(colour)) throw new HttpError(400, "A label is one emoji, or 1 to 3 letters or digits.");
      setLabel(id, { text, colour });
      return json(res, 200, { label: { text, colour } });
    }
    case "tell": setTell(id, body.on === true); return json(res, 200, {});
    default: throw new HttpError(404, "Not found.");
  }
}

/** The same for your own Chrome as for a terminal. */
async function admitChrome(req: IncomingMessage): Promise<void> {
  if (isPublic(req.headers)) throw new HttpError(403, "This is the public address. Turn on Tailscale on this device to use its Chrome.");
  await refuseHidden("connect a Chrome");
}
/** A terminal is only for you at home or through Tailscale, also to look at. */
async function admitTerminal(req: IncomingMessage): Promise<void> {
  if (isPublic(req.headers)) throw new HttpError(403, "This is the public address. Turn on Tailscale on this device to use a terminal.");
  await refuseHidden("use a terminal");
}
/** The same for a file of a session: the list of names that can hold keys is never complete. A good answer of Tailscale counts for 30 seconds, because a PDF is asked for in many parts. No answer counts only for the one request. */
let clear = -Infinity;
async function admitFile(req: IncomingMessage): Promise<void> {
  if (isPublic(req.headers)) throw new HttpError(403, "This is the public address. Turn on Tailscale on this device to open files.");
  const now = performance.now();
  if (now - clear < 30_000) return;
  if (await refuseHidden("open files")) clear = now;
}
const DISK_SAYS_NOTHING = "The disk does not answer. Try again.";
/** The content of a file of a session, or why not. Who gets it closes the handle. */
async function openAsked(transcript: string | null, id: string | null, res: ServerResponse): Promise<Opened> {
  const left = new AbortController(); if (res.destroyed) left.abort(); else res.once("close", () => left.abort()); // it can be gone already: to ask Tailscale takes a while, and "close" comes only once
  const file = transcript ? await openFileOf(transcript, id ?? "", left.signal) : "missing";
  if (file === "keys") throw new HttpError(403, KEYS_SAY);
  if (file === "type") throw new HttpError(403, "This name leads to a file of another type.");
  if (file === "busy") throw new HttpError(503, DISK_SAYS_NOTHING);
  if (file === "missing") throw new HttpError(404, "This file is not there any more, or Claude did not name it in this session.");
  return file;
}
const isOwn = (origin: string, host?: string) => URL.canParse(origin) && new URL(origin).host === host;
const server = createServer({ connectionsCheckingInterval: 5_000 }, async (req, res) => {
  res.setHeader("content-security-policy", rulesOf(req.url?.split("?")[0]));
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  // No strict-transport-security: a browser keeps it for the name on every port, and the same name has other programs on plain HTTP.
  if (!whoIs(req.headers)) {
    // The line itself is kept here: a request that ended early has none any more.
    const line = req.socket, late = setTimeout(() => { if (!req.complete && !line.destroyed) line.destroy(); }, SOON);
    res.on("close", () => { if (req.complete || line.destroyed) clearTimeout(late); });
  }
  try {
    if (!URL.canParse(req.url ?? "/", "http://dashboard")) throw new HttpError(400, "Bad address.");
    const url = new URL(req.url ?? "/", "http://dashboard");
    // Before everything else: a page of another site that took this address gets nothing, not even the login page.
    if (!isKnown(req.headers.host) && !isKnown(req.headers.host, ownNames(HOST))) {
      if (url.pathname.startsWith("/api/")) throw new HttpError(403, refusal(req.headers.host));
      return void res.writeHead(403, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(refusal(req.headers.host));
    }
    if (sendFile(PAGE, req, res, url.pathname)) return;
    // A page on another site must not be able to drive this server through your browser.
    if (req.method === "POST" && req.headers.origin && !isOwn(req.headers.origin, req.headers.host)) throw new HttpError(403, "Wrong origin.");
    const open = isPublic(req.headers), at = `${req.method} ${url.pathname}`;
    // Before the password is read and before a wrong try counts: a stranger must not be able to stop your own login.
    if (open && req.method === "POST" && Object.hasOwn(NOT_PUBLIC, url.pathname)) throw new HttpError(403, `This is the public address. Turn on Tailscale on this device to ${NOT_PUBLIC[url.pathname]}.`);
    if (at === "GET /api/login") return json(res, 200, { password: !open, passkey: hasPasskey(siteOf(req.headers)) });
    if (at === "POST /api/login") {
      const body = await readBody(req); // first, so the time limit above sees a whole request while Tailscale is asked
      await refuseHidden(NOT_PUBLIC[url.pathname]);
      checkPassword(req, body?.password);
      logIn(req, res);
      return json(res, 200, {});
    }
    if (at === "POST /api/passkey/ask") return json(res, 200, await askLogin(siteFor(req)));
    if (at === "POST /api/passkey/login") {
      const site = siteFor(req), body = await readBody(req, 20_000), key = await usePasskey(site, body?.answer);
      logIn(req, res, key);
      if (body.token !== undefined) closeLink(site, body.token, key, req.headers["user-agent"]);
      return json(res, 200, {});
    }
    // The two that a new device of yours can use, without a login.
    if (at === "POST /api/phone/ask") { const site = siteFor(req); return json(res, 200, await askLink(site, (await readBody(req, 20_000))?.token)); }
    if (at === "POST /api/phone/add") {
      const site = siteFor(req), body = await readBody(req, 20_000), { key, name } = await useLink(site, body?.token, body?.answer, req.headers["user-agent"]);
      logIn(req, res, key); void tellAdded(name);
      return json(res, 200, {});
    }
    // The two that a person with an invite link can use, without a login.
    if (at === "POST /api/invite/ask") { const site = siteFor(req); return json(res, 200, await askInvite(site, (await readBody(req, 20_000))?.token)); }
    if (at === "POST /api/invite/add") {
      const site = siteFor(req), body = await readBody(req, 20_000);
      void tellInvited(await useInvite(site, body?.token, body?.answer)); // the passkey is saved: a slow push service must not hold the answer
      return json(res, 200, {});
    }
    const me = whoIs(req.headers);
    if (!me) throw new HttpError(401, "Log in first.");
    asked.set(res, me.id); res.on("close", () => asked.delete(res));
    if (at === "GET /api/logins") {
      const site = siteOf(req.headers), keys = passkeys();
      return json(res, 200, {
        logins: logins().map(({ id, name, key, made, seen }) => ({ id, name, passkey: Boolean(key), key: keys.find((k) => k.id === key)?.name ?? "", made, seen, here: id === me.id })),
        passkeys: keys.map(({ id, name, invited = false, made, used, site: at }) => ({ id, name, invited, made, used, site: at === site?.name ? "" : at })), open, can: Boolean(site) && !open, invite: shownInvite(),
      });
    }
    if (at === "GET /api/chromes") return json(res, 200, { ...shownChromes(), open });
    if (at === "GET /api/phone") return json(res, 200, await phoneState(me, open));
    await api(req, res, url, me);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    // A sender who was cut off is no error of the server, and must not be able to fill the log.
    if (status === 500 && (e as { code?: string }).code !== "ECONNRESET") console.error(e);
    if (res.headersSent) res.end();
    else json(res, status, { error: (e as Error).message, full: (e as { full?: true }).full });
  }
});
// Node before 24.18.1 drops every header after the 1000th without a word. The mark of Funnel can be one of those, and then a stranger looks like you at home. The limit of 16 KB stays.
server.maxHeadersCount = 0;
// The headers of a request are short, so they come at once. Node waits a minute for them, which is long for a line that a stranger holds.
server.headersTimeout = SOON;
/** A WebSocket: of a terminal, or of the extension in your own Chrome. A browser lets every site open one to here and sends your login along, so for a terminal the origin must be this page. The extension has a secret of its own, and a login counts nothing there. */
server.on("upgrade", (req, socket, head) => void (async () => {
  socket.on("error", () => socket.destroy());
  try {
    const url = URL.canParse(req.url ?? "", "http://dashboard") ? new URL(req.url!, "http://dashboard") : null, id = url?.pathname.match(/^\/api\/terminals\/([0-9a-f-]{36})\/ws$/)?.[1];
    if (!isKnown(req.headers.host) && !isKnown(req.headers.host, ownNames(HOST))) throw new HttpError(403, refusal(req.headers.host));
    const path = url?.pathname ?? "", ticket = path.match(LINE)?.[1];
    if (!url || !(id || ticket || isDoor(path) || path === CHROME_PATH) || req.headers.upgrade?.toLowerCase() !== "websocket") throw new HttpError(404, "Not found.");
    if (isDoor(path)) { pages.add(socket); socket.on("close", () => pages.delete(socket)); return await joinDoor(req, socket, head, path); }
    if (!id) {
      if (!isExtension(req.headers.origin)) throw new HttpError(403, "Wrong origin.");
      pages.add(socket); socket.on("close", () => pages.delete(socket));
      await admitChrome(req);
      if (!socket.destroyed) ticket ? joinLine(req, socket, head, ticket) : joinChrome(req, socket, head);
      return;
    }
    if (!req.headers.origin || !isOwn(req.headers.origin, req.headers.host)) throw new HttpError(403, "Wrong origin.");
    const me = whoIs(req.headers);
    if (!me) throw new HttpError(401, "Log in first.");
    // It ends with its login, as every other request, and a restart of the page does not wait for it.
    asked.set(socket, me.id); pages.add(socket); socket.on("close", () => { asked.delete(socket); pages.delete(socket); });
    await admitTerminal(req);
    if (!socket.destroyed) joinTerminal(req, socket, head, `/ws/${id}${url.search}`);
  } catch (e) { refuseLine(socket, e instanceof HttpError ? e.status : 500, (e as Error).message); }
})());
/** With DASHBOARD_SPLIT=1 the sessions are in their own service (host.ts), and a restart here does not stop them. Without it, this one service runs both. */
const host = process.env.DASHBOARD_SPLIT === "1" ? null : await import("./host.ts"), shells = process.env.DASHBOARD_SPLIT === "1" ? null : await import("./terminals.ts");
await host?.listen(); await shells?.listen();
beginDoor(HOST);
await new Promise<void>((done) => server.listen(PORT, HOST, done));
console.log(`Hwee on http://${HOST}:${PORT}, token in ${TOKEN_FILE}`);
host?.begin();
// After an update, or on the way back from one, the terminals still run the version from before. It ends when none is open, and systemd starts this one.
if (!shells) void openTerminals().then((o) => (o.part === terminalPart() ? undefined : renewTerminals())).catch(() => {});
void sweepFiles().catch(console.error);
rmSync(join(DIR, "linear.json"), { force: true }); // the key of an older version: nothing needs it now
// The session service may still start. Then the first look is in a day.
const sweep = () => void sweepUnused().catch((e: Error) => console.error(`Browser profiles: ${e.message}`));
setTimeout(sweep, 60_000); setInterval(sweep, 86_400_000);
const sweepDeleted = () => void sweepTrash().catch((e: Error) => console.error(`Recently deleted: ${e.message}`));
sweepDeleted(); setInterval(sweepDeleted, 3_600_000);
setInterval(() => { const good = new Set(logins().map((l) => l.id)); endAsked([...asked.values()].filter((id) => !good.has(id))); }, 60_000); // a page that stays open asks for its login only once
setInterval(() => void closeQuiet().catch(() => {}), 60_000);
await startHealth(); // before the first message can ask for a new session
void watch();
watchUpdates();
beginAwake(settings().awake);
/** Only when a device comes in that way. */
const lookEnds = () => void askTailscale(PORT).then((t) => (t.address ? tellEnds(t.ends) : undefined)).catch((e: Error) => console.error(`Tailscale: ${e.message}`));
lookEnds(); setInterval(lookEnds, 3_600_000);
setInterval(() => { if (settings().idleHours) closeUnused(settings().idleHours).catch((e: Error) => console.error(`Unused sessions: ${e.message}`)); }, Number(process.env.DASHBOARD_IDLE_POLL_MS ?? 60_000));
whenTold(() => {
  endHelpers(); stopAwake();
  if (host) { shells?.stop(); return void host.stop().finally(() => process.exit(0)); }
  // What was asked already still gets its answer. An open page connects again by itself.
  server.close(() => process.exit(0));
  for (const page of pages) page.destroy();
  setTimeout(() => process.exit(0), 3_000);
});
