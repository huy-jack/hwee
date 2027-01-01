import { dialog, isLogin, store, viewer } from "./lib.ts";
import { showLogin } from "./route.ts";
import { askAnyway, tellFull } from "./server.tsx";
import { get, isPinned, keepOpen, markSeen, openOf, set, setView, toast, type Attached, type State, type View } from "./state.ts";
import type { AgendaRow } from "./types.ts";
import type { Catalog, Folder, Label, Profile, Session, Settings } from "./types.ts";

/** You said no to a question, so nothing is wrong and your text stays. */
class Kept extends Error {}
/** A restart of Hwee takes a second. */
const unanswered = (e: Error) => { throw e.name === "AbortError" ? e : Object.assign(new Error("Hwee does not answer. Try again in a few seconds."), { lost: true }); };
const refused = (status: number, data: { error?: string }) => Object.assign(new Error(data.error?.replace("in the dashboard", "in Hwee") /* the session service has the old name until its next update */ || `Server error ${status}`), { status });
/** `key`: see send.ts. */
export async function call<T = any>(path: string, body?: object | null, signal?: AbortSignal, key?: string): Promise<T> {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json", ...(key && { "idempotency-key": key }) }, body: JSON.stringify(body), signal } : { signal }).catch(unanswered);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") { showLogin(); throw new Error("Log in first."); }
  if (data.full && body) { // the server is short of memory or disk, so it asks before it starts a session, or refuses
    if (res.status !== 428) tellFull(data.error);
    else if (await askAnyway(data.error)) return call(`${path}?anyway=1`, body, signal, key);
    throw new Kept("Not started.");
  }
  if (!res.ok) throw refused(res.status, data);
  return data;
}
/** The bytes of a file from `from` to before `to`. An error has the `status` of the answer, or `lost` when there was none. The browser keeps nothing of it. */
export async function readPart(path: string, from: number, to: number, signal: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(path, { headers: { range: `bytes=${from}-${to - 1}` }, cache: "no-store", signal }).catch(unanswered);
  if (res.status === 401) showLogin();
  if (res.status !== 206) throw refused(res.status, await res.json().catch(() => ({})));
  const bytes = new Uint8Array(await res.arrayBuffer().catch(unanswered));
  return bytes.length === to - from ? bytes : unanswered(new Error("It ended too early."));
}
/** Shows an error as a notice. The button cannot be pressed again while it waits, and Enter or your voice cannot do its work a second time either. */
export async function attempt<T>(button: { disabled: boolean } | null | undefined, fn: () => Promise<T>): Promise<T | undefined> {
  if (button?.disabled) return undefined;
  if (button) button.disabled = true;
  try { return await fn(); } catch (e) { if (!(e instanceof Kept)) toast((e as Error).message); } finally { if (button) button.disabled = false; }
}
export const message = (e: unknown) => (e as Error).message;

/* ---------- the list ---------- */
/** Settings that this device still saves: the list does not bring the old ones back then. */
let saving = 0;
/** Changes of the to-do list that this device still saves. */
let changing = 0;
/** The number in the name of the tab has to be right while you are somewhere else, but each look costs the server some work. */
const HIDDEN = 30_000;
let looked = 0;
export async function refreshList() {
  if (isLogin() || (document.hidden && Date.now() - looked < HIDDEN)) return;
  looked = Date.now();
  const asked = get().profile;
  try {
    const data = await call<Pick<State, "profile" | "profiles" | "sessions" | "pins" | "cleared" | "tells" | "settings" | "health" | "update" | "measures" | "limits" | "windows"> & Partial<Pick<State, "moves" | "carries" | "labels" | "waiting" | "agenda" | "news" | "awake">> & { errors: string[] }>(`/api/sessions?profile=${asked}`);
    if (asked !== get().profile) return; // switched while this was loading
    if (data.profile !== asked) { store.set("profile", data.profile); set({ openTasks: openOf(data.profile) }); } // a new device, or this profile was removed
    const { settings, profiles, setPage, update, agenda, news } = get(), next = data.settings && !saving && JSON.stringify(data.settings) !== JSON.stringify(settings) ? data.settings : settings;
    set({ profile: data.profile, profiles: JSON.stringify(data.profiles) === JSON.stringify(profiles) ? profiles : data.profiles, sessions: data.sessions, pins: data.pins, labels: data.labels ?? {}, cleared: data.cleared, moves: data.moves ?? {}, carries: data.carries === true, tells: data.tells, waiting: data.waiting ?? {}, listErrors: data.errors, listLoaded: true, settings: next, health: data.health ?? null, awake: data.awake ?? null, update: JSON.stringify(data.update) === JSON.stringify(update) ? update : data.update ?? null, measures: data.measures, limits: data.limits, windows: data.windows ?? "", agenda: changing || JSON.stringify(data.agenda ?? null) === JSON.stringify(agenda) ? agenda : data.agenda ?? null, news: news === undefined ? data.news ?? null : news });
    if (setPage && !data.profiles.some((p) => p.id === setPage.profile)) set({ setPage: { ...setPage, profile: data.profile } });
    markSeen();
  } catch (e) { if (asked === get().profile && !isLogin()) set({ listErrors: [`No connection to the computer: ${message(e)}`] }); }
}
/** The whole page shows one profile. Each device remembers its own choice. */
export function switchProfile(p: Profile) {
  if (p === get().profile) return;
  store.set("profile", p);
  set({ profile: p, sessions: [], pins: [], labels: {}, cleared: {}, moves: {}, listErrors: [], listLoaded: false, agenda: null, openTasks: openOf(p), begin: null });
  void refreshList();
}
/** Shows at once, and goes back when the server did not save it. */
export async function setPin(s: Session, on: boolean) {
  const was = get().pins;
  set({ pins: on ? [...was, s.id] : was.filter((x) => x !== s.id) });
  try { await call(`/api/sessions/${s.id}/pin`, { profile: s.profile, on }); toast(on ? "Pinned. It stays at the top of the list." : "No longer pinned."); } catch (e) { set({ pins: was }); toast(message(e)); }
}
/** Shows at once, and goes back when the server did not save it. Null takes it away. */
export async function setLabel(s: { id: string }, label: Label | null) {
  const put = (to: Label | null | undefined) => { const { [s.id]: _, ...others } = get().labels; set({ labels: to ? { ...others, [s.id]: to } : others }); }, was = get().labels[s.id];
  put(label);
  try { await call(`/api/sessions/${s.id}/label`, label ?? { text: "" }); } catch (e) { put(was); throw e; }
}

