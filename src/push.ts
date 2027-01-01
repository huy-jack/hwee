import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { dirname, join, replaceSync } from "./path.ts";
import { setTimeout as pause } from "node:timers/promises";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { alerts, health, watchNow, type Told } from "./health.ts";
import { withAsking, type Listed } from "./asking.ts";
import { openSessions, type Open } from "./link.ts";
import { setWarned, tells, warnedUntil } from "./marks.ts";
import { needsYou } from "./needs.ts";
import { nameOf, profileIds, type Profile } from "./profile.ts";
import { risksOf } from "./risks.ts";
import { runningToSession, savedOf, type Session } from "./sessions.ts";
import { isQuiet, settings } from "./settings.ts";
import { DIR, readState, writeState } from "./state.ts";
import { stopLine } from "./stopsays.ts";
import { listYours } from "./yours.ts";

/** Holds a private key and the addresses of your devices, so only you can read it. */
const FILE = process.env.DASHBOARD_PUSH_FILE ?? join(DIR, "push.json");
/** Push services want a contact address. This one names nobody. */
const SUBJECT = process.env.DASHBOARD_PUSH_SUBJECT ?? "https://example.com";
const POLL_MS = Number(process.env.DASHBOARD_PUSH_POLL_MS ?? 5_000);
const MAX_DEVICES = 20;
/** Before the second and the third try. A random part is added, so the devices do not all come back at the same moment. */
const WAITS_MS = [1, 4].map((n) => n * Number(process.env.DASHBOARD_PUSH_WAIT_MS ?? 1_000));
/** A service that wants more time than this gets no other try: by then the news is old, and the next look would wait for it. */
const LONGEST_WAIT_MS = 10_000;
/* For every connection of this process. Node gives each address of a server 250 ms and then drops it. Apple is 180 ms away from some computers, so a small delay on the way lost all of its addresses, and with them the notification. */
setDefaultAutoSelectFamilyAttemptTimeout(2_500);

export type Device = { endpoint: string; /** The login that turned them on. */ login?: string; keys: { p256dh: string; auth: string }; /** Also tell when Claude finishes. */ done: boolean; /** Tell when most of the 5-hour limit is used. A device from before this choice has none, and gets it. */ usage?: boolean; /** Tell when the server is almost out of memory or disk. The same for an older device. */ server?: boolean; /** Nothing about the sessions and the limit of these profiles. */ mute?: Profile[]; /** Allow and Deny in the notification, and with them the command. Only when you turned it on. */ buttons?: boolean };
type Saved = { publicKey: string; privateKey: string; devices: Device[] };
/** What `public/sw.js` gets. */
export type Note = { title: string; body: string; tag: string; url: string; /** For the icon of the app. None: the icon stays as it is. */ waiting?: number; /** With this, it has the buttons Deny and Allow. */ ask?: { id: string; requestId: string } };

let saved: Saved | null = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
function save(next: Saved): void {
  mkdirSync(dirname(FILE), { recursive: true, mode: 0o700 });
  writeFileSync(`${FILE}.new`, JSON.stringify(next), { mode: 0o600 });
  chmodSync(`${FILE}.new`, 0o600); // an old file keeps its old mode
  replaceSync(`${FILE}.new`, FILE);
  saved = next;
}
function store(): Saved {
  if (!saved) save({ ...generateVAPIDKeys(), devices: [] });
  return saved!;
}

