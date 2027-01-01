import { useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Agenda, movesIn } from "./agenda.tsx";
import { refreshList, switchProfile } from "./api.ts";
import { Home } from "./home.tsx";
import { Icon } from "./icons.tsx";
import { Review, setSize, showList, Splitter } from "./layout.tsx";
import { InvitePage } from "./invite.tsx";
import { $ } from "./lib.ts";
import { List } from "./list.tsx";
import { Login, PasskeyOffer } from "./login.tsx";
import { StartHint } from "./first.tsx";
import { NextStep, PhoneOffer, PhonePage } from "./phone.tsx";
import { keepPush, pushPanel, showNumber } from "./push.tsx";
import { RecallCard } from "./recall.tsx";
import { go, openNew, route, start } from "./route.ts";
import { Meter, MeterButton } from "./server.tsx";
import { NewsCard } from "./news.tsx";
import { ViewSwitch } from "./tasks.tsx";
import { UpdateRow } from "./update.tsx";
import { SessionView } from "./session.tsx";
import { SettingsPage } from "./settings.tsx";
import { get, hideToast, isProfile, nameOf, needsYou, set, setNow, toast, useApp } from "./state.ts";
import { Dialog, panel, Soft, useMedia } from "./ui.tsx";
import { Viewer } from "./viewer.tsx";
import "what-input"; // says on the root element if you use the mouse, a finger or the keys, so `public/app.css` marks the focus only for the keys
import "./keys.ts";

function App() {
  const profile = useApp((s) => s.profile), colour = useApp((s) => s.profiles.find((p) => p.id === s.profile)?.colour), waiting = useApp((s) => s.sessions.filter(needsYou).length);
  useEffect(() => { if (colour) document.documentElement.dataset.who = colour; }, [colour]);
  // The server chose another profile: this device is new, or the profile was removed on another one.
  useEffect(() => { const { home, view, setPage } = get(); if (home && home.profile !== profile && !view && !setPage) route(); }, [profile]);
  useEffect(() => { document.title = waiting ? `(${waiting}) Hwee` : "Hwee"; }, [waiting]);
  return <><Side /><main id="main"><Main /></main><Review /><Dialog /><Viewer /><RecallCard /><Toast /><IconNumber /></>;
}
/** After every look at the list, also when the number here is the same: a notification can have set another one while this page slept. */
function IconNumber() {
  const sessions = useApp((s) => s.sessions), login = useApp((s) => s.login);
  useEffect(showNumber, [sessions, login]);
  return null;
}
function Main() {
  const login = useApp((s) => s.login), invite = useApp((s) => s.invite), own = useApp((s) => s.own), setup = useApp((s) => s.setup), setPage = useApp((s) => s.setPage), view = useApp((s) => s.view?.key);
  if (login) return setup ? <NextStep key={setup} step={setup} /> : invite && own ? <PhonePage key={invite} token={invite} /> : invite ? <InvitePage key={invite} token={invite} /> : <Login />;
  if (setPage) return <SettingsPage key={setPage.key} at={setPage.key} />;
  return view !== undefined && <SessionView key={view} />;
}
function Toast() {
  const { text, shown, action } = useApp((s) => s.toast);
  return <div id="toast" role="alert" hidden={!shown}>{text}{action && <button type="button" onClick={() => { hideToast(); action.fn(); }}>{action.label}</button>}</div>;
}

