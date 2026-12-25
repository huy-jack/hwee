import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from "@simplewebauthn/server";
import { isHttps } from "./gate.ts";
import { HttpError } from "./http.ts";
import { readState, writeState } from "./state.ts";
import { tryState } from "./try-state.ts";

/* Passkeys: the device keeps a private key and shows your face, finger or PIN is right. Here is only the public key, which logs nobody in. */

type Key = { id: string; key: string; counter: number; transports?: string[]; /** The address it is for. It never works on another one. */ site: string; name: string; /** Made with an invite link, so the name is the one you typed. */ invited?: true; made: number; used: number | null };
type Saved = { /** You, for the device: a second passkey on it takes the place of the first. */ user: string; keys: Key[] };
const MAX_KEYS = 20;
let saved = readState<Saved>("passkeys.json", { user: "", keys: [] });
const save = (next: Saved) => { writeState("passkeys.json", next); saved = next; };

export type Site = { name: string; origin: string };
/** Null: a browser makes passkeys only for a name with HTTPS, not for an IP address. */
export function siteOf(headers: IncomingHttpHeaders): Site | null {
  const at = `https://${headers.host ?? ""}`;
  if (!isHttps(headers) || !headers.host || !URL.canParse(at)) return null;
  const { hostname, origin } = new URL(at);
  return hostname.startsWith("[") || isIP(hostname) ? null : { name: hostname, origin };
}
export const passkeys = (): Key[] => saved.keys;
export const hasPasskey = (site: Site | null): boolean => site !== null && saved.keys.some((k) => k.site === site.name);

/*
 * The question that the device signs. It has its own time and our seal, so nothing is kept for a visitor who only asks:
 * strangers can ask as often as they want, and none of them can push out your question.
 * What it is for is in the seal too. For a link that is this one link: its question is worth nothing with another one.
 */
type Use = "add" | "login" | `invite ${string}` | `device ${string}`;
const SEAL = randomBytes(32), WAIT = 5 * 60_000, answered = new Map<string, number>();
const seal = (use: Use, site: Site, body: Uint8Array) => createHmac("sha256", SEAL).update(`${use}\0${site.origin}\0`).update(body).digest();
function question(use: Use, site: Site, now = Date.now()): Uint8Array<ArrayBuffer> {
  const body = Buffer.concat([randomBytes(16), Buffer.alloc(8)]); body.writeBigUInt64BE(BigInt(now), 16);
  return new Uint8Array(Buffer.concat([body, seal(use, site, body)]));
}
export function isOurs(use: Use, site: Site, text: string, now = Date.now()): boolean {
  const all = Buffer.from(text, "base64url");
  if (all.length !== 56 || !timingSafeEqual(all.subarray(24), seal(use, site, all.subarray(0, 24)))) return false;
  const age = now - Number(all.readBigUInt64BE(16));
  return age >= 0 && age < WAIT && !answered.has(text);
}
/** Each question works once. False: somebody was first. */
function close(answer: { response?: { clientDataJSON?: string } }, now = Date.now()): boolean {
  const text: string = JSON.parse(Buffer.from(answer.response!.clientDataJSON!, "base64url").toString()).challenge;
  for (const [old, at] of answered) if (now - at > WAIT) answered.delete(old);
  if (answered.has(text)) return false;
  answered.set(text, now);
  return true;
}

