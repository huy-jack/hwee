import { SESSION_MEMORY } from "./contain.ts";
import { CODEX_EFFORTS, MODES } from "./modes.ts";
import { isId, profileIds, type Profile } from "./profile.ts";
import { readState, writeState } from "./state.ts";
import { VOICE_KEYS, type Voice } from "./voices.ts";

/** Hours without notifications, in the time zone of the device that set them. They can go over midnight. */
export type Quiet = { from: string; to: string; zone: string };
/** What a new session starts with. "" is what the prompt box did before this setting: the last one used on the device. */
export type StartWith = { folder: string; model: string; effort: string; mode: string; worktree: boolean };
export type Settings = {
  start: Record<Profile, StartWith>;
  /** Which commands the Run button asks about first. */ run: "risky" | "always";
  steps: "folded" | "open";
  /** Percent of the 5-hour limit. 0 is off. */ warnAt: number;
  quiet: Quiet | null;
  reopen: boolean;
  /** Close a session that did nothing for so many hours. 0 is never. */ idleHours: number;
  /** How far back the list goes. */ days: number;
  /** GB for each session. 0 is no limit. */ sessionMemory: number;
  /** Ask, or refuse, before a session starts while the server is short of memory or disk. */ guard: boolean;
  /** The model that writes what you say. */ voice: Voice;
  /** The computer does not go to sleep by itself while Hwee runs, see awake.ts. */ awake: boolean;
  /** New versions of Hwee: do not look, say it, or install it by itself. */ updates: "off" | "tell" | "auto";
};
export const PLAIN: StartWith = { folder: "", model: "", effort: "", mode: "", worktree: false };
export const FIRST: Settings = { start: {}, run: "risky", steps: "folded", warnAt: 80, quiet: null, reopen: true, idleHours: 0, days: 14, sessionMemory: 6, guard: true, voice: "v3", awake: false, updates: "tell" };

const one = (...all: unknown[]) => (v: unknown) => all.includes(v), yesNo = one(true, false);
const isTime = (v: unknown) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isZone = (v: unknown) => { try { return typeof v === "string" && Boolean(new Intl.DateTimeFormat("en", { timeZone: v })); } catch { return false; } };
/** The server checks the folder itself: it has to exist. */
const START: Record<keyof StartWith, (v: unknown) => boolean> = {
  folder: (v) => typeof v === "string" && v.length <= 1_000, model: (v) => typeof v === "string" && /^[\w.:[\]-]{0,80}$/.test(v),
  effort: one("", ...CODEX_EFFORTS), mode: one("", ...MODES), worktree: yesNo,
};
const RULES: Record<Exclude<keyof Settings, "start">, (v: any) => boolean> = {
  run: one("risky", "always"), steps: one("folded", "open"), warnAt: one(0, 70, 80, 90), reopen: yesNo, idleHours: one(0, 2, 6, 12, 24), days: one(3, 7, 14, 30), sessionMemory: one(...SESSION_MEMORY), guard: yesNo, voice: one(...VOICE_KEYS), awake: yesNo, updates: one("off", "tell", "auto"),
  quiet: (v) => v === null || (typeof v === "object" && isTime(v.from) && isTime(v.to) && v.from !== v.to && isZone(v.zone)),
};

const FILE = "settings.json";
/** A value that this version does not know becomes the first one again. */
function clean(saved: Record<string, any>): Settings {
  const out = structuredClone(FIRST) as Record<string, any>;
  for (const [key, ok] of Object.entries(RULES)) if (key in saved && ok(saved[key])) out[key] = saved[key];
  // Also for a profile that is not there now: it can come back.
  for (const p of Object.keys(saved.start ?? {}).filter(isId)) { out.start[p] = { ...PLAIN }; for (const [key, ok] of Object.entries(START)) { const v = saved.start[p]?.[key]; if (v !== undefined && ok(v)) out.start[p][key] = v; } }
  return out as Settings;
}
let now = clean(readState<Record<string, any>>(FILE, {}));
/** With an entry for each profile there is. */
export const settings = (): Settings => ({ ...now, start: Object.fromEntries(profileIds().map((p) => [p, now.start[p] ?? PLAIN])) });
/** One change at a time, so two devices do not undo each other. Null when the value is not allowed. */
export function change(key: unknown, value: unknown, profile?: Profile): Settings | null {
  if (typeof key !== "string") return null;
  if (profile) {
    if (!Object.hasOwn(START, key) || !START[key as keyof StartWith](value)) return null;
    now = { ...now, start: { ...now.start, [profile]: { ...PLAIN, ...now.start[profile], [key]: value } } };
  } else {
    if (!Object.hasOwn(RULES, key) || !RULES[key as keyof typeof RULES](value)) return null;
    now = { ...now, [key]: key === "quiet" && value ? { from: (value as Quiet).from, to: (value as Quiet).to, zone: (value as Quiet).zone } : value };
  }
  writeState(FILE, now);
  return settings();
}

export function isQuiet(q: Quiet | null, at = new Date()): boolean {
  if (!q) return false;
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: q.zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return q.from < q.to ? time >= q.from && time < q.to : time >= q.from || time < q.to;
}