export const publicKey = () => store().publicKey;
export const findDevice = (endpoint: unknown) => saved?.devices.find((d) => d.endpoint === endpoint);
export function removeDevice(endpoint: unknown): void {
  if (findDevice(endpoint)) save({ ...store(), devices: store().devices.filter((d) => d.endpoint !== endpoint) });
}
/** Logged out by you: that device is gone or lost, so it gets nothing more. */
export function removeDevicesOf(logins: string[]): void {
  if (saved?.devices.some((d) => logins.includes(d.login ?? ""))) save({ ...saved, devices: saved.devices.filter((d) => !logins.includes(d.login ?? "")) });
}
/** After "Log out all other devices". One from before the logins had names is known only by its address. */
export const keepDevicesOf = (login: string, endpoint: unknown) => { if (saved) save({ ...saved, devices: saved.devices.filter((d) => d.login === login || d.endpoint === endpoint) }); };
export function addDevice(device: Device): void {
  const others = store().devices.filter((d) => d.endpoint !== device.endpoint);
  // A page from before these choices sends none: the choice of the device stays.
  const was = findDevice(device.endpoint);
  save({ ...store(), devices: [...others, { ...device, mute: device.mute ?? was?.mute, buttons: device.buttons ?? was?.buttons }].slice(-MAX_DEVICES) });
}
/** Null when the body is not a subscription from a browser. */
export function parseDevice(body: Record<string, any>): Device | null {
  const { endpoint, keys } = body.subscription ?? {};
  const key = (v: unknown, bytes: number): v is string => typeof v === "string" && /^[\w-]+=*$/.test(v) && Buffer.from(v, "base64url").length === bytes;
  if (typeof endpoint !== "string" || endpoint.length > 2_000 || !URL.canParse(endpoint) || new URL(endpoint).protocol !== "https:") return null;
  if (!key(keys?.p256dh, 65) || !key(keys?.auth, 16)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, done: body.done === true, usage: body.usage !== false, server: body.server !== false, ...(Array.isArray(body.mute) ? { mute: profileIds().filter((p) => body.mute.includes(p)) } : {}), ...(typeof body.buttons === "boolean" ? { buttons: body.buttons } : {}) };
}

/** How long to wait before the next try, or null when there is none: it was the last one, or the service gave an answer that stays the same. */
export function waitAfter(tried: number, status: number | undefined, retryAfter: unknown, luck = Math.random()): number | null {
  const wait = WAITS_MS[tried - 1], asks = Number(retryAfter ?? 0) * 1_000 || 0; // it can also be a date: then the normal wait
  if (wait === undefined || (status !== undefined && status !== 429 && status < 500) || asks > LONGEST_WAIT_MS) return null;
  return Math.max(asks, wait) + luck * wait / 2;
}
/** The text is encrypted for the device, so Apple and Google cannot read it. Up to 3 tries. A second copy takes the place of the first, by its tag. Returns "" or what went wrong. */
export async function send(device: Device, note: Note): Promise<string> {
  const { publicKey, privateKey } = store();
  for (let tried = 1; ; tried++) {
    try {
      await sendNotification(device, JSON.stringify(note), {
        vapidDetails: { subject: SUBJECT, publicKey, privateKey }, timeout: 10_000, TTL: 3_600, urgency: "high",
        topic: note.tag.replaceAll("-", "").slice(0, 32), // a phone that was off gets only the newest one of a session
      });
      return "";
    } catch (e) {
      const { statusCode: status, headers, code } = e as { statusCode?: number; headers?: Record<string, string>; code?: string };
      // The browser ended this subscription.
      if (status === 404 || status === 410) { removeDevice(device.endpoint); return "This device is no longer subscribed. Turn notifications on again."; }
      // Never the error itself: it holds the secret address of the device. The name of the service is not secret.
      const what = status ? `The push service answered ${status}.` : `The push service did not answer (${code ?? "timeout"}).`, wait = waitAfter(tried, status, headers?.["retry-after"]);
      if (wait !== null) await pause(wait);
      if (wait !== null && findDevice(device.endpoint)) continue; // else you turned it off or logged it out in the meantime
      console.error(`Notification not sent after ${tried} ${tried === 1 ? "try" : "tries"}, by ${new URL(device.endpoint).host}. ${what}`);
      return what;
    }
  }
}