export const isFull = (): boolean => saved.keys.length >= MAX_KEYS;
export function needRoom(): void { if (isFull()) throw new HttpError(409, `You have ${MAX_KEYS} passkeys. Remove one first.`); }
/** `user` and `name` are what the device keeps with the passkey. `known` tells it which ones it can have already. */
const optionsFor = (use: Use, site: Site, user: string, name: string, known: Key[], now?: number) => generateRegistrationOptions({
  rpName: "Hwee", rpID: site.name, userName: name, userDisplayName: name, userID: new Uint8Array(Buffer.from(user, "base64url")), challenge: question(use, site, now), timeout: WAIT, attestationType: "none",
  excludeCredentials: known.map(({ id, transports }) => ({ id, transports })),
  authenticatorSelection: { residentKey: "required", userVerification: "required" },
});
export async function askNew(site: Site, use: Use = "add"): Promise<object> {
  needRoom();
  if (!saved.user) save({ ...saved, user: randomBytes(16).toString("base64url") });
  return optionsFor(use, site, saved.user, "Hwee", saved.keys.filter((k) => k.site === site.name));
}
/** For a person without a login. It says nothing about you: not your own number, and not which passkeys there are. */
export const askGuest = (use: Use, site: Site, user: string, name: string, now?: number): Promise<object> => optionsFor(use, site, user, name, [], now);

type Fresh = Pick<Key, "id" | "key" | "counter" | "transports" | "site">;
/** Looks at the answer of the device. Nothing is saved yet. */
export async function checkNew(use: Use, site: Site, answer: unknown, now?: number): Promise<Fresh> {
  const response = answer as RegistrationResponseJSON;
  const done = await verifyRegistrationResponse({ response, expectedChallenge: (c) => isOurs(use, site, c, now), expectedOrigin: site.origin, expectedRPID: site.name, requireUserVerification: true }).catch(() => null);
  if (!done?.verified || !close(response, now)) throw new HttpError(400, "This passkey was not accepted. Try again.");
  const { id, publicKey, counter, transports } = done.registrationInfo.credential;
  return { id, key: Buffer.from(publicKey).toString("base64url"), counter, transports, site: site.name };
}
/** It waits for nothing, so nothing can come between what the caller looks at just before and the save. The room is counted here too: two devices can ask at the same time. */
export function saveNew(fresh: Fresh, name: string, invited?: true, used: number | null = null): void {
  needRoom();
  if (saved.keys.some((k) => k.id === fresh.id)) throw new HttpError(409, "This passkey is here already.");
  save({ ...saved, keys: [...saved.keys, { ...fresh, name, ...(invited && { invited }), made: Date.now(), used }] });
}
export const addPasskey = async (site: Site, answer: unknown, name: string): Promise<void> => saveNew(await checkNew("add", site, answer), name);
/** Names no passkey: a stranger must not see which ones there are. The device knows its own. */
export const askLogin = (site: Site): Promise<object> => generateAuthenticationOptions({ rpID: site.name, challenge: question("login", site), timeout: WAIT, userVerification: "required" });
/** The id of the passkey. Not 401 when it is wrong: for the page that means "show the login". */
export async function usePasskey(site: Site, answer: unknown): Promise<string> {
  const response = answer as AuthenticationResponseJSON, no = () => new HttpError(403, "This passkey does not work here. Was it removed, or did the address of this computer change?");
  const key = saved.keys.find((k) => k.id === response?.id && k.site === site.name);
  if (!key) throw no();
  const done = await verifyAuthenticationResponse({
    response, expectedChallenge: (c) => isOurs("login", site, c), expectedOrigin: site.origin, expectedRPID: site.name, requireUserVerification: true,
    credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.key, "base64url")), counter: key.counter, transports: key.transports },
  }).catch(() => null);
  // Removed on another device while this one was signing: then it is no longer in the list.
  if (!done?.verified || !passkeys().some((k) => k.id === key.id) || !close(response)) throw no();
  saved = { ...saved, keys: saved.keys.map((k) => (k.id === key.id ? { ...k, counter: done.authenticationInfo.newCounter, used: Date.now() } : k)) };
  tryState("passkeys.json", saved); // a full disk must not keep you out
  return key.id;
}
export function removePasskey(id: unknown): void {
  if (!saved.keys.some((k) => k.id === id)) throw new HttpError(404, "This passkey is gone already.");
  save({ ...saved, keys: saved.keys.filter((k) => k.id !== id) });
}
