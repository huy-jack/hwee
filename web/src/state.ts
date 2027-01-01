import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { needsYou } from "../../src/needs.ts";
import { fileName, store } from "./lib.ts";
import type { Log } from "./log.ts";
import type { Remark } from "./remarks.tsx";
import type { Speaking } from "./speak.tsx";
import type { Agenda, Awake, Cleared, News, Gallery, Halted, Health, Item, Label, Meter, Moves, Pending, Platform, Pr, Profile, Results, Session, SessionFiles, Settings, ShownProfile, StartWith, TicketLook, Todo, UpdateNow, Work } from "./types.ts";

/** A file you added to a message. `data` is a photo inside the message, `path` is a file that was sent before it. */
export type Attached = { id: number; name: string; busy: boolean; photo: boolean; data?: string; thumb?: string; path?: string };
/** The session on the screen. */
export type View = {
  /** New for each opening, so a late answer for an older one is not used. */ key: number;
  /** New for each snapshot: the conversation is then drawn from the start. */ visit: number;
  id: string; session: Session | null; lost: boolean; /** When you last answered or wrote here, in this visit. 0: not yet. */ answered: number;
  mode: string; model: string; effort: string;
  halted: Halted; pending: Pending[]; work: Work[]; todos: Todo[]; meter: Meter | null;
  /** What you may want to write next. Empty: no idea. */ suggestion: string;
  log: Log; partial: string;
  /** Until when you read this session here. */ readTo: number; /** The first block that came after that. 0: none. */ firstNew: number;
  /** What is before the conversation on the screen. Null: nothing, or not asked yet. */ past: Past | null;
  /** Changed files. Undefined: not asked yet. Null: none. */ sum: { files: number; plus: number; minus: number } | null | undefined;
  /** The branch of its folder. Empty: not known. */ branch: string;
  prs: Pr[] | null;
  /** The ticket it works on. Undefined: not asked yet. Null: the server did not say. */ ticket: TicketLook | null | undefined;
  /** What it made. Undefined: not asked yet. Null: the server did not say. */ results: Results | null | undefined;
  /** Its pictures, videos and sound. Undefined: not asked yet. Null: the server did not say. */ gallery: Gallery | null | undefined;
  /** Its files, and which name in a text means which one. Undefined: not asked yet. Null: the server did not say. */ files: SessionFiles | null | undefined;
  /** Comments on changed lines that are not sent yet. */ remarks: Remark[];
 
  /** The message that you change now: its uuid, or empty. */ edit: string; /** The session service can do that. An older one goes on through an update. */ edits: boolean;
  /** It goes to another profile, or came from one. */ move: Moves;
};
/** `before` is the place in the saved file. `head`: items on the screen from before that place, so they are not shown twice. */
export type Past = { before: string; head: Item[] };
type Shown = { key: number; body: ReactNode };
type Act = { label: string; fn: () => void };
/** A row of the to-do list that Start took. `say` goes before your message. */
export type Begin = { key: string; title: string; say: string; folder: string };
export type State = {
  /** "" until the first answer of the server. */ profile: Profile; profiles: ShownProfile[]; sessions: Session[]; pins: string[]; /** Your label on a session, by its id. */ labels: Record<string, Label>; /** The row whose card is open. */ recall: string; /** By the id from before a /clear. */ cleared: Record<string, Cleared>; /** The ones that go to another profile, or came from one. */ moves: Record<string, Moves>; /** How many wait for you, by profile, as the notifications count them. Only for the number on the icon: the list shows one profile. */ waiting: Record<Profile, number>; /** The session service can do that. An older one goes on through an update. */ carries: boolean; tells: string[]; listErrors: string[]; listLoaded: boolean; settings: Settings;
  /** When this device last read each session. */ seen: Record<string, number>;
  /** The row chosen with the arrow keys. */ picked: string;
  search: string; searchOpen: boolean;
  /** The session you answer from the list. */ reply: Session | null;
  login: boolean; /** The card that offers a passkey. */ offer: boolean; /** The secret of a link that was opened here. "": none. */ invite: string; /** The link is for a device of your own, not for another person. */ own: boolean; /** The next step of a new phone, after its login. */ setup: "home" | "bell" | ""; view: View | null;
  /** The box for a new session. It stays while you look at a session, with its text and files. */ home: { id: number; key: string; profile: Profile; start: StartWith; known: string[] } | null; homeVisit: number; homeOpen: boolean; /** On a phone: a button to hold in the place of an empty message box. */ talks: boolean;
  /** The settings page. `key` is "" on the list of its sections, which only a phone shows alone. */ setPage: { key: string; profile: Profile } | null;
  dialog: Shown | null; /** Beside the conversation. `kind` "side" is the narrow right sidebar. `back`: this view came from there and goes back there; its value is the row that opened it. `still`: it came by itself, so nothing slides. */ review: (Shown & { kind: string; back?: string; still?: boolean }) | null;
  /** The session whose browser you control here. "": none. */ drives: string;
  /** A picture, large, on top of everything. */ viewer: Shown | null;
  /** `action`: a button in the notice, such as Undo. */ toast: { text: string; shown: boolean; action?: Act };
  /** The to-do list of this profile. Null: the server has none, so the page shows nothing of it. */ agenda: Agenda | null; /** The tasks that you opened in the Tasks view of this profile, on this device. */ openTasks: string[]; /** The row that the next new session is for. */ begin: Begin | null; /** What the start page shows, on this device: the rows of the to-do list with their sessions under them, or the sessions alone. */ tab: "tasks" | "sessions";
  /** What is new since the last update. Undefined: not asked yet. It is set once, with the first list, so the card never comes while you do something. */ news: News | null | undefined;
  /** The answer whose summary you hear now. */ speaking: Speaking | null;
  /** By profile. Undefined: not asked yet. */ saved: Partial<Record<Profile, string[]>>;
  installed: boolean;
  /** The hint for somebody new that comes next. "": none. */ steps: "start" | "ask" | ""; /** Of the guide and the hints. */ lang: "vi" | "en";
  /** If the computer really stays awake now. Null: not known yet. */ awake: Awake | null;
  /** Memory and disk of the server. Null: nothing measures them. */ health: Health | null; /** New versions of Hwee. Null: not known. */ update: UpdateNow | null; /** False on a Linux without python3: there are no numbers, so the page shows nothing about them. */ measures: boolean; /** False on a Mac, and on a Linux without systemd: a session has no memory limit. */ limits: boolean; /** What runs a command of yours on Windows. Empty: the computer has another system. */ windows: "" | "bash" | "powershell";
};

