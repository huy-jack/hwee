import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.ts";
import { deviceName, logins } from "./logins.ts";
import { askNew, checkNew, saveNew, type Site } from "./passkeys.ts";
import { readState, writeState } from "./state.ts";

/*
 * The link for one more device of your own: it adds a passkey for that device and logs it in, without the password.
 * An invite link (invites.ts) is for another person. That one is only in memory, and only a page that is logged in makes it.
 * This one is in a file, so `hwee phone` in a terminal can make it too. That gives nobody more rights: who can write in this
 * folder can also set a new password. The file has only the hash of the secret, so who reads it cannot use the link.
 */

const FILE = "phone-link.json";
export const LINK_LASTS = 10 * 60_000;
type Link = { hash: string; origin: string; /** The login that made it, and the link ends with it. "": the terminal. */ by: string; made: number; /** The device that used it: the passkey and its name. */ came: { key: string; name: string } | null };
const NONE: Link = { hash: "", origin: "", by: "", made: 0, came: null };
const read = () => readState<Link>(FILE, NONE);
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
/** Also with a full disk a link works only once. */
let used = "";

/** Only one at a time: a new one takes the place of the last. */
export function newLink(origin: string, by: string, now = Date.now()): { link: string; made: number } {
  const token = randomBytes(32).toString("hex"); // only letters and numbers, see invites.ts
  writeState(FILE, { hash: hashOf(token), origin, by, made: now, came: null });
  return { link: `${origin}/#/phone/${token}`, made: now }; // after the #, so it is in no request and in no log
}
const isLive = (l: Link, now: number) => l.hash.length === 64 && l.hash !== used && !l.came && now >= l.made && now - l.made < LINK_LASTS && (l.by === "" || logins(now).some((x) => x.id === l.by));
export const endLink = (): void => { if (read().hash) writeState(FILE, NONE); };
/** For the page and the terminal that wait. `left` is 0 when it does not work any more. */
export function shownLink(now = Date.now()): { made: number; left: number; came: Link["came"] } | null {
  const l = read();
  return l.made ? { made: l.made, left: isLive(l, now) ? l.made + LINK_LASTS - now : 0, came: l.came } : null;
}
/** The same words whatever is wrong: a stranger must not learn if a link was ever good. */
function find(site: Site, token: unknown, now: number): Link {
  const l = read();
  if (typeof token !== "string" || !isLive(l, now) || !timingSafeEqual(Buffer.from(hashOf(token)), Buffer.from(l.hash)) || l.origin !== site.origin) throw new HttpError(403, "This code does not work. It was used already, or it is too old. Make a new one on your computer.");
  return l;
}
function close(l: Link, key: string, name: string): void {
  used = l.hash;
  try { writeState(FILE, { ...l, hash: "", came: { key, name } }); } catch (e) { console.error(`${FILE} is not saved: ${(e as Error).message}`); }
}

const useOf = (l: Link) => `device ${l.hash}` as const;
export const askLink = async (site: Site, token: unknown, now = Date.now()): Promise<object> => askNew(site, useOf(find(site, token, now)));
/** The passkey that is saved now. The device is logged in with it at once: it just looked at your face. */
export async function useLink(site: Site, token: unknown, answer: unknown, agent = "", now = () => Date.now()): Promise<{ key: string; name: string }> {
  const fresh = await checkNew(useOf(find(site, token, now())), site, answer, now());
  // From here to the end nothing waits: while the passkey was looked at, somebody else could use the link.
  const l = find(site, token, now()), name = deviceName(agent);
  saveNew(fresh, name, undefined, now());
  close(l, fresh.id, name);
  return { key: fresh.id, name };
}
/** The device had a passkey already, for example from your other Apple devices, and logged in with it. Then the link is used too, and the page that waits goes on. */
export function closeLink(site: Site, token: unknown, key: string, agent = "", now = Date.now()): void {
  try { close(find(site, token, now), key, deviceName(agent)); } catch { /* the login is good also without the link */ }
}
