import { endHelper, findServers, isOff, SERVICES, ServiceError, setOff, type Service, type State } from "./connect.ts";
import * as jira from "./jira.ts";
import * as linear from "./linear.ts";
import type { Profile } from "./profile.ts";
import { readState, writeState } from "./state.ts";

/*
 * Which tickets each profile can reach. It is saved, so after a restart the number of a ticket shows at once, and Claude Code starts only for the ticket itself.
 * There is no secret in it: the logins stay with Claude Code.
 */
/** A workspace of Linear, or a site of Jira. `space` is its part of an address. `teams` are the letters before the number of a ticket. `desks` are the ones whose customers can read along. */
export type Site = { service: Service; space: string; /** What the service calls it. */ ref: string; teams: string[]; desks: string[] };
export type Place = { state: State; /** The name of the connection in Claude Code. */ server: string; sites: Site[] };
type Known = { /** When to look again. */ next: number; places: Record<Service, Place> };
const FILE = "tickets.json", DAY = 86_400_000, SOON = 10 * 60_000, NOWHERE: Place = { state: "none", server: "", sites: [] }, OFF: Place = { ...NOWHERE, state: "off" };
let all = readState<Record<Profile, Known>>(FILE, {});
const save = (next: Record<Profile, Known>) => { all = next; writeState(FILE, next); };
const find = (p: Profile): Known | null => (Object.hasOwn(all, p) ? all[p] : null);

/** Also of one that is off: when you connect it again, it is the same workspace. */
const lastOf = (p: Profile, s: Service): Place => find(p)?.places[s] ?? NOWHERE;
export const placeOf = (p: Profile, s: Service): Place => (isOff(p, s) ? OFF : lastOf(p, s));
/** Linear goes first: with the same letters in both, its ticket counts. */
export const sitesOf = (p: Profile): Site[] => SERVICES.flatMap((s) => placeOf(p, s).sites);
/** "never": nobody looked yet. "old": it is time to look again. */
export const ageOf = (p: Profile): "never" | "old" | "good" => { const k = find(p); return !k ? "never" : Date.now() > k.next ? "old" : "good"; };

const API = { Linear: linear, Jira: jira };
/** When a service does not answer, what is known about it stays. */
async function readPlace(p: Profile, s: Service, { state, server }: Pick<Place, "state" | "server">): Promise<Place> {
  const was = lastOf(p, s);
  if (state === "none") return NOWHERE;
  if (state !== "on") return { state, server, sites: was.sites };
  try { return { state, server, sites: await API[s].readSites(p, server) }; } catch (e) {
    if (!(e instanceof ServiceError)) console.error(e);
    return { state: e instanceof ServiceError && e.kind === "login" ? "login" : "down", server, sites: was.server === server ? was.sites : [] };
  }
}
const looks = new Map<Profile, Promise<void>>();
/** Asks Claude Code what it is connected to. `again`: you pressed a button, so a new login has to count. Two that ask together get one answer. */
export function look(p: Profile, again = false): Promise<void> {
  const runs = looks.get(p);
  if (runs) return runs;
  const now = (async () => {
    if (again) endHelper(p);
    // One that is off is not asked, and with none left no Claude Code starts.
    const some = SERVICES.filter((s) => !isOff(p, s)), places = Object.fromEntries(SERVICES.map((s) => [s, lastOf(p, s)])) as Known["places"];
    if (some.length) try {
      const found = await findServers(p, Object.fromEntries(SERVICES.map((s) => [s, places[s].server])));
      await Promise.all(some.map(async (s) => { places[s] = await readPlace(p, s, found[s]); }));
    } catch (e) {
      console.error(`Tickets: ${(e as Error).message}`);
      for (const s of some) places[s] = { ...lastOf(p, s), state: "down" };
    }
    save({ ...all, [p]: { next: Date.now() + (some.some((s) => places[s].state === "down") ? SOON : DAY), places } });
  })().finally(() => { looks.delete(p); });
  looks.set(p, now);
  return now;
}
/** Your choice for one service. When it is on again, Hwee looks at once: a look that runs already began without it. Gives the places that Hwee must forget. */
export async function connect(p: Profile, s: Service, on: boolean): Promise<Site[]> {
  const { sites } = lastOf(p, s), was = isOff(p, s);
  if (was === on) setOff(p, SERVICES.filter((x) => (x === s ? !on : isOff(p, x))));
  if (on && was) { await looks.get(p); await look(p, true); }
  return on ? [] : sites;
}
/** A call failed because the login is over. */
export function loggedOut(p: Profile, s: Service): void { const k = find(p); if (k && k.places[s].state === "on") save({ ...all, [p]: { ...k, places: { ...k.places, [s]: { ...k.places[s], state: "login" } } } }); }
export function forgetPlaces(p: Profile): void { setOff(p, []); if (find(p)) save(Object.fromEntries(Object.entries(all).filter(([x]) => x !== p))); }
