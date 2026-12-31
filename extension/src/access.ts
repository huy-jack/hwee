import { homeFilter, homesOf, isHome, isOn, namesIn, siteFilter, siteOf } from "./rules.ts";
import type { Access, Me, Question } from "./shared.ts";

/*
 * Your yes. It belongs to this Chrome and not to one session: every program on the computer of Hwee can give the name of another
 * session. It ends with Stop, with Cancel on Chrome's bar, with a restart of Chrome, and 30 minutes after Claude's last step.
 * "Always allow" keeps the name of a site in this Chrome. It opens nothing by itself: Claude has these sites only after your next yes to use this Chrome.
 */
const LASTS = 30 * 60_000, ANSWER = 5 * 60_000, /** After a No, no other question comes up by itself for so long. */ CALM = 30_000, MAX_SITES = 50, MAX_BLOCKED = 20;
const EMPTY = { used: false, sites: [] as string[], refused: [] as string[], last: 0 };
let now = { ...EMPTY }, /** "Always allow", until you take a site away or forget this Hwee. */ always: string[] = [], /** The address of Hwee itself. */ homes: string[] = [], blocked: string[] = [], calm = 0, open: (Question & { window?: number; done: (yes: boolean, always: boolean) => void }) | null = null;

/** Others that must know: the tabs, and Hwee. */
const heard = new Set<(what: "sites" | "end") => void>();
export const onAccess = (f: (what: "sites" | "end") => void): void => { heard.add(f); };
const tell = (what: "sites" | "end") => { for (const f of heard) f(what); };
const keep = () => chrome.storage.session.set({ kept: now });
const keepAlways = () => chrome.storage.local.set({ always });
/** Only our own pages may read or write what stays in this Chrome, and no script in a page of a site. */
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
/** Chrome can stop the extension and start it again. A yes is still a yes then. */
export const ready: Promise<void> = Promise.all([chrome.storage.session.get("kept"), chrome.storage.local.get(["me", "always"])]).then(async ([{ kept }, { me, always: stay }]) => { always = namesIn(stay); if (!homes.length) homes = homesOf((me as Me | undefined)?.site); if (kept) now = { ...EMPTY, ...(kept as typeof EMPTY) }; endOld(); await fence(); });

export const isUsed = (): boolean => now.used;
export const sites = (): readonly string[] => now.sites;
export const isAllowed = (url: string | undefined): boolean => !isHome(url, homes) && isOn(url, now.sites);
/** Before the line to this Hwee opens, so before Claude can do something here. */
export function livesAt(site: string): void { homes = homesOf(site); void fence(); }
export const shown = (): Pick<Access, "used" | "sites" | "blocked"> => ({ used: now.used, sites: now.sites, blocked: blocked.filter((s) => !now.sites.includes(s)) });
export function step(): void { if (Date.now() - now.last < 10_000) return; now.last = Date.now(); void keep(); }
/** Also asked by the alarm of the background part. */
export function endOld(): void { if (now.used && Date.now() - now.last > LASTS) end(); }
export function end(): void {
  const was = now.used; now = { ...EMPTY }; blocked = []; calm = 0;
  open?.done(false, false);
  void keep(); void fence();
  if (was) tell("end");
}

/* ---------- the sites ---------- */
/** You said yes, in a window or on the button of the extension. Never called for anything that comes from Hwee. */
export async function allow(site: string, stays = false): Promise<void> {
  const name = siteOf(site);
  if (!name || !now.used) return;
  if (stays) always = [...new Set([...always, name])].slice(-MAX_SITES);
  now = { ...now, sites: [...new Set([...now.sites, name])].slice(-MAX_SITES), refused: now.refused.filter((s) => s !== name) };
  await Promise.all([keep(), fence(), stays && keepAlways()]); tell("sites");
}
/** Also from the sites that stay, else it comes back with your next yes. */
export async function disallow(site: string): Promise<void> { always = always.filter((s) => s !== site); now = { ...now, sites: now.sites.filter((s) => s !== site) }; await Promise.all([keepAlways(), keep(), fence()]); tell("sites"); }
/** This Chrome and this Hwee do not know each other any more. Another Hwee must not get these sites. */
export async function forget(): Promise<void> { end(); always = []; await chrome.storage.local.remove(["me", "always"]); }
/** A page wanted another site: a frame, a link or a popup. It is only listed on the button, because pages do this all the time. */
export function wanted(url: string): void { const site = siteOf(url); if (!site || isHome(url, homes) || now.sites.includes(site) || blocked.includes(site)) return; blocked = [...blocked, site].slice(-MAX_BLOCKED); tell("sites"); }

