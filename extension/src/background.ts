import * as access from "./access.ts";
import * as clients from "./client.ts";
import * as groups from "./groups.ts";
import { dataOf, ENDS, lineOf, newerOf, nextWait, SPEAKS, type Access, type Asked, type FromHwee, type Me, type Order, type Status, type ToHwee } from "./shared.ts";

/*
 * Holds the line to Hwee, only while you turned it on. It opens the line itself, so this computer needs no open port.
 * "on" is in the memory of Chrome: after a restart of Chrome it is off.
 */
const FIRST = 500, /** A sign of life to Hwee, which answers it. It also keeps Chrome from stopping the extension after 30 quiet seconds. */ BEAT = 5_000, /** For Hwee to let it in. After a sleep the network can be gone, and Chrome alone would wait for minutes. */ SOON = 10_000;
let /** You connect this Chrome now, so it has no secret yet. */ asking = false, ws: WebSocket | null = null, wait = FIRST, retry: ReturnType<typeof setTimeout> | undefined, alive: ReturnType<typeof setInterval> | undefined;

const COLOURS = { off: "#777777", trying: "#b07a00", on: "#1a7f37", bad: "#c62828", used: "#1f6feb", password: "#b07a00" }, TEXTS = { off: "", trying: "…", on: "on", bad: "!", used: "use", password: "wait" };
let status: Status["state"] = "off";
async function say(state: Status["state"], text: string): Promise<void> {
  status = state;
  await Promise.all([chrome.storage.session.set({ status: { state, text } satisfies Status }), badge()]);
}
/** "use": Claude may work here. "wait": there is a password in its page. */
async function badge(): Promise<void> {
  const is = status !== "on" || !access.isUsed() ? status : clients.sessions().some((s) => s.password) ? "password" : "used";
  await Promise.all([chrome.action.setBadgeBackgroundColor({ color: COLOURS[is] }), chrome.action.setBadgeText({ text: TEXTS[is] })]);
}
const tell = (m: ToHwee) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
/** For the popup, the button and Hwee. */
function show(): void {
  const sessions = clients.sessions(), { used, sites, blocked } = access.shown();
  void chrome.storage.session.set({ access: { used, sites, blocked, sessions } satisfies Access }); void badge();
  tell({ state: { used, sites, passwords: sessions.filter((s) => s.password).map((s) => s.key), waits: sessions.filter((s) => s.waits).map((s) => s.key) } });
}
access.onAccess(show); clients.onChange(show);
/** All that must be read or put away before Claude can do something here. */
const ready = Promise.all([access.ready, groups.ready, clients.ready]);

/** The session is one of Hwee's. Its title is a text of Hwee, so it is cleaned. */
async function hear(m: FromHwee, line: WebSocket, site: string): Promise<void> {
  await ready;
  if (ws !== line) return;
  const title = access.plain(m.title);
  if (typeof m.ask === "number") { const yes = await access.askUse(title); if (ws === line) tell({ answer: m.ask, yes }); }
  else if (m.cancel) access.cancel();
  else if (m.stop) access.end();
  else if (typeof m.open === "string" && /^[\w-]{16,100}$/.test(m.open)) {
    const no = !/^[0-9a-f-]{36}$/.test(m.key ?? "") ? "This is not a session" : !access.isUsed() ? "The user did not give access to this Chrome" : clients.sessions().length >= 10 ? "Too many sessions use this Chrome" : null;
    if (no) return tell({ failed: m.open, why: no });
    new clients.Client(new WebSocket(dataOf(site, m.open)), m.key!, title);
  }
}
/** The line goes first, so nothing can come through it any more. */
function cut(): void { const old = ws; ws = null; clearTimeout(retry); clearInterval(alive); old?.close(); clients.closeAll("The connection to Hwee is gone"); }
/** Off is off: the yes ends too. That goes first, so Hwee still hears it. */
async function stop(state: "off" | "bad", text: string): Promise<void> { access.end(); cut(); asking = false; await chrome.storage.session.set({ on: false }); await say(state, text); }

