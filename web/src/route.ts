import { connect, disconnect, openView } from "./live.ts";
import { refreshList, switchProfile } from "./api.ts";
import { boxes } from "./boxes.ts";
import { filesOf, loadFiles } from "./kept.ts";
import { closeReview, placePage } from "./layout.tsx";
import { arrived } from "./motion.ts";
import { dialog, fine, isCovered, isLogin, shortPath, store, viewer } from "./lib.ts";
import { serverPanel } from "./server.tsx";
import { get, hideToast, isProfile, markSeen, newKey, set, setNow, startWith } from "./state.ts";
import type { Profile } from "./types.ts";

/** Where "Close" of the settings goes. */
export let lastPage = "#/";
function closeView() {
  viewer().close(); dialog().close(); closeReview(); disconnect();
  return { dialog: null, view: null };
}
/** An invite link, or the code for a device of your own. There is no login, so nothing is asked from the server. The secret leaves the address at once: it must not stay in the history. */
function takeInvite(): boolean {
  const [, kind, invite] = location.hash.match(/^#\/(invite|phone)\/(\w+)/) ?? [];
  if (!invite) return false;
  history.replaceState(null, "", "#/"); set({ invite, own: kind === "phone", setup: "" }); showLogin();
  return true;
}
export function route() {
  if (takeInvite() || isLogin()) return;
  const [, page, ...rest] = location.hash.split("/"), id = rest.pop() ?? "", inSession = page === "s", inSettings = page === "settings";
  if (inSession && isProfile(rest[0])) switchProfile(rest[0]); // a link opens in its own profile
  hideToast(); arrived();
  const closed = closeView(), { profile, setPage } = get();
  if (!inSettings) lastPage = inSession ? location.hash : "#/";
  document.body.classList.toggle("detail", inSession || inSettings); document.body.classList.toggle("onset", inSettings); placePage();
  setNow({ ...closed, reply: null, setPage: inSettings ? { key: id, profile: setPage?.profile ?? profile } : null, ...(inSession ? { picked: id, ...openView(id) } : inSettings ? {} : openHome()) });
  markSeen();
  if (inSession) connect();
  if (!inSession && !inSettings) { showPicked(); focusHome(); }
  if (page === "server") { history.replaceState(null, "", "#/"); if (get().measures) serverPanel(); } // from a notification
}
export function showLogin() {
  const closed = closeView();
  document.body.classList.add("login");
  set({ ...closed, login: true });
}

/* ---------- the start screen ---------- */
export const firstFolder = (p: Profile) => store.get(`cwd:${p}`, get().profiles.find((x) => x.id === p)?.first ?? "~");
/** The last used folder, then the folders of the sessions on the screen. */
export const knownFolders = (p: Profile) => [...new Set([firstFolder(p), ...get().sessions.map((s) => shortPath(s.cwd)).filter((c) => !c.includes(" › ") && !c.includes("/worktrees/"))])].slice(0, 30);
/** The same box as before, unless another profile or a new setting asks for other choices. */
function openHome() {
  const { profile, home, homeVisit } = get(), start = startWith(profile), key = JSON.stringify([profile, start]);
  if (home && (home.key === key || (home.profile === profile && boxes.home?.isBusy()))) return { homeVisit: homeVisit + 1 }; // files you added stay
  return { home: { id: newKey(), key, profile, start, known: [...new Set([start.folder, ...knownFolders(profile)].filter(Boolean))] }, homeOpen: Boolean(store.get(`draft:new:${profile}`, "") || filesOf(`draft:new:${profile}`).length), homeVisit: homeVisit + 1 };
}
/** Not on a phone: there it would open the keyboard. */
export function focusHome() { if (!get().view && fine() && !isCovered()) boxes.home?.text.focus({ preventScroll: true }); }

/* ---------- the chosen row, moved with the arrow keys as in the terminal ---------- */
export const pickables = () => [...document.querySelectorAll<HTMLElement>("#list [data-id]")];
export const showPicked = () => pickables().find((n) => n.dataset.id === get().picked)?.scrollIntoView({ block: "nearest" });
export function pick(id: string, show = false) { setNow({ picked: id }); if (show) showPicked(); }
export const go = (hash: string) => { location.hash = hash; };
/** Now, or a phone does not open its keyboard. */
export function openNew() {
  if (location.hash !== "#/") { history.pushState(null, "", "#/"); route(); }
  boxes.home?.text.focus();
}
export const start = async () => void (takeInvite() || await Promise.all([refreshList(), Promise.race([loadFiles(), new Promise((r) => setTimeout(r, 1_000))])]).then(route));