/* ---------- Chrome's own rules ---------- */
const PAGES = ["main_frame", "sub_frame", "object"] as chrome.declarativeNetRequest.ResourceType[], fenced = new Set<number>();
let line: Promise<unknown> = Promise.resolve();
/** Chrome refuses every other site in these tabs before a request leaves. One rule holds all tabs, and each site has one that is stronger. */
function fence(): Promise<void> {
  const next = line.then(async () => {
    const old = (await chrome.declarativeNetRequest.getSessionRules()).map((r) => r.id);
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: old, addRules: fenced.size ? [
      { id: 1, priority: 1, action: { type: "block" as chrome.declarativeNetRequest.RuleActionType }, condition: { tabIds: [...fenced], resourceTypes: PAGES } },
      ...homes.map((home, n) => ({ id: MAX_SITES + n + 2, priority: 3, action: { type: "block" as chrome.declarativeNetRequest.RuleActionType }, condition: { regexFilter: homeFilter(home), tabIds: [...fenced], resourceTypes: PAGES } })),
      ...now.sites.map((site, n) => ({ id: n + 2, priority: 2, action: { type: "allow" as chrome.declarativeNetRequest.RuleActionType }, condition: { regexFilter: siteFilter(site), tabIds: [...fenced], resourceTypes: PAGES } })),
    ] : [] });
  });
  line = next.catch(() => {});
  return next;
}
/** Resolves when Chrome has the rule, so only after that may an address open there. */
export const close = (tab: number): Promise<void> => { fenced.add(tab); return fence(); };
export const free = (tab: number): Promise<void> => { fenced.delete(tab); return fence().catch(() => {}); };

/* ---------- the small window ---------- */
let last = 0;
/** One question at a time, and an open window never gets another text: you could press for the first one and hit the second. */
function ask(q: Omit<Question, "id">): Promise<{ yes: boolean; always: boolean }> | null {
  if (open) return null;
  return new Promise((answer) => {
    const mine = { ...q, id: `${Date.now()}-${++last}` }, timer = setTimeout(() => done(false, false), ANSWER);
    const done = (yes: boolean, always: boolean) => {
      if (open?.id !== mine.id) return;
      const { window } = open; open = null; clearTimeout(timer);
      void chrome.storage.session.remove("question"); if (window !== undefined) void chrome.windows.remove(window).catch(() => {});
      answer({ yes, always });
    };
    open = { ...mine, done };
    void (async () => {
      await chrome.storage.session.set({ question: mine });
      const made = await chrome.windows.create({ type: "popup", url: chrome.runtime.getURL("ask.html"), width: 400, height: 440, focused: true });
      if (open?.id === mine.id) open.window = made!.id; else if (made?.id !== undefined) void chrome.windows.remove(made.id).catch(() => {});
    })().catch(() => done(false, false));
  });
}
chrome.windows.onRemoved.addListener((id) => { if (open?.window === id) open.done(false, false); });
/** Only our own page may answer. The number is of the question that this window showed, and the site is the one of that question. */
export function answered(m: { id?: unknown; yes?: unknown; always?: unknown }): void { if (open && m.id === open.id) open.done(m.yes === true, m.always === true); }
export const cancel = (): void => { if (open?.kind === "use") open.done(false, false); };

/** For the words that come from Hwee. Chrome cannot check them, and they must not look like something else. */
export const plain = (text: unknown) => String(text ?? "").replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 80) || "a session";
export async function askUse(who: unknown): Promise<"yes" | "no" | "busy"> {
  if (now.used) return "yes"; // every session has it already
  const answer = ask({ kind: "use", who: plain(who) });
  if (!answer) return "busy";
  if (!(await answer).yes) return "no";
  now = { ...now, used: true, sites: [...always], last: Date.now() }; await Promise.all([keep(), fence()]); tell("sites");
  return "yes";
}
/** Claude opens a site that you did not allow. Gives what Claude reads. */
export function askSite(url: string | undefined, who: string): string {
  const site = siteOf(url);
  if (!site) return "Only http and https addresses can open in the user's Chrome";
  if (isHome(url, homes)) return "This is the page of Hwee itself, where the user answers your requests. It is always closed for you in the user's Chrome, and the user cannot allow it. Do not try it in another way";
  const wait = `Ask with AskUserQuestion: the question "Allow ${site} in Chrome", with exactly the options Done and Skip this. Then try again`;
  if (now.refused.includes(site)) { wanted(url!); return `The user said no to ${site} in their Chrome. Do not ask for it again. The user can still allow it with the button of the Hwee extension`; }
  if (Date.now() < calm || open) { wanted(url!); return `${site} is not allowed in the user's Chrome. The user can allow it with the button of the Hwee extension. ${wait}`; }
  void ask({ kind: "site", site, who: plain(who) })!.then(async ({ yes, always }) => {
    if (yes) return allow(site, always);
    if (now.used) { now = { ...now, refused: [...now.refused, site] }; calm = Date.now() + CALM; await keep(); wanted(`https://${site}/`); }
  });
  return `${site} is not allowed yet in the user's Chrome. A window in that Chrome asks the user now. ${wait}`;
}