function open(site: string, first: object, asked?: Asked): void {
  cut(); asking = Boolean(asked); access.livesAt(site);
  void say("trying", "Connecting…");
  let mine: WebSocket;
  try { mine = ws = new WebSocket(lineOf(site)); } catch { return void stop("bad", "This address does not work."); }
  let welcome = false, answered = () => {};
  mine.onopen = () => mine.send(JSON.stringify({ speaks: SPEAKS, version: chrome.runtime.getManifest().version, ...first })); // the first message, so the secret is in no address and in no log
  mine.onmessage = async (e) => {
    if (ws !== mine) return;
    let m: any; try { m = JSON.parse(e.data); } catch { return; }
    answered();
    if (typeof m.welcome !== "string") { if (welcome && !m.alive) await hear(m, mine, site); return; }
    welcome = true; wait = FIRST;
    void chrome.storage.session.set({ newer: newerOf(m.newest, chrome.runtime.getManifest().version) });
    if (asked && m.id && m.secret) { await chrome.storage.local.set({ me: { site, id: m.id, secret: m.secret, name: m.welcome } satisfies Me }); await chrome.storage.session.set({ on: true }); asking = false; }
    let missed = 0; answered = () => { missed = 0; };
    // Counted in signs, not in time, so a sleep of the computer does not count. After it, a dead line is found here.
    clearInterval(alive); alive = setInterval(() => { if (missed++ >= 3) lost(1006); else mine.send('{"alive":1}'); }, BEAT);
    await say("on", "Connected to Hwee"); await ready; show();
  };
  mine.onclose = ({ code }) => void lost(code);
  setTimeout(() => { if (!welcome) void lost(1006); }, SOON);
  const lost = async (code: number) => {
    if (ws !== mine) return; // you turned it off, or a newer line took its place
    ws = null; clearInterval(alive); mine.close(); clients.closeAll("The connection to Hwee is gone");
    if (code === ENDS.code) return stop("bad", "This line does not work. It was used already, or it is too old. Make a new one in Hwee.");
    if (code === ENDS.old) return stop("bad", "This extension and Hwee have versions that do not fit. Update both.");
    if (code === ENDS.unknown) { await access.forget(); return stop("bad", "Hwee does not know this Chrome any more. Connect it again."); }
    // To connect is one try: the line may be wrong, and you wait in front of it.
    if (asked && !welcome) return stop("bad", "Hwee does not answer at this address. Is Tailscale on?");
    if (code === ENDS.twice) wait = 30_000; // a copy of this Chrome profile uses the same secret
    await say("trying", "No connection to Hwee. Trying again…");
    retry = setTimeout(() => void look(), wait); wait = nextWait(wait);
  };
}
/** Is there a line, when there should be one? */
async function look(): Promise<void> {
  const [{ me }, { on }] = await Promise.all([chrome.storage.local.get("me"), chrome.storage.session.get("on")]);
  if (!on || !me) { if (ws && !asking) await stop("off", "Off"); return; }
  void chrome.runtime.getPlatformInfo(); // without a line, this keeps the extension awake
  if (!ws) { const { site, id, secret } = me as Me; open(site, { id, secret }); }
}
// At the top level, so Chrome wakes the extension for them.
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== "session") return;
  if (c.asked?.newValue) { const asked = c.asked.newValue as Asked; void chrome.storage.session.remove("asked"); open(asked.site, { line: asked.line, name: asked.name }, asked); }
  if (c.on && c.on.newValue !== true) { if (ws) void stop("off", "Off"); else access.end(); }
  else if (c.on?.newValue === true && !ws) { wait = FIRST; void look(); }
});
chrome.alarms.onAlarm.addListener(() => { access.endOld(); void look(); });
/** You pressed Cancel on Chrome's bar. Without this, Playwright opened a new tab by itself and went on. */
clients.onStopped(() => void chrome.storage.session.set({ on: false }));
/** Only from the own pages of this extension: a page of a site cannot send here, and nothing of it may ever say yes. */
chrome.runtime.onMessage.addListener((m: Order, from) => {
  if (from.id !== chrome.runtime.id || !from.url?.startsWith(chrome.runtime.getURL(""))) return;
  void ready.then(() => {
    if (m.do === "answer") access.answered(m); else if (m.do === "allow") void access.allow(m.site, m.always === true); else if (m.do === "disallow") void access.disallow(m.site); else if (m.do === "anyway") void clients.anyway(m.key); else if (m.do === "forget") void access.forget().then(() => stop("off", "Not connected yet"));
  });
});
void chrome.alarms.create("look", { periodInMinutes: 0.5 });
void look();