/* ---------- the to-do list ---------- */
/** One change of the list of this profile. `now` shows it at once, and it goes back when the server did not save it. False: not saved. */
async function changeAgenda(path: string, body: object, now?: (rows: AgendaRow[]) => AgendaRow[], then?: (answer: any) => void): Promise<boolean> {
  const was = get().agenda, profile = get().profile;
  if (was && now) set({ agenda: { ...was, rows: now(was.rows) } });
  changing++;
  try { const answer = await call(`/api/agenda/${path}`, { profile, ...body }); then?.(answer); return true; } catch (e) { if (now && get().profile === profile) set({ agenda: was }); toast(message(e)); return false; } finally { changing--; void refreshList(); }
}
/** With `session`: a new row for that session, and the session goes under it. */
/** A task that gets a session opens, so that the session stays in sight. */
export const openTask = (key: string) => { if (key && !get().openTasks.includes(key)) keepOpen([...get().openTasks, key], key); };
export const addRow = (text: string, session?: string) => changeAgenda("add", session ? { text, session } : { text }, undefined, (answer) => { if (session && answer?.key) openTask(answer.key); });
/** You put the session under this row. "": under no row. The page shows it there at once. */
export const attachSession = (session: string, key: string) => { openTask(key); return changeAgenda("attach", { session, key }, (rows) => rows.map((r) => {
  const others = (r.sessions ?? []).filter((x) => x.id !== session), s = get().sessions.find((x) => x.id === session);
  return { ...r, sessions: r.key === key && s ? [{ id: s.id, profile: s.profile, closed: s.status === "stopped" }, ...others] : others };
})); };
/** Only your own rows. The notice has Undo for 5 seconds. */
export async function removeRow(row: AgendaRow) { if (await changeAgenda("remove", { id: row.key.slice(4) }, (rows) => rows.filter((r) => r.key !== row.key))) toast("Removed from the list.", { label: "Undo", fn: () => void changeAgenda("undo", {}) }); }
export const putFirst = (row: AgendaRow, on: boolean) => changeAgenda("first", { key: row.key, on }, (rows) => rows.map((r) => (r.key === row.key ? { ...r, first: on } : r)));
/** Your priority for a row: 0 none to 4 urgent. null: the one of its ticket or label again, which the next list brings. */
export const setPriority = (row: AgendaRow, level: number | null) => changeAgenda("level", { key: row.key, level }, level === null ? undefined : (rows) => rows.map((r) => (r.key === row.key ? { ...r, level, priority: ["", "Low", "Medium", "High", "Urgent"][level], from: "you" as const } : r)));
/** Whether the pull requests and issues of this owner on GitHub show in this profile. null: where its sessions are. */
export const pickOwner = (owner: string, here: boolean | null) => changeAgenda("owner", { owner, here });
/** Start made this session for the row. */
export const linkRow = (key: string, session: string) => changeAgenda("link", { key, session });
export const lookRows = () => changeAgenda("look", {});
/** You pressed a button of the card about what is new. It leaves at once, and the server keeps that for every device. When that fails, the card comes back with the next start of the page. */
export async function sawNews(ids: string[]) {
  const { news } = get(), items = news?.items.filter((i) => !ids.includes(i.id)) ?? [];
  set({ news: news && items.length ? { ...news, items } : null });
  try { await call("/api/news/seen", { ids }); } catch (e) { toast(message(e)); }
}
/** On or off in one profile, for every device. Off: Hwee reads nothing for it, and keeps your own rows. */
export async function showAgenda(p: Profile, on: boolean) {
  const { agenda, profile } = get();
  if (agenda && p === profile) set({ agenda: { ...agenda, on } });
  changing++;
  try { await call("/api/agenda/show", { profile: p, on }); } catch (e) { toast(message(e)); } finally { changing--; await refreshList(); }
}
/** Claude has your answer. The list must know it at once: the way to the next session comes from it. */
export function answeredIn(id: string) { if (get().view?.id === id) setView({ answered: Date.now() }); void refreshList(); }
export const togglePin = (s: Session) => setPin(s, !isPinned(s.id));