const tellAll = async (note: Note) => void await Promise.all((saved?.devices ?? []).map((d) => send(d, note)));
/** Somebody can come in now, so every device hears it, also in quiet hours and also with everything else off. */
export const tellInvited = (name: string): Promise<void> => tellAll({ title: `${name} added a passkey`, body: "They used your invite link and can log in now. Is that not right? Remove the passkey in Settings, Security.", tag: "invite", url: "/#/settings/security" });
export const tellAdded = (name: string): Promise<void> => tellAll({ title: `New device: ${name}`, body: "It used the code from your computer and is logged in now. Was that not you? Log it out in Settings, Security, and remove its passkey.", tag: "device", url: "/#/settings/security" });
/** The logins whose device gets notifications. */
export const hearing = (): Set<string> => new Set((saved?.devices ?? []).flatMap((d) => (d.login ? [d.login] : [])));
export const deviceOf = (login: unknown): Device | undefined => (typeof login === "string" && login ? saved?.devices.find((d) => d.login === login) : undefined);

const DAY = 86_400_000;
/** When the page and a notification begin to say that the Tailscale login of this computer ends. */
export const ENDS_SOON = 14 * DAY, ENDS_NEAR = 7 * DAY;
/** Once for each end. A phone that hears it too late cannot open Hwee any more. In quiet hours it waits: this has days. */
export async function tellEnds(ends: number | null, now = Date.now(), quiet = isQuiet(settings().quiet)): Promise<void> {
  if (!ends || quiet || ends - now > ENDS_NEAR || ends < now || !saved?.devices.length || readState<{ ends: number }>("told-tailscale.json", { ends: 0 }).ends === ends) return;
  writeState("told-tailscale.json", { ends });
  const days = Math.max(1, Math.round((ends - now) / DAY));
  await tellAll({ title: `In ${days} ${days === 1 ? "day" : "days"} your devices stop opening Hwee`, body: "The Tailscale login of your computer ends then. Open this to see how to keep it.", tag: "tailscale", url: "/#/settings/phone" });
}

const ASKS: Record<string, string> = { Bash: "Asks to run a command", PowerShell: "Asks to run a command", Edit: "Asks to edit a file", Write: "Asks to write a file", ExitPlanMode: "Has a plan for you to approve", AskUserQuestion: "Has a question" };
/** `stop` names the limit: all sessions that it stops have the same one. */
export type News = { kind: "need" | "done" | "stop"; note: Note; stop?: string; /** Claude finished, and its answer ends with a question. */ over?: true };
/** What a device hears of one profile. `asked`: you turned on "Tell me when Claude finishes" in that session, so it also counts in a profile that is off. */
export function wants(d: Pick<Device, "done" | "usage" | "mute">, kind: "need" | "done" | "usage", profile: Profile, asked = false): boolean {
  if (kind === "done" && asked) return true;
  return !d.mute?.includes(profile) && (kind === "need" || (kind === "done" ? d.done : d.usage !== false));
}
/** The news to tell for each limit: the first session that it stopped. One without a reset time is told again after 6 hours. */
export function newStops(told: Record<string, number>, stops: News[], now: number): { first: Set<News>; told: Record<string, number> } {
  const next = Object.fromEntries(Object.entries(told).filter(([key, at]) => now - at < (key.endsWith(" null") ? 6 * 3_600_000 : 8 * DAY))), first = new Set<News>();
  for (const n of stops) if (n.stop && !Object.hasOwn(next, n.stop)) { next[n.stop] = now; first.add(n); }
  return { first, told: next };
}
export type Known = Map<string, { state: string; told: boolean }>;

/**
 * What to tell after one look at the sessions. A state counts only when two looks in a row show it,
 * so a request that you answer at once does not ring your phone. `before` is null at the first look:
 * what waits already then is not news, but work that a restart cut off is. In quiet hours, what waits
 * for you is kept for later: you hear it after them when it still waits.
 */
