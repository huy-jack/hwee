import { call, readChanges, refreshList } from "./api.ts";
import { giveBack } from "./prompt.tsx";
import { boxes } from "./boxes.ts";
import { goOnEditing, savedEdit } from "./edit.tsx";
import { isNear, keepPlace, toBottom, toFirstNew } from "./layout.tsx";
import { fine, isCovered, isLogin, store } from "./lib.ts";
import { addItem, delivered, emptyLog, endSteps, joinEarlier, shellEnded, shellSays, without } from "./log.ts";
import { isOpen, savedRemarks } from "./remarks.tsx";
import { get, isCurrent, lastSeen, newKey, sawUntil, setNow, setView, toast, withView, type View } from "./state.ts";
import { offerSide } from "./side.tsx";
import { speakNewest } from "./speak.tsx";
import { firstNew } from "./text.ts";
import { loadTicket } from "./ticket.tsx";
import type { Gallery, Item, NamedFile, StreamEvent, Pr, Results, SessionFiles } from "./types.ts";

/** The connection of the session on the screen: the server sends everything that happens in it. */
let source: EventSource | null = null, retry: ReturnType<typeof setTimeout>;
export function disconnect() { source?.close(); source = null; clearTimeout(retry); }
export function connect() {
  const v = get().view!;
  source?.close();
  const mine = (source = new EventSource(`/api/sessions/${v.id}/stream?profile=${get().profile}`));
  waiting = "";
  mine.onmessage = (m) => {
    if (!isCurrent(v) || source !== mine) return;
    const e: StreamEvent = JSON.parse(m.data);
    if (e.type === "delta") { if (!waiting) requestAnimationFrame(() => { if (isCurrent(v) && source === mine) drawText(); }); waiting += e.text; return; }
    if (e.type === "snapshot" || (e.type === "item" && e.item.kind === "text")) waiting = ""; // it has the whole text already
    else drawText();
    onEvent(e);
  };
  mine.onerror = lost;
  function lost() {
    if (!isCurrent(v)) return;
    mine.close();
    setView({ lost: true });
    clearTimeout(retry);
    retry = setTimeout(async () => {
      if (!isCurrent(v)) return;
      try {
        const { sessions } = await call<{ sessions: { id: string }[] }>(`/api/sessions?profile=${get().profile}`);
        if (!sessions.some((s) => s.id === v.id) && goBack()) return; // the restart ended its move
        connect();
      } catch { if (isCurrent(v) && !isLogin()) lost(); }
    }, 2000);
  }
}