/** Shows at once. When the server did not save it, the next look at the list brings the old value back. */
export async function saveSetting(key: string, value: unknown, p?: Profile) {
  const { settings } = get();
  set({ settings: (p ? { ...settings, start: { ...settings.start, [p]: { ...settings.start[p], [key]: value } } } : { ...settings, [key]: value }) as Settings });
  saving++;
  try { await call("/api/settings", { key, value, ...(p ? { profile: p } : {}) }); } catch (e) { toast(message(e)); }
  saving--;
  await refreshList();
}

/* ---------- skills, commands and models for a folder ---------- */
const catalogs = new Map<string, Promise<Catalog>>();
export function clearCatalogs() { catalogs.clear(); }
export function getCatalog(cwd: string, of: Profile = get().profile): Promise<Catalog> {
  const key = `${of}:${cwd}`;
  let p = catalogs.get(key);
  if (!p) {
    p = call<Catalog>(`/api/catalog?profile=${of}&cwd=${encodeURIComponent(cwd)}`);
    catalogs.set(key, p);
    p.catch(() => catalogs.delete(key));
  }
  return p;
}
export async function loadSaved(p: Profile) {
  const put = (list: string[] | undefined) => set({ saved: { ...get().saved, [p]: list } });
  if (get().saved[p]) return;
  put([]);
  try { put((await call(`/api/prompts?profile=${p}`)).prompts); } catch { put(undefined); }
}

/** A file that you sent is deleted after some time. When nobody can say it, it is there. */
export const exists = (path: string) => call<{ found: boolean | null }>(`/api/exists?cwd=~&name=${encodeURIComponent(path)}`).then((r) => r.found !== false, () => true);

/** `sum` is the number on the button. Null: nothing changed. */
export async function readChanges(v: View): Promise<{ folders: Folder[]; sum: View["sum"]; branch: string }> {
  const { folders } = await call<{ folders: Folder[] }>(`/api/sessions/${v.id}/changes?profile=${v.session!.profile}`);
  const f = folders.find((x) => x.branchFiles.length || x.mine.length), own = !f?.branchFiles.length, files = f ? (own ? f.mine : f.branchFiles) : [], add = (k: "plus" | "minus") => files.reduce((n, x) => n + x[k], 0);
  return { folders, branch: folders.find((x) => x.path === v.session!.cwd)?.branch ?? "", sum: f ? { files: files.length + (own ? f.mineMore : f.more), plus: add("plus"), minus: add("minus") } : null };
}

/* ---------- photos and files ---------- */
export const MAX_PHOTOS = 5;
export const isPhoto = (file: File) => /^image\/(?!svg)/.test(file.type);
function shrink(bitmap: ImageBitmap, side: number, quality: number) {
  const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(bitmap.width * k)), height: Math.max(1, Math.round(bitmap.height * k)) });
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // JPEG has no transparency
  g.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}
async function readPhoto(file: File) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error(`This browser cannot read ${file.name || "that file"} as a photo.`); }
  let data = "";
  for (const [side, quality] of [[2000, .88], [2000, .7], [1400, .7]]) { data = shrink(bitmap, side, quality); if (data.length < 2_000_000) break; }
  const thumb = shrink(bitmap, 240, .7);
  bitmap.close();
  return { data: data.slice(data.indexOf(",") + 1), thumb };
}
async function upload(file: File) {
  const res = await fetch(`/api/files?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Could not send ${file.name}.`);
  return { path: data.path as string };
}
/** A photo goes inside the message. Any other file is saved on the server, and the message names its path. */
export async function attachment(file: File): Promise<Partial<Attached>> {
  if (!file.size) throw new Error(`${file.name} is empty, or it is a folder.`);
  if (isPhoto(file)) try { return await readPhoto(file); } catch { /* this browser cannot show it, so it goes as a file */ }
  return upload(file);
}
/** What the server gets: your text, then one path per file. */
export function outgoing(text: string, files: Attached[]) {
  if (files.some((f) => f.busy)) throw new Error("A file is still loading. Try again in a moment.");
  return { text: [text.trim(), ...files.filter((f) => f.path).map((f) => `@"${f.path}"`)].filter(Boolean).join("\n"), photos: files.filter((f) => f.data).map(({ data, thumb }) => ({ data, thumb })) };
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not on the http address: use the old way */ }
  const t = Object.assign(document.createElement("textarea"), { value: text, readOnly: true, className: "offscreen" }), was = document.activeElement as HTMLElement | null;
  (viewer().open ? viewer() : dialog().open ? dialog() : document.body).append(t); // an open window blocks everything outside it
  t.select();
  const done = document.execCommand("copy");
  t.remove(); was?.focus?.({ preventScroll: true });
  return done;
}