const NO_START: StartWith = { folder: "", model: "", effort: "", mode: "", worktree: false };
let seen = {};
/** Who started a session on this device before the hints were there needs none. */
function nextHint(): State["steps"] {
  const kept = store.get("firststeps", ""); if (kept) return kept === "start" || kept === "ask" ? kept : "";
  try { return Object.keys(localStorage).some((k) => k.startsWith("cwd:")) ? "" : "start"; } catch { return ""; /* it could not remember that you closed it */ }
}
const kept = store.get("helplang", "");
/** The open tasks of a profile stay open after a reload. Each profile has its own, because the keys of your own rows can be the same in two profiles. */
const OPEN_MAX = 50, openKey = (p: Profile) => `opentasks ${p}`;
export function openOf(p: Profile): string[] { try { const saved = JSON.parse(store.get(openKey(p), "[]")); return Array.isArray(saved) ? saved.filter((k): k is string => typeof k === "string").slice(-OPEN_MAX) : []; } catch { return []; } }
/** The one way to open or shut tasks. A key whose row is gone is dropped, but only while the list has rows: a service that does not answer keeps them. `kept`: a key to keep also before its row comes. */
export function keepOpen(keys: string[], kept = "") {
  const rows = state.agenda?.rows ?? [], known = new Set(rows.map((r) => r.key)), next = [...new Set(keys)].filter((k) => !rows.length || known.has(k) || k === kept).slice(-OPEN_MAX);
  store.set(openKey(state.profile), JSON.stringify(next)); set({ openTasks: next });
}
try { seen = JSON.parse(store.get("seen", "{}")); } catch { /* start again */ }
let state: State = {
  profile: store.get("profile", ""), profiles: [], sessions: [], pins: [], labels: {}, recall: "", cleared: {}, moves: {}, waiting: {}, carries: false, tells: [], listErrors: [], listLoaded: false,
  settings: { start: {}, run: "risky", steps: "folded", warnAt: 80, quiet: null, reopen: true, idleHours: 0, days: 14, sessionMemory: 6, guard: true, voice: "v3", awake: false, updates: "tell" },
  seen, picked: "", search: "", searchOpen: false, reply: null, login: false, offer: false, invite: "", own: false, setup: "", view: null, home: null, homeVisit: 0, homeOpen: false, talks: store.get("phonebox", "talk") === "talk", setPage: null, dialog: null, review: null, drives: "", viewer: null, toast: { text: "", shown: false }, agenda: null, openTasks: openOf(store.get("profile", "")), begin: null, news: undefined, tab: store.get("homeview", "tasks") === "sessions" ? "sessions" : "tasks", speaking: null, saved: {}, installed: true, steps: nextHint(), awake: null, lang: kept === "vi" || kept === "en" ? kept : /^vi\b/i.test(navigator.language) ? "vi" : "en", health: null, update: null, measures: true, limits: true, windows: "",
};
const listeners = new Set<() => void>();
export const get = () => state;
export function set(patch: Partial<State>) { state = { ...state, ...patch }; for (const l of [...listeners]) l(); }
/** Draws before it returns, for code that then moves the focus or the scroll position. */
export const setNow = (patch: Partial<State>) => flushSync(() => set(patch));
export const withView = (patch: Partial<View>): Partial<State> => (state.view ? { view: { ...state.view, ...patch } } : {});
export const setView = (patch: Partial<View>) => set(withView(patch));
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** `pick` must give the same object as long as nothing changed. */
export const useApp = <T,>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state));
/** For what is on the screen only while a session is open. */
export const useView = <T,>(pick: (v: View) => T): T => useApp((s) => (s.view ? pick(s.view) : undefined)) as T;
let last = 0;
export const newKey = () => ++last;
export const isCurrent = (v: View) => state.view?.key === v.key;
export const startWith = (p: Profile): StartWith => state.settings.start[p] ?? NO_START;
export const isProfile = (p: string): boolean => state.profiles.some((x) => x.id === p);
/** The name that you gave it. */
export const nameOf = (p: Profile): string => state.profiles.find((x) => x.id === p)?.name ?? p;