/** A session that has just come from another profile is gone when it gets no answer there. Its first one is open again then. */
function goBack(): boolean {
  const { came } = get().view!.move;
  if (came?.state !== "starting") return false;
  location.replace(`#/s/${came.from.profile}/${came.from.id}`);
  return true;
}
/** Live text that is not on the screen yet. It comes in many small parts, and each drawing formats the whole answer again: so one drawing for each frame of the screen. */
let waiting = "";
function drawText() {
  if (!waiting) return;
  const text = waiting; waiting = "";
  follow({ partial: get().view!.partial + text });
}
/** Draws a change of the conversation. When you read the end of it, you stay at the end. */
function follow(patch: Partial<View>) {
  const near = isNear();
  setNow(withView(patch));
  if (near) toBottom();
}
function onEvent(e: Exclude<StreamEvent, { type: "delta" }>) {
  const v = get().view!, { log } = v;
  switch (e.type) {
    case "snapshot": {
      const had = boxes.session;
      setView({ session: e.session }); // the items below need its folder
      const goesOn = isNear() ? null : goOn(log, e.items);
      known = goesOn ? [...known, ...goesOn.fresh] : e.items;
      const next = settle(goesOn ? goesOn.log : e.items.reduce(addItem, emptyLog()), e.session.status), fresh = firstNew(next.blocks, v.readTo)?.key;
      setNow(withView({
        firstNew: fresh ?? (goesOn ? v.firstNew : 0),
        ...(goesOn ? {} : { visit: newKey(), past: null }), lost: false, edits: e.edits === true, move: e.move ?? {}, mode: e.mode ?? v.mode, model: e.model ?? "default", effort: e.effort ?? "", halted: e.halted ?? null, pending: e.pending, partial: e.partial, work: e.work, todos: e.todos, meter: e.meter ?? null, suggestion: e.suggestion ?? "",
        log: next,
      }));
      if (!had) { focusBox(); goOnEditing(); }
      offerSide(v); // before the place in the conversation is set, because it makes the lines shorter
      if (!goesOn) { if (fresh) toFirstNew(); else toBottom(true); void findPast(e.items); }
      saw(e.items);
      if (v.session?.status === "busy" && e.session.status === "idle") speakNewest(v, next); // it finished while the connection was away
      void loadSums(); warnUsage(); return;
    }
    case "item": {
      known.push(e.item); saw([e.item]);
      const next = addItem(log, e.item), last = next.blocks.at(-1);
      follow({ log: next, ...(e.item.kind === "user" ? { firstNew: 0 } : {}), ...(e.item.kind === "text" ? { partial: "" } : {}) });
      if (e.item.kind === "text" && last?.kind === "text" && last.page.sets.length) { clearTimeout(looks); looks = setTimeout(() => { if (isCurrent(v)) void loadGallery(); }, 600); }
      if (e.item.kind === "text" && /[./]/.test(e.item.text)) { clearTimeout(fileLooks); fileLooks = setTimeout(() => { if (isCurrent(v)) void loadSessionFiles(); }, 600); }
      return;
    }
    case "output": return follow({ log: shellSays(log, e.id, e.text) });
    case "shell": return follow({ log: shellEnded(log, e.id, e.output, e.failed) });
    case "work": lookFor(v, v.work.filter((w) => !e.work.some((x) => x.id === w.id)).map((w) => w.id)); return follow({ work: e.work });
    case "todos": return follow({ todos: e.todos });
    case "meter": setView({ meter: e.meter }); return warnUsage();
    case "suggestion": return setView({ suggestion: e.text });
    case "pending": return follow({ pending: e.pending }); // the end of the answer stays above the question
    case "status": {
      if (e.status === "idle" && v.session!.status === "busy") void loadSums();
      const session = { ...v.session!, status: e.status, title: e.title || v.session!.title, cwd: e.cwd || v.session!.cwd, ...("stop" in e ? { stop: e.stop ?? undefined } : {}) };
      const next = settle(log, e.status);
      setView({ session, halted: e.halted ?? null, log: next, ...(e.mode ? { mode: e.mode, model: e.model, effort: e.effort } : {}) });
      if (e.status === "idle" && v.session!.status === "busy") speakNewest(v, next);
      return void refreshList();
    }
    case "delivered": return setView({ log: delivered(log, e.uuid, e.mid) });
    case "takenback": known = known.filter((i) => i.kind !== "user" || i.uuid !== e.uuid); return setView({ log: without(log, e.uuid) });
    case "moved": return location.replace(`#/s/${get().profile}/${e.id}`);
    case "move": if (!e.move.came && goBack()) return; setView({ move: e.move }); return void refreshList();
    case "closed":
      if (v.halted?.codex && v.halted.unsent.length) giveBack(v, v.halted.unsent.map((text) => ({ text, photos: [] })));
      if (goBack()) return;
      connect(); return void refreshList();
  }
}
/** These are on the screen, and you look at it. */
function saw(items: Item[]) {
  const v = get().view!, at = Math.max(v.readTo, ...items.map((i) => (i.kind === "text" && i.at) || 0));
  if (document.hidden || at === v.readTo) return;
  setView({ readTo: at }); sawUntil(v.id, at);
}
/** The session just opened, so you can type at once. Not on a phone: there it would open the keyboard. Not when you are at work in another place. */
function focusBox() {
  const at = document.activeElement;
  if (fine() && !isCovered() && (!at || at === document.body || at.closest("#list, #compose"))) boxes.session?.text.focus({ preventScroll: true });
}
/** Claude does nothing now. The next tool call still joins the last steps. */
const settle = (log: View["log"], status: string) => (status === "idle" || status === "stopped" ? endSteps(log) : log);

/* ---------- a new connection while you read above the end ---------- */
/** Every item that came in for the conversation on the screen. */
let known: Item[] = [];
const idOf = (i: Item) => (i.kind === "tool" || i.kind === "result" || i.kind === "shell" ? i.id && `${i.kind} ${i.id}` : i.kind === "text" ? i.uuid : undefined);
const wordsOf = (i: Item) => (i.kind === "shell" ? i.command : i.kind === "tool" || i.kind === "result" ? i.id : i.text);
const same = (a: Item, b?: Item) => a.kind === b?.kind && wordsOf(a) === wordsOf(b);
/** Each look at another app makes a new connection. Then only what is new goes below what you read. Null: it does not fit, so all of it is drawn again. */
function goOn(log: View["log"], items: Item[]) {
  const at = known.findLastIndex(idOf), id = at < 0 ? "" : idOf(known[at]), there = items.findLastIndex((i) => idOf(i) === id), rest = known.slice(at + 1);
  if (at < 0 || there < 0 || !rest.every((r, n) => same(r, items[there + 1 + n]))) return null;
  for (const i of items) {
    if (i.kind === "shell" && i.id) log = i.running ? shellSays(log, i.id, i.output, true) : shellEnded(log, i.id, i.output, Boolean(i.failed));
    if (i.kind === "user" && i.uuid && !i.queued) log = delivered(log, i.uuid, i.mid);
  }
  const fresh = items.slice(there + 1 + rest.length);
  return { log: fresh.reduce(addItem, log), fresh };
}