export function news(before: Known | null, sessions: Listed[], quiet = false): { known: Known; news: News[] } {
  const known: Known = new Map();
  const out: News[] = [];
  for (const s of sessions) {
    const over = s.asks === true && s.status === "idle" && s.control !== "view", need = over || s.status === "needs-you"; // you sit at that other program
    const state = over ? "need question" : s.status === "needs-you" ? `need ${s.ask?.requestId ?? ""}` : s.stop?.waits ? `waits ${s.stop.resets}` : s.status, waits = state.startsWith("waits");
    const was = before?.get(s.id);
    if (was?.state !== state) {
      const finished = s.status === "idle" && was !== undefined && was.state !== "stopped" && s.control !== "view";
      known.set(s.id, { state, told: (before === null && !s.halted) || !(need || finished || waits) });
      continue;
    }
    known.set(s.id, { state, told: was.told || !(quiet && need) });
    if (was.told || quiet) continue;
    // The request itself stays off the lock screen: only its kind.
    const stop = need ? undefined : s.stop, what = stop ? stopLine(stop) : !need ? "Claude finished" : over ? ASKS.AskUserQuestion : s.halted ? "Stopped by a restart" : !s.ask ? "Waits for your answer" : (ASKS[s.ask.tool] ?? "Asks to use a tool");
    out.push({ kind: need ? "need" : stop ? "stop" : "done", ...(over && { over }), ...(stop && { stop: `${s.profile} ${stop.why}${stop.model ? ` ${stop.model}` : ""} ${stop.resets}` }), note: { title: s.title, body: `${what} · ${nameOf(s.profile)}`, tag: s.id, url: `/#/s/${s.profile}/${s.id}` } });
  }
  return { known, news: out };
}

/** Sessions that wait for you, by profile, at the last look. A profile whose list did not load is not in it. */
const counts = new Map<Profile, number>();
export const waitingNow = (): Record<Profile, number> => Object.fromEntries(counts);
/** The number for the icon of a device: of every profile that it hears. Undefined when one of them is not known, because a wrong number is worse than an old one. */
export function waitingFor(d: Pick<Device, "mute">, profiles: Profile[], counts: Record<Profile, number>): number | undefined {
  const all = profiles.filter((p) => !d.mute?.includes(p)).map((p) => counts[p]);
  return all.some((n) => n === undefined) ? undefined : all.reduce((sum, n) => sum + n, 0);
}
/** A device shows only the first lines of a notification. What you allow must be all on the screen, so a longer command gets no buttons, and the command comes first. */
const BUTTON_CHARS = 120, BUTTON_LINES = 3;
/** The same note with the whole command and the buttons, when this request can be answered from a notification. Else the note as it is, without the command. */
export function withButtons(note: Note, s: Listed): Note {
  const { ask } = s, text = ask?.text ?? "";
  if (!ask?.whole || ask.tool !== "Bash" || s.control !== "full" || s.status !== "needs-you" || s.halted || text.length > BUTTON_CHARS || text.split("\n").length > BUTTON_LINES || /\b(?:sudo|su|doas)\b/.test(text) || risksOf(text).length) return note;
  return { ...note, body: `${text}\n${note.body}`, ask: { id: s.id, requestId: ask.requestId } };
}

type Limit = { used: number; resets: string | null } | null;
/** The end of the 5-hour window to warn about, or null. Every open session reports the same limit, and its end can differ by a moment. */
export function nearLimit(limits: Limit[], warned: number, now: number, level: number): { used: number; until: number } | null {
  const near = limits.flatMap((l) => (level && l?.resets && l.used >= level && Date.parse(l.resets) > now ? [{ used: l.used, until: Date.parse(l.resets) }] : [])).sort((a, b) => b.until - a.until || b.used - a.used)[0];
  return near && Math.abs(near.until - warned) > 3_600_000 ? near : null;
}
const hours = (ms: number) => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
async function warn(profile: Profile, open: Open): Promise<void> {
  if (isQuiet(settings().quiet)) return; // told after them, when it is still true
  const near = nearLimit(open.limits.filter((l) => l.profile === profile).map((l) => l.fiveHour), warnedUntil(profile), Date.now(), settings().warnAt);
  if (!near) return;
  setWarned(profile, near.until);
  const note = { title: `${Math.round(near.used)}% of the 5-hour limit is used`, body: `It resets in ${hours(near.until - Date.now())} · ${nameOf(profile)}`, tag: `usage-${profile}`, url: "/#/" };
  await Promise.all((saved?.devices ?? []).filter((d) => wants(d, "usage", profile)).map((d) => send(d, note)));
}