let timer: ReturnType<typeof setTimeout>;
export function toast(text: string, action?: Act) {
  set({ toast: { text, shown: true, action } });
  clearTimeout(timer); timer = setTimeout(hideToast, 5000);
}
export const hideToast = () => set({ toast: { ...state.toast, shown: false } });

/* What this device has read. Everything from before its first visit counts as read. */
const since = Number(store.get("seen:since", "")) || Date.now();
store.set("seen:since", String(since));
export const lastSeen = (s: { id: string }) => Math.max(since, state.seen[s.id] ?? 0);
export const isOpen = (s: { id: string }) => state.view?.id === s.id;
// The live time and the saved time of one answer can differ a little.
export const isNew = (s: Session) => (s.status === "idle" || s.status === "stopped") && s.answeredAt > lastSeen(s) + 5000;
export function markSeen() {
  const s = document.hidden ? null : state.sessions.find(isOpen);
  if (s) sawUntil(s.id, s.answeredAt);
}
export function sawUntil(id: string, at: number) {
  if (!(at > lastSeen({ id }))) return;
  const seen = Object.fromEntries(Object.entries({ ...state.seen, [id]: at }).filter(([, t]) => t > Date.now() - 30 * 86_400_000));
  store.set("seen", JSON.stringify(seen)); set({ seen });
}
export const isPinned = (id: string) => state.pins.includes(id);
/** The part of a conversation from before a /clear, as long as the part after it is in the list too and you did not go on in the old one. */
export function isOldPart(s: Session): boolean {
  const cut = state.cleared[s.id], been = new Set([s.id]);
  if (!cut || s.status !== "stopped" || isPinned(s.id) || s.answeredAt > cut.at + 5000) return false;
  let to = cut.to;
  while (state.cleared[to] && !been.has(to)) { been.add(to); to = state.cleared[to].to; }
  return !been.has(to) && state.sessions.some((x) => x.id === to);
}
/** The ones that need you, the oldest first. */
export { needsYou };
/** Claude works, or something of it still runs in the background and wakes it up. What needs you comes first. */
export const isWorking = (s: Session) => s.status === "busy" || (s.status === "idle" && Boolean(s.runs?.length) && !s.stop && !needsYou(s));
export const needing = (sessions: Session[]) => sessions.filter(needsYou).sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id));
/** Where you go from here: the first other one that needs you. One that is open in another program comes last, because you cannot answer it here. */
export function nextNeed(s: State): Session | undefined { const all = needing(s.sessions).filter((x) => x.id !== s.view?.id); return all.find((x) => x.control !== "view") ?? all[0]; }
/** What the list knows about a pull request before its platform answers. */
export type Pull = { on: Platform; number: number; repo?: string };
export const pullsIn = (s: Session): Pull[] => [...s.prs.map((number) => ({ on: "github" as const, number })), ...(s.pulls ?? [])];
/** The open session: the list is asked more often than the session itself. */
export const listed = (v: View): Session => state.sessions.find((s) => s.id === v.id) ?? v.session!;
export const isSame = (a: Pull, b: Pull) => a.on === b.on && a.number === b.number && (!a.repo || !b.repo || a.repo === b.repo);
/** The pull requests of the open session. Hwee finds some of Bitbucket only when it asks: the session sent a branch, and somebody made the pull request later. */
export const pullsOf = (v: View): Pull[] => { const known = pullsIn(listed(v)); return [...known, ...(v.prs ?? []).filter((p) => p.on === "bitbucket" && !known.some((k) => isSame(k, p)))]; };

/** The folder most sessions use says nothing, so only another folder or a worktree is shown. */
export function place(cwd: string): string {
  const worktree = cwd.match(/\/(?:\.claude|\.local\/share\/hwee)\/worktrees\/([^/]+)/)?.[1];
  if (worktree) return worktree;
  const count = new Map<string, number>();
  for (const s of state.sessions) if (!s.cwd.includes("/worktrees/")) count.set(s.cwd, (count.get(s.cwd) ?? 0) + 1);
  const usual = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  return cwd === usual ? "" : fileName(cwd);
}