/* ---------- the list and its header ---------- */
function Side() {
  // In the view of sessions, both lists are in one box, so that they can stand side by side. Without it, the box is not there for the layout.
  const agenda = useApp((s) => s.agenda), tab = useApp((s) => s.tab), moves = agenda?.on ? movesIn(agenda.rows) : 0;
  return <aside id="side" aria-label="Sessions">
    <header className="bar">
      <ProfilePick />
      <a id="home" className="ico" href="#/" aria-label={moves ? `All sessions. ${moves} on your to-do list are your move` : "All sessions"} title={moves ? `All sessions. To do: ${moves} are your move` : "All sessions"}><Icon name="home" />{moves > 0 && <small>{moves}</small>}</a>
      <ViewSwitch where="head" />
      <MeterButton />
      <FindButton />
      <InstallButton />
      <button id="bell" className="ico" type="button" aria-label="Notifications" title="Notifications" onClick={pushPanel}><Icon name="bell" /></button>
      <a id="gear" className="ico" href="#/settings" aria-label="Settings" title="Settings"><Icon name="gear" /></a>
      <a id="new" className="ico" href="#/" aria-label="New session" title="New session" onClick={(e) => { e.preventDefault(); openNew(); }}><Icon name="plus" /></a>
      <button id="hide" className="ico" type="button" aria-label="Hide the session list" title="Hide the session list" onClick={() => showList(false)}><Icon name="side" /></button>
    </header>
    <UpdateRow />
    <PasskeyOffer />
    <NewsCard />
    <StartHint />
    <PhoneOffer />
    <Meter />
    <SearchBox />
    <ViewSwitch where="below" />
    <div id="both" className={agenda?.on && tab === "sessions" ? "two" : undefined}><List /><Agenda /></div>
    <Home />
    <Splitter label="Session list width" controls="side" range={() => [270, Math.max(270, innerWidth * .35)]} now={() => $("#side")!.offsetWidth} set={(px) => setSize("list", px)} reset={() => setSize("list", null)} hide={() => showList(false)} />
  </aside>;
}
function ProfilePick() {
  const profile = useApp((s) => s.profile), all = useApp((s) => s.profiles), phone = useMedia("(max-width: 800px)");
  const pick = (to: string) => {
    if (!isProfile(to)) return go("#/settings");
    switchProfile(to);
    if (get().view) go("#/"); else route();
  };
  // A phone has no room for the gear. There it is the last row under the name of the profile.
  return <h1 className="quiet"><span id="profile-name">{nameOf(profile)}</span><select id="profile" aria-label="Claude profile" value={profile} onChange={(e) => pick(e.target.value)}>{all.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}{phone && <option value="settings">Settings…</option>}</select></h1>;
}
/** A hidden filter would hide sessions, so closing the search also empties it. */
function toggleSearch() {
  const open = !get().searchOpen;
  setNow({ searchOpen: open, search: "" });
  if (open) $("#search")!.focus();
}
const FindButton = () => <button id="find" className="ico" type="button" aria-label="Search sessions" title="Search" aria-expanded={useApp((s) => s.searchOpen)} aria-controls="search" onClick={toggleSearch}><Icon name="search" /></button>;
function SearchBox() {
  const open = useApp((s) => s.searchOpen), text = useApp((s) => s.search);
  return <input id="search" type="search" placeholder="Search by name, folder or label" aria-label="Search sessions" hidden={!open} value={text} onChange={(e) => set({ search: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") { toggleSearch(); $("#find")!.focus(); } }} />;
}

/* ---------- install as an app ---------- */
type InstallPrompt = Event & { prompt(): Promise<unknown> };
let installPrompt: InstallPrompt | null = null; // Chrome and Edge give this event; Safari has no such thing, so there you get the steps
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e as InstallPrompt; });
addEventListener("appinstalled", () => { installPrompt = null; set({ installed: true }); toast("Installed. Open Hwee from your apps."); });
function install() {
  if (installPrompt) { const ask = installPrompt; installPrompt = null; return void ask.prompt(); }
  const agent = navigator.userAgent, apple = /iPhone|iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  const steps = !isSecureContext ? ["Hwee needs an https:// address for this. In Settings, open Phone and devices.", "Follow the steps there, and open the new address on this device.", "Log in there once, and press this button again."]
    : apple ? ["In Safari, tap Share.", "Tap Add to Home Screen, then Add.", "Open Hwee from the Home Screen and log in once."]
    : /Safari/.test(agent) && !/Chrom/.test(agent) ? ["In the menu bar, click File, then Add to Dock.", "Open Hwee from the Dock and log in once."]
    : ["Open the menu of your browser.", "Choose Install, or Add to Home Screen.", "If you do not see it, Hwee can be installed already. Look in your apps."];
  panel("Install as an app", <><Soft>Hwee then has its own icon and window.</Soft><ol className="how">{steps.map((s) => <li key={s}>{s}</li>)}</ol></>);
}
const InstallButton = () => <button id="install" className="ico" type="button" aria-label="Install as an app" title="Install as an app" hidden={useApp((s) => s.installed)} onClick={install}><Icon name="install" /></button>;

/* ---------- start ---------- */
set({ installed: matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true });
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.onmessage = (e) => { location.hash = new URL(e.data.open, location.origin).hash; };
  navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("No service worker:", e.message));
}
const root = $("#root")!;
root.style.display = "contents"; // the parts are laid out as children of the body
flushSync(() => createRoot(root).render(<App />));
setInterval(refreshList, 5000); // in the background only now and then: see there
void start().then(() => keepPush().catch(() => {}));