let toldServer = readState<Told>("told-server.json", { memory: false, disk: false });
async function warnServer(): Promise<void> {
  const h = health();
  if (!h || h.stale !== null || isQuiet(settings().quiet)) return;
  const { told, tell } = alerts(watchNow(), toldServer, Date.now());
  if (JSON.stringify(told) !== JSON.stringify(toldServer)) writeState("told-server.json", (toldServer = told));
  if (!tell.length) return;
  const note = { title: tell.includes("memory") ? "The server is almost out of memory" : "The server is almost out of disk space", body: [...h.why, "Open this to see what you can close."].join(" "), tag: "server", url: "/#/server" };
  await Promise.all((saved?.devices ?? []).filter((d) => d.server !== false).map((d) => send(d, note)));
}

/** What you were told already. Kept in a file, so a restart of this service rings nothing twice and misses nothing. */
const TOLD = "told.json", STOPS = "told-stops.json";
const known = new Map<Profile, Known>(Object.entries(readState<Partial<Record<Profile, [string, { state: string; told: boolean }][]>>>(TOLD, {})).map(([p, list]) => [p as Profile, new Map(list)]));
let written = "";
function keepKnown(): void {
  const now = JSON.stringify([...known].map(([p, list]) => [p, [...list]]));
  if (now === written) return;
  writeState(TOLD, Object.fromEntries([...known].map(([p, list]) => [p, [...list]])));
  written = now;
}
async function look(profile: Profile, open: Open): Promise<void> {
  const owned = open.sessions.filter((s) => s.profile === profile), ids = new Set(open.sessions.map((s) => s.id));
  let others: Session[] | null = null;
  try { others = await Promise.all((await listYours(profile)).filter((r) => !ids.has(r.sessionId)).map(async (r) => runningToSession(profile, r, await savedOf(profile, r.sessionId)))); } catch { /* unknown, not gone */ }
  const before = known.get(profile) ?? null;
  if (!others) counts.delete(profile);
  if (!before && !others) return;
  const sessions = await withAsking([...owned, ...(others ?? [])]), now = news(before, sessions, isQuiet(settings().quiet));
  if (others) counts.set(profile, sessions.filter(needsYou).length);
  known.set(profile, others ? now.known : new Map([...before!, ...now.known]));
  keepKnown();
  const stops = newStops(readState<Record<string, number>>(STOPS, {}), now.news.filter((n) => n.kind === "stop"), Date.now());
  if (stops.first.size) writeState(STOPS, stops.told);
  for (const n of now.news) {
    const asked = tells().includes(n.note.tag), hears = (d: Device) => (n.kind === "stop" ? asked || (stops.first.has(n) && wants(d, "usage", profile)) : wants(d, n.kind, profile, asked) || (n.over === true && asked)); // you chose to hear when it finishes
    await Promise.all((saved?.devices ?? []).filter(hears).map((d) => {
      const s = sessions.find((x) => x.id === n.note.tag)!, waiting = waitingFor(d, profileIds(), waitingNow()); // the other profiles: of this look or the one before it
      return send(d, { ...(d.buttons === true && n.kind === "need" ? withButtons(n.note, s) : n.note), ...(waiting !== undefined && { waiting }) });
    }));
  }
}

/** Looks only while a device wants notifications. The next look waits for this one to end. */
export async function watch(): Promise<void> {
  if (saved?.devices.length) {
    await warnServer().catch((e) => console.error(`Notifications: ${(e as Error).message}`));
    // While the session service restarts, its sessions are unknown, not gone.
    const open = await openSessions().catch(() => null);
    if (open) await Promise.all(profileIds().map((p) => Promise.all([look(p, open), warn(p, open)]).catch((e) => console.error(`Notifications: ${(e as Error).message}`))));
  } else { known.clear(); counts.clear(); keepKnown(); }
  setTimeout(watch, POLL_MS);
}
