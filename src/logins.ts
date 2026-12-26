import { createHash, randomBytes } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { isHttps } from "./gate.ts";
import { readState, writeState } from "./state.ts";
import { tryState } from "./try-state.ts";

/* The devices that are logged in. Each has a secret of its own in a cookie, so one can be logged out and the others stay. */

const DAY = 86_400_000, HOUR = 3_600_000, MAX_LOGINS = 20;
/** The server counts too: a stolen cookie does not work for ever. */
export const LASTS = 90 * DAY, UNUSED = 30 * DAY;
export type Login = { id: string; /** Of the secret. The secret itself is only on the device. */ hash: string; name: string; /** Made over HTTPS. Such a login works only there, and only such a login works there. */ https: boolean; /** The passkey that made it. */ key?: string; made: number; seen: number };

let all = readState<{ logins: Login[] }>("logins.json", { logins: [] }).logins;
const save = (next: Login[]) => { writeState("logins.json", { logins: next }); all = next; };
/** You must come in also when the disk is full: the page is where you make it empty. */
const keep = (next: Login[]) => { tryState("logins.json", { logins: next }); all = next; };
const isGood = (l: Login, now: number) => now - l.made < LASTS && now - l.seen < UNUSED;
const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");

export const logins = (now = Date.now()): Login[] => all.filter((l) => isGood(l, now));
/** "old" is the login that this device had: it ends, so the device is in the list once. */
export function startLogin(is: Pick<Login, "name" | "https" | "key">, now = Date.now(), old?: string): { login: Login; secret: string } {
  const secret = randomBytes(32).toString("base64url"), login: Login = { id: randomBytes(8).toString("hex"), hash: hashOf(secret), ...is, made: now, seen: now };
  // Too many: the one that was not used for the longest time goes.
  keep([login, ...logins(now).filter((l) => l.id !== old).sort((a, b) => b.seen - a.seen).slice(0, MAX_LOGINS - 1)]);
  return { login, secret };
}
export function findLogin(secret: string, https: boolean, now = Date.now()): Login | null {
  if (!secret) return null;
  const hash = hashOf(secret), found = logins(now).find((l) => l.hash === hash && l.https === https);
  if (!found) return null;
  if (now - found.seen >= HOUR) { const next = { ...found, seen: now }; keep(all.map((l) => (l === found ? next : l))); return next; }
  return found;
}
/** Says which ones ended. */
export function endLogins(which: (l: Login) => boolean): string[] {
  const gone = all.filter(which).map((l) => l.id);
  if (gone.length) save(all.filter((l) => !gone.includes(l.id)));
  return gone;
}

/* The cookie. With "__Host-" a browser takes it only over HTTPS and never sends it over HTTP, also not to a false network. */
const nameOf = (https: boolean) => (https ? "__Host-hwee" : "hwee");
export const cookieOf = (secret: string, https: boolean): string => `${nameOf(https)}=${secret}; ${https ? "Secure; " : ""}HttpOnly; SameSite=Strict; Path=/; Max-Age=${LASTS / 1000}`;
/** Takes the cookie away from the browser, under both names. */
export const noCookie = (): string[] => [true, false].map((https) => `${nameOf(https)}=; ${https ? "Secure; " : ""}HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
export function whoIs(headers: IncomingHttpHeaders, now?: number): Login | null {
  const https = isHttps(headers), start = `${nameOf(https)}=`;
  const secret = headers.cookie?.split(";").map((c) => c.trim()).find((c) => c.startsWith(start))?.slice(start.length) ?? "";
  return findLogin(secret, https, now);
}

/** "iPhone, Safari". Only for the list, so a wrong guess costs nothing. */
export function deviceName(agent = ""): string {
  const on = agent.match(/iPhone|iPad|Android|Windows|Macintosh|CrOS/)?.[0] ?? agent.match(/Linux/)?.[0] ?? "" /* Android says "Linux; Android" */, name = ({ Macintosh: "Mac", CrOS: "Chromebook" } as Record<string, string>)[on] ?? on;
  const by = /Edg/.test(agent) ? "Edge" : /Firefox|FxiOS/.test(agent) ? "Firefox" : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : /iPhone|iPad/.test(on) ? "app" : "";
  return [name, by].filter(Boolean).join(", ") || "Unknown device";
}
/** Hwee from the Home Screen of an iPhone or an iPad. It has a login of its own, apart from the one in Safari. */
export const isApp = (name: string): boolean => name.endsWith(", app");
