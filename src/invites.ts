import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.ts";
import { logins } from "./logins.ts";
import { askGuest, checkNew, isFull, needRoom, saveNew, type Site } from "./passkeys.ts";

/*
 * An invite link: a person without Tailscale and without your password adds one passkey with it, also from the open internet.
 * It is only in memory, so a restart ends it. It logs nobody in, and only a saved passkey uses it up: a chat app that opens it does not.
 */

const LASTS = 10 * 60_000, MAX_NAME = 40;
type Invite = { /** Of the secret in the link. The secret itself is only there. */ hash: Buffer; name: string; origin: string; /** The login that made it. The link ends with it: who took your device must not leave one behind. */ by: string; /** For the device of the person. One for each link, so a second try takes the place of the first. */ user: string; made: number };
let invite: Invite | null = null; // only one, so there is never one that you forgot

const hashOf = (token: string) => createHash("sha256").update(token).digest();
const useOf = (one: Invite) => `invite ${one.hash.toString("hex")}` as const;
/** Null also after its time, and when its login is gone. */
function live(now: number): Invite | null {
  if (invite && !(now >= invite.made && now - invite.made < LASTS && logins(now).some((l) => l.id === invite!.by))) invite = null;
  return invite;
}
/** The same words whatever is wrong: a stranger must not learn if a link was ever good. */
function find(site: Site, token: unknown, now: number): Invite {
  const one = live(now);
  if (!one || typeof token !== "string" || !timingSafeEqual(hashOf(token), one.hash) || one.origin !== site.origin) throw new HttpError(403, "This link does not work. It was used already, or it is too old. Ask for a new one.");
  if (isFull()) throw new HttpError(409, "There is no room for one more passkey in this Hwee. Tell the person who sent you the link.");
  return one;
}

export function newInvite(site: Site, name: unknown, by: string, now = Date.now()): { token: string; made: number } {
  // No signs that nobody sees: they can turn the text around them.
  const called = typeof name === "string" ? name.replace(/\s/g, " ").replace(/\p{C}/gu, "").replace(/ +/g, " ").trim() : "";
  if (!called || called.length > MAX_NAME) throw new HttpError(400, `Give the person a name, up to ${MAX_NAME} characters.`);
  needRoom();
  const token = randomBytes(32).toString("hex"); // only letters and numbers: a chat app can cut off a "-" or a "_" at the end
  invite = { hash: hashOf(token), name: called, origin: site.origin, by, user: randomBytes(16).toString("base64url"), made: now };
  return { token, made: now };
}
export function cancelInvite(now = Date.now()): void {
  if (!live(now)) throw new HttpError(409, "This link does not work any more. It was used, or it is too old.");
  invite = null;
}
/** For Settings. Never the link: you see that once. `made` says if the link on your screen is still this one. */
export function shownInvite(now = Date.now()): { name: string; made: number; left: number } | null {
  const one = live(now);
  return one && { name: one.name, made: one.made, left: one.made + LASTS - now };
}

export async function askInvite(site: Site, token: unknown, now = Date.now()): Promise<object> {
  const one = find(site, token, now);
  return askGuest(useOf(one), site, one.user, one.name, now);
}
/** The name of the person. `now` is asked again after the wait. */
export async function useInvite(site: Site, token: unknown, answer: unknown, now = () => Date.now()): Promise<string> {
  const fresh = await checkNew(useOf(find(site, token, now())), site, answer, now());
  // From here to the end nothing waits. While the passkey was looked at, you could cancel the link, or somebody could use it.
  const { name } = find(site, token, now());
  saveNew(fresh, name, true);
  invite = null; // after the save: a full disk does not use it up
  return name;
}