/* ---------- what is before the conversation on the screen ---------- */
const askPast = <T,>(v: View, before: string, more = "") => call<T>(`/api/sessions/${v.id}/earlier?profile=${v.session!.profile}&before=${encodeURIComponent(before)}${more}`);
async function findPast(items: Item[]) {
  const v = get().view!, at = items.findIndex((i) => i.kind === "tool" || (i.kind === "text" && i.uuid)), first = items[at], before = first?.kind === "tool" ? first.id : first?.kind === "text" ? first.uuid! : "";
  if (!before) return;
  const { more } = await askPast<{ more: boolean }>(v, before, `&peek=${at}`).catch(() => ({ more: false }));
  if (more && isCurrent(v) && get().view!.visit === v.visit) keepPlace(() => setNow(withView({ past: { before, head: items.slice(0, at) } })));
}
export async function loadEarlier() {
  const v = get().view!, past = v.past!, { items, before } = await askPast<{ items: Item[]; before: string | null }>(v, past.before);
  if (!isCurrent(v) || get().view!.past !== past) return;
  const isResult = (i: Item) => i.kind === "result", rest = items.filter((i) => !isResult(i));
  for (const i of past.head.filter((i) => !isResult(i)).toReversed()) if (same(i, rest.at(-1))) rest.pop();
  const older = endSteps([...rest, ...items.filter(isResult)].reduce(addItem, emptyLog()));
  keepPlace(() => setNow(withView({ log: joinEarlier(older, get().view!.log), past: before ? { before, head: [] } : null })));
}

/** Loads the changed files on the screen again, when they are open. `waits`: they changed while you write a comment, and a new list would move the box away. */
export const review: { reload: (() => void) | null; waits: boolean } = { reload: null, waits: false };
/** The pull requests, for the buttons and for the panel. `take` gives what is new for the view: nothing when a later question had its answer first. */
let prsAsked = 0, prsCame = 0;
export async function askPrs(v: View, fresh = false) {
  const mine = ++prsAsked, { prs, more } = await call<{ prs: Pr[]; more: number }>(`/api/sessions/${v.id}/prs?profile=${v.session!.profile}${fresh ? "&fresh=1" : ""}`);
  return { prs, more, take: (): Partial<View> => (mine > prsCame ? ((prsCame = mine), { prs }) : {}) };
}
/** The numbers on the buttons: when a session opens, and each time Claude finishes. They come together, so the buttons move once. */
async function loadSums() {
  const v = get().view!, was = v.sum, results = loadResults(), ticket = loadTicket();
  // Nothing waits long for the pull requests: the first question to Bitbucket starts Claude Code, and that takes some seconds.
  const asks = askPrs(v).catch(() => null), [changes, pulls] = await Promise.all([readChanges(v).catch(() => null), Promise.race([asks, new Promise<undefined>((r) => setTimeout(r, 1500))])]);
  if (!isCurrent(v)) return;
  setView({ ...(changes && { sum: changes.sum, branch: changes.branch }), ...pulls?.take() });
  if (changes && was !== undefined && JSON.stringify(changes.sum) !== JSON.stringify(was) && get().review?.kind === "diff") { if (get().view!.remarks.some(isOpen)) review.waits = true; else review.reload?.(); }
  // Apart: the results wait for the list of files, and a slow disk must not keep the pull requests back.
  if (pulls === undefined) void asks.then((late) => { if (late && isCurrent(v)) setView(late.take()); });
  await Promise.all([results, ticket]); offerSide(v, true);
}
/** Claude Code writes down how work ended a moment after it ended: most of the time at once, sometimes after 2 seconds. So one more look when it is not there yet. */
function lookFor(v: View, ended: string[], again = true) {
  if (ended.length) setTimeout(async () => { if (!isCurrent(v)) return; await loadResults(); if (again && isCurrent(v) && ended.some((id) => !get().view!.results?.done.some((d) => d.id === id))) lookFor(v, ended, false); }, again ? 1500 : 5000);
}
/** What this session made. It comes from the saved conversation. */
export async function loadResults() {
  const v = get().view!, files = loadSessionFiles(); void loadGallery();
  const results = await call<Results>(`/api/sessions/${v.id}/results?profile=${v.session!.profile}`).catch(() => null);
  if (!isCurrent(v)) return;
  setView({ results: results ?? get().view!.results ?? null }); offerSide(v);
  await files; if (isCurrent(v)) offerSide(v); // a session with only files has something to show too
}
/** Its pictures. Claude Code saves an answer a moment after it is on the page, so there is one more look when the last one is not known yet. */
let looks: ReturnType<typeof setTimeout>;
export async function loadGallery(again = true) {
  clearTimeout(looks);
  const v = get().view!, found = await call<Gallery>(`/api/sessions/${v.id}/gallery?profile=${v.session!.profile}`).catch(() => null);
  if (!isCurrent(v)) return;
  const was = get().view!.gallery;
  if (found && JSON.stringify(found) !== JSON.stringify(was)) setView({ gallery: found }); else if (!found && !was) setView({ gallery: null });
  const last = get().view!.log.blocks.findLast((b) => b.kind === "text" && b.page.sets.length > 0);
  if (again && last?.kind === "text" && last.uuid && !found?.named[last.uuid]) looks = setTimeout(() => { if (isCurrent(v)) void loadGallery(false); }, 1500);
}
/** Its files. A new list keeps what is the same as before: only a text with other names, or with another file on a card, is drawn again, and that can be one of hundreds. */
let fileLooks: ReturnType<typeof setTimeout> | undefined, asked = 0, came = 0;
export async function loadSessionFiles(again = true): Promise<void> {
  clearTimeout(fileLooks); fileLooks = undefined;
  const v = get().view!, mine = ++asked, found = await call<SessionFiles>(`/api/sessions/${v.id}/files?profile=${v.session!.profile}`).catch(() => null);
  if (!isCurrent(v)) return;
  const was = get().view!.files;
  if (found && mine > came) { came = mine; setView({ files: { ...found, named: keepSame(was, found) } }); } else if (!found && !was) setView({ files: null }); // a slow disk can answer an older question last
  const last = get().view!.log.blocks.findLast((b) => b.kind === "text" && b.uuid);
  if (again && !fileLooks && mine === asked && last?.kind === "text" && found?.last !== last.uuid) fileLooks = setTimeout(() => { if (isCurrent(v)) void loadSessionFiles(false); }, 1500);
}
/** `at` does not count: it changes each time that Claude names the file again, and no card shows it. */
function keepSame(was: SessionFiles | null | undefined, now: SessionFiles): SessionFiles["named"] {
  if (!was) return now.named;
  const byId = (l: SessionFiles) => new Map(l.files.map((f) => [f.id, { ...f, at: 0 }])), before = byId(was), after = byId(now), said = (names: NamedFile[], files: typeof after) => JSON.stringify(names.map((n) => [n, n.card && files.get(n.ids[0])]));
  return Object.fromEntries(Object.entries(now.named).map(([uuid, names]) => [uuid, was.named[uuid] && said(was.named[uuid], before) === said(names, after) ? was.named[uuid] : names]));
}
/** Once for each 5-hour window on this device. Two answers about one window can differ by a moment. */
function warnUsage() {
  const { view, settings: { warnAt: at } } = get(), l = view!.meter?.fiveHour, key = `warned:${view!.session!.profile}${at === 80 ? "" : `:${at}`}`, until = Date.parse(l?.resets ?? "");
  if (!at || !l || !(l.used >= at) || !(until > Date.now()) || document.hidden || Math.abs(until - Number(store.get(key, "0"))) < 3_600_000) return;
  store.set(key, String(until));
  toast(`${Math.round(l.used)}% of the 5-hour limit is used. It resets at ${new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
}
export const say = (text: string) => { const { view, profile } = get(); return call(`/api/sessions/${view!.id}/message`, { profile, mode: view!.mode, text }); };
export function openView(id: string): Partial<ReturnType<typeof get>> {
  return { view: { key: newKey(), visit: 0, id, session: null, lost: false, answered: 0, mode: store.get("mode", "default"), model: "default", effort: "", halted: null, pending: [], work: [], todos: [], meter: null, suggestion: "", log: emptyLog(), partial: "", readTo: lastSeen({ id }), firstNew: 0, past: null, sum: undefined, branch: "", prs: null, ticket: undefined, results: undefined, gallery: undefined, files: undefined, remarks: savedRemarks(id), edit: savedEdit(id), edits: false, move: {} } };
}
