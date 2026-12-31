/*
 * One Playwright that works in this Chrome. It thinks that it speaks with a whole browser, and it sees only its own tabs.
 * This is the only place that gives its commands to Chrome, and Chrome's answers to it.
 * Made from clientSession.ts, tabRegistry.ts and ownedTab.ts of Playwright's extension.
 * Copyright (c) Microsoft Corporation. Licensed under the Apache License, Version 2.0. Changed by Hwee, see NOTICE.txt.
 */
import * as access from "./access.ts";
import * as groups from "./groups.ts";
import { checked, isKnownEvent, isStep, networkEvent, passesPassword, withoutQuery, withoutSecrets, worksWithPassword, worldsIn } from "./rules.ts";
import { CALL, Secret, WORLD } from "./secret.ts";

const PAUSED = "A password is in this page, and you did not type it, so you get no picture, no text and no script of this tab. The user must send it or empty the field. Do not try another way. Ask with AskUserQuestion, with exactly the options Done and Skip this, that the user finishes this in Chrome. Then try again";
const SHUT = "Another extension in the user's Chrome put its own frame in that page, for example a password app or a writing helper. Chrome then lets nobody into the whole tab. Tell the user: turn that extension off for this site, then try again";
const ELSEWHERE = "This page is not on a site that the user allowed";
/** These wait for a new picture of the page, or lead to one. */
const DRAWN = /^(Input\.|Runtime\.(evaluate|callFunctionOn)$|Page\.captureScreenshot$)/;
/** Chrome watches frames of other processes only when it is asked, and a picture shows them too. */
const PICTURES = new Set(["Page.captureScreenshot", "Page.startScreencast", "Page.printToPDF"]);
type Place = { url: string; /** Chrome shows an error page instead, with nothing of the site. */ failed: boolean };
const placeOf = (frame: any): Place => ({ url: frame.url, failed: Boolean(frame.unreachableUrl) });
const isFine = (p: Place) => p.failed || access.isAllowed(p.url);
/** A frame can also hold what its own page wrote into it. */
const isFineFrame = (p: Place) => isFine(p) || /^(about:|data:|blob:null)/.test(p.url);

const tabs = new Map<number, Tab>(), clients = new Map<string, Client>();
let changed = () => {};
export const onChange = (f: () => void): void => { changed = f; };
export const sessions = () => [...clients.values()].map((c) => ({ key: c.key, title: c.title, password: c.tabs().some((t) => t.secret.held), /** It is in the tab where Claude works, so its next step there is refused. */ waits: Boolean(c.at && c.tabs().includes(c.at) && c.at.secret.held) }));
export const anyway = async (key: string): Promise<void> => { await Promise.all((clients.get(key)?.tabs() ?? []).filter((t) => t.secret.held).map((t) => t.secret.anyway())); };

/* ---------- a tab ---------- */
class Tab {
  readonly id: number;
  readonly client: Client;
  readonly secret: Secret;
  /** For Playwright. */
  readonly session: string;
  info: any = null;
  #on = false;
  #place: Place = { url: "about:blank", failed: false };
  /** Frames of other processes, and workers, each with its place. By the session that Chrome gave it. */
  #children = new Map<string, Place & { target: string; isFrame: boolean }>();
  /** All other frames. A frame of the same company can be in the same process. */
  #frames = new Map<string, Place>();
  /** The script worlds that Claude may use: of the pages, and the ones that it made. */
  #worlds = new Set<string>();
  /** What Chrome said about these worlds, for a Playwright that asks later, and the sessions where it asked. */
  #listed = new Map<string, { at: string; params: any }>();
  #asked = new Set<string>();
  /** The requests whose answer came from an allowed site. */
  #ours = new Set<string>();
  /** It hears about frames of other processes, so each of them is watched. */
  #hears = false;
  constructor(id: number, client: Client, session: string) {
    this.id = id; this.client = client; this.session = session;
    this.secret = new Secret((s, method, params) => this.#raw(s, method, params), () => changed());
  }
  #raw(session: string | undefined, method: string, params?: object): Promise<any> { return chrome.debugger.sendCommand({ tabId: this.id, ...(session && { sessionId: session }) }, method, params as { [k: string]: unknown }); }
  knows(session: string): boolean { return session === this.session || this.#children.has(session); }

  /** Playwright gets a live picture, for the Browser panel. */
  #shows = false;
  /** Ours runs. */
  #draws = false;
  #rest: ReturnType<typeof setTimeout> | undefined;
  async attach(): Promise<void> {
    await chrome.debugger.attach({ tabId: this.id }, "1.3"); this.#on = true;
    await this.secret.arm();
    const [{ frameTree }, { targetInfo }] = await Promise.all([this.#raw(undefined, "Page.getFrameTree"), this.#raw(undefined, "Target.getTargetInfo")]);
    this.#place = placeOf(frameTree.frame);
    const add = (all: any[] = []) => { for (const t of all) { this.#frames.set(t.frame.id, placeOf(t.frame)); add(t.childFrames); } }; add(frameTree.childFrames);
    this.info = targetInfo;
    if (!isFine(this.#place)) throw new Error(ELSEWHERE);
  }
  async detach(): Promise<void> { this.#still(); this.secret.end(); if (this.#on) { this.#on = false; await chrome.debugger.detach({ tabId: this.id }).catch(() => {}); } }
  /**
   * Chrome let go by itself. It says so too for a tab that stays open: another extension put a frame of its own in the page, such as
   * the menu of a password app, and Chrome lets no extension into that. Often the frame is gone soon.
   */
  async lost(): Promise<void> {
    this.#on = false; this.#still(); this.secret.end(); await release(this.id);
    let isSaid = false;
    for (const wait of [150, 1_000, 3_000, 8_000]) {
      await new Promise((r) => setTimeout(r, wait));
      const tab = await chrome.tabs.get(this.id).catch(() => null);
      if (!tab || this.client.closed || tabs.has(this.id)) return;
      try { await this.client.adopt(tab); this.client.shut = ""; return; } catch (e) { if (!/different extension/.test((e as Error).message)) return; if (!isSaid) this.client.shut = SHUT; isSaid = true; }
    }
  }
  /** You took a site off the list, or it was never on it. */
  leaveBad(): void { if (!isFine(this.#place) || [...this.#children.values(), ...this.#frames.values()].some((p) => !isFineFrame(p))) this.#empty(); }

  #empty(): void { void chrome.tabs.update(this.id, { url: "about:blank" }).catch(() => {}); }

  /** `session`: the one that Playwright uses. */
  async command(session: string, method: string, raw: any): Promise<any> {
    const params = checked(method, raw), at = session === this.session ? undefined : session, place = at ? this.#children.get(at)! : this.#place;
    if (method === "Page.navigate" && !access.isAllowed(params?.url)) throw new Error(access.askSite(params?.url, this.client.title));
    // The tab stays where it is: it must not come in front of what you do.
    if (method === "Page.bringToFront") { this.client.works(this); return {}; }
    // It would also end the way in which the watcher for passwords speaks.
    if (method === "Runtime.disable") return {};
    if (!isFine(this.#place) || !isFineFrame(place)) throw new Error(ELSEWHERE);
    if (worldsIn(params).some((w) => !this.#worlds.has(`${typeof w === "string" ? "" : at ?? ""} ${w}`))) throw new Error("Cannot find context with specified id");
    if (params?.worldName === WORLD || params?.executionContextName === WORLD || params?.name === CALL || (method === "Page.removeScriptToEvaluateOnNewDocument" && this.secret.isOurs(at, params?.identifier))) throw new Error("Not permitted");
    if (method === "Network.getResponseBody" && !this.#ours.has(params?.requestId)) throw new Error("This answer is not from a site that the user allowed");
    if (method === "Target.detachFromTarget") {
      const child = this.#children.get(params?.sessionId);
      if (!child) throw new Error("No such target");
      return child.isFrame ? {} : this.#raw(at, method, { sessionId: params.sessionId }); // a frame stays watched
    }
    if (method === "Target.setAutoAttach") if (at) params.autoAttach = true; else this.#hears = params.autoAttach;
    if (PICTURES.has(method) && !this.#hears) throw new Error("First Target.setAutoAttach");
    if (!worksWithPassword(method, params) && await this.secret.look()) throw new Error(PAUSED);
    this.secret.typed.note(method, params);
    if (isStep(method)) { access.step(); this.client.works(this); }
    if (method === "Runtime.enable" && !this.#asked.has(at ?? "")) {
      this.#asked.add(at ?? "");
      for (const w of this.#listed.values()) if (w.at === (at ?? "")) this.client.send({ sessionId: session, method: "Runtime.executionContextCreated", params: w.params });
    }
    if (!at && method === "Page.startScreencast") this.#shows = true; else if (!at && method === "Page.stopScreencast") this.#shows = this.#draws = false; else if (DRAWN.test(method)) await this.#draw();
    const result = await this.#raw(at, method, params);
    if (method === "Page.createIsolatedWorld") this.#worlds.add(`${at ?? ""} ${result.executionContextId}`);
    if (this.secret.held && !worksWithPassword(method, params)) throw new Error(PAUSED); // you typed it meanwhile
    return result;
  }

  /**
   * Playwright tells each page that it has the focus. In a tab that you do not look at, Chrome then draws about once in a second, or
   * not at all: a click takes 2 seconds, and a picture often never comes. While Chrome also makes a live picture, it draws as in a
   * tab in front. This one is tiny, nobody gets it, and it ends soon after the last step: else your computer would work for nothing.
   */
  async #draw(): Promise<void> {
    if (this.#shows) return; // the Browser panel is open
    clearTimeout(this.#rest); this.#rest = setTimeout(() => this.#still(), 3_000);
    if (this.#draws) return;
    this.#draws = true;
    await this.#raw(undefined, "Page.startScreencast", { format: "jpeg", quality: 1, maxWidth: 16, maxHeight: 16 }).catch(() => { this.#draws = false; });
  }
  #still(): void { clearTimeout(this.#rest); if (this.#draws && !this.#shows && this.#on) void this.#raw(undefined, "Page.stopScreencast").catch(() => {}); this.#draws = false; }

  /** `at`: a frame of another process. Nothing goes on that Claude could not also ask for. */
  heard(at: string | undefined, method: string, params: any): void {
    if (!this.#on || !isKnownEvent(method) || (at && !this.#children.has(at))) return;
    const own = at ?? "", send = (p = params) => this.client.send({ sessionId: at ?? this.session, method, params: p });
    switch (method) {
      case "Runtime.bindingCalled": if (params.name === CALL) return this.secret.heard(at, params); break;
      case "Runtime.executionContextCreated": {
        // Our watcher, and the scripts of your other extensions. In those Claude could speak with your password app.
        const { id, uniqueId, name, origin } = params.context;
        if (name === WORLD || /^chrome-extension:/.test(origin ?? "")) return;
        this.#worlds.add(`${own} ${id}`); this.#worlds.add(` ${uniqueId}`); this.#listed.set(`${own} ${id}`, { at: own, params }); break;
      }
      case "Runtime.executionContextDestroyed": if (!this.#worlds.delete(`${own} ${params.executionContextId}`)) return; this.#worlds.delete(` ${params.executionContextUniqueId}`); this.#listed.delete(`${own} ${params.executionContextId}`); break;
      case "Runtime.executionContextsCleared": this.secret.cleared(at); for (const w of this.#worlds) if (/ \d+$/.test(w) && w.startsWith(`${own} `)) this.#worlds.delete(w); for (const [k, w] of this.#listed) if (w.at === own) this.#listed.delete(k); break;
      case "Runtime.consoleAPICalled": if (!this.#worlds.has(`${own} ${params.executionContextId}`)) return; break;
      case "Runtime.exceptionThrown": { const w = params.exceptionDetails?.executionContextId; if (w !== undefined && !this.#worlds.has(`${own} ${w}`)) return; break; }
      case "Page.frameNavigated": {
        const place = placeOf(params.frame), child = at && this.#children.get(at), isMain = !at && !params.frame.parentId;
        if (isMain) { this.#draws = false; this.#place = place; this.#frames.clear(); void this.secret.left(); } else if (child && child.target === params.frame.id) Object.assign(child, place); else this.#frames.set(params.frame.id, place);
        if (!(isMain ? isFine : isFineFrame)(place)) return this.#empty();
        // Back to a page that Chrome kept complete in its memory. It says nothing about that page being ready or about its frames, so Playwright
        // would wait for ever. Chrome keeps only pages that it got with GET, so this never sends a form again.
        if (isMain && params.type === "BackForwardCacheRestore") return void this.#raw(undefined, "Page.reload").catch(() => {});
        break;
      }
      case "Page.frameDetached": this.#frames.delete(params.frameId); break;
      case "Target.attachedToTarget": return this.#child(at, params, send);
      case "Target.detachedFromTarget": if (!this.#children.delete(params.sessionId)) return; return send();
      case "Page.screencastFrame": if (!at && !this.#shows) return; if (this.secret.held || !isFine(this.#place)) return void this.#raw(at, "Page.screencastFrameAck", { sessionId: params.sessionId }).catch(() => {}); break;
      case "Network.requestWillBeSent": this.#ours.delete(params.requestId); break;
      case "Network.responseReceived": if (access.isAllowed(params.response?.url)) note(this.#ours, params.requestId); break;
      case "Network.loadingFailed": this.#ours.delete(params.requestId); break;
    }
    if (method.startsWith("Runtime.") && !this.#asked.has(own)) return;
    if (!isFine(this.#place) || (at && !isFineFrame(this.#children.get(at)!))) return;
    if (this.secret.held && !passesPassword(method)) return;
    if (method.startsWith("Network.")) { params = withoutSecrets(networkEvent(method, params, access.isAllowed)); if (!params) return; }
    if (this.secret.held) params = withoutQuery(params);
    this.client.send({ sessionId: at ?? this.session, method, params });
  }
  /** A frame of another process, or a worker. It waits until it is told to run, so it is watched before its first script. */
  #child(at: string | undefined, params: any, send: () => void): void {
    const { sessionId, targetInfo: { type, url, targetId: target } } = params, place = { url: /^(https?|chrome|chrome-extension|file|devtools):/.test(url) ? url : "about:blank", failed: false, target, isFrame: type === "iframe" };
    if (!["iframe", "worker"].includes(type) || !access.isAllowed(place.url)) {
      // Not for Claude, but it must run.
      void this.#raw(sessionId, "Runtime.runIfWaitingForDebugger").catch(() => {}).then(() => this.#raw(at, "Target.detachFromTarget", { sessionId })).catch(() => {});
      return;
    }
    this.#children.set(sessionId, place);
    if (type === "iframe") { void this.secret.arm(sessionId).catch(() => {}); void this.#raw(sessionId, "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {}); }
    send();
  }
}

/** Not without an end. */
function note(all: Set<string>, id: string): void { all.add(id); if (all.size > 5_000) all.delete(all.values().next().value!); }

/* ---------- the tabs of all ---------- */
async function take(tab: chrome.tabs.Tab, client: Client): Promise<Tab> {
  const id = tab.id!, was = tabs.get(id);
  if (was) return was;
  const mine = new Tab(id, client, `tab-${id}-${++count}`);
  tabs.set(id, mine);
  try {
    await access.close(id);
    // It could have left before Chrome had the rule.
    const now = await chrome.tabs.get(id);
    if (!access.isAllowed(now.url) || !access.isAllowed(now.pendingUrl)) throw new Error(ELSEWHERE);
    await mine.attach();
    if (tabs.get(id) !== mine || client.closed) throw new Error("The tab is gone");
  } catch (e) { if (tabs.get(id) === mine) tabs.delete(id); await mine.detach(); await access.free(id); throw e; }
  void groups.add(client.key, client.title, id);
  return mine;
}
let count = 0;
async function release(id: number): Promise<void> {
  const tab = tabs.get(id);
  if (!tab) return;
  tabs.delete(id); tab.client.gone(tab);
  await tab.detach(); await access.free(id); changed();
}

const on: [chrome.events.Event<any>, (...a: any[]) => void][] = [
  [chrome.debugger.onEvent, (source: chrome.debugger.DebuggerSession, method: string, params: any) => tabs.get(source.tabId!)?.heard(source.sessionId, method, params ?? {})],
  // Without this, Playwright opens a new tab by itself and goes on.
  [chrome.debugger.onDetach, (source: chrome.debugger.Debuggee, reason: string) => { if (reason === "canceled_by_user") return stopped(); void tabs.get(source.tabId!)?.lost(); }],
  [chrome.tabs.onRemoved, (id: number) => void release(id)],
  // You took a tab out of the group, so it is yours. Chrome also says this while a group moves to another window, so it is asked again.
  [chrome.tabs.onUpdated, (id: number, change: { groupId?: number }) => { const tab = tabs.get(id); if (!tab || change.groupId === undefined) return; void groups.settled().then(() => chrome.tabs.get(id)).then((now) => { if (now.groupId !== groups.groupOf(tab.client.key)) return release(id); }).catch(() => {}); }],
  // Chrome names the tab in front as the one that opened a popup. This has the true one.
  [chrome.webNavigation.onCreatedNavigationTarget, ({ sourceTabId, tabId, url }: { sourceTabId: number; tabId: number; url: string }) => {
    const from = tabs.get(sourceTabId);
    if (!from) return;
    if (access.isAllowed(url)) return void chrome.tabs.get(tabId).then((t) => from.client.adopt(t)).catch(() => chrome.tabs.remove(tabId)).catch(() => {});
    access.wanted(url); void chrome.tabs.remove(tabId).catch(() => {});
  }],
  [chrome.webNavigation.onCommitted, ({ tabId, frameId, url }: { tabId: number; frameId: number; url: string }) => { if (tabs.has(tabId) && frameId === 0 && !access.isAllowed(url)) void chrome.tabs.update(tabId, { url: "about:blank" }).catch(() => {}); }],
  [chrome.webNavigation.onErrorOccurred, ({ tabId, frameId, url, error }: { tabId: number; frameId: number; url: string; error: string }) => {
    if (!tabs.has(tabId)) return;
    if (/BLOCKED_BY_CLIENT/.test(error)) access.wanted(url);
    // On its page about a bad certificate Chrome lets no extension in, and Claude would wait for ever. It has the error already.
    if (frameId === 0 && /ERR_CERT|ERR_SSL/.test(error)) setTimeout(() => void chrome.tabs.update(tabId, { url: "about:blank" }).catch(() => {}), 300);
  }],
];
let stopped = () => {};
export const onStopped = (f: () => void): void => { stopped = f; };
/** Chrome wakes the extension for each of these, so they are on only while Claude works here. */
function listen(): void { for (const [event, f] of on) if (clients.size && !event.hasListener(f)) event.addListener(f); else if (!clients.size) event.removeListener(f); }
access.onAccess((what) => { if (what === "end") { closeAll("The user ended the access to this Chrome", true); void groups.forgetAll(); } else for (const t of tabs.values()) t.leaveBad(); changed(); });
/** An extension that started again has no Playwright any more, so nothing may still hold a tab. */
export const ready: Promise<void> = chrome.debugger.getTargets().then(async (all) => { await Promise.all(all.map((t) => (t.tabId !== undefined && t.attached ? chrome.debugger.detach({ tabId: t.tabId }).catch(() => {}) : undefined))); });
export function closeAll(why: string, forget = false): void { for (const c of [...clients.values()]) c.close(why, forget); }

/* ---------- the other side ---------- */
export class Client {
  readonly key: string;
  readonly title: string;
  closed = false;
  /** Why its last tab is gone. Said once, at the next try. */
  shut = "";
  /** The tab of Claude's last step. */
  at: Tab | null = null;
  #ws: WebSocket;
  #auto = false;
  #told = new Set<Tab>();
  #ready: Promise<void>;
  constructor(ws: WebSocket, key: string, title: string) {
    this.#ws = ws; this.key = key; this.title = title;
    clients.get(key)?.close("Another line of the same session took its place");
    clients.set(key, this); listen(); changed();
    this.#ready = new Promise<void>((done) => { ws.onopen = () => done(); }).then(() => this.#start());
    ws.onclose = () => this.close("closed"); ws.onmessage = (e) => void this.#hear(e.data);
  }
  async #start(): Promise<void> {
    for (const t of await groups.before(this.key, this.title)) await this.adopt(t).catch(() => {});
    if (!this.tabs().length && !this.closed) await this.adopt(await chrome.tabs.create({ url: "about:blank", active: false })).catch(() => {});
  }
  works(tab: Tab): void { if (this.at !== tab) { this.at = tab; changed(); } }
  tabs(): Tab[] { return [...tabs.values()].filter((t) => t.client === this && t.info); }
  send(m: object): void { if (this.#ws.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(m)); }
  close(why: string, forget = false): void {
    if (this.closed) return;
    this.closed = true;
    this.#ws.close(1000, new TextDecoder().decode(new TextEncoder().encode(why).slice(0, 110)));
    if (clients.get(this.key) === this) clients.delete(this.key);
    for (const t of [...tabs.values()]) if (t.client === this) void release(t.id);
    void groups.leave(this.key, forget); listen(); changed();
  }
  async adopt(tab: chrome.tabs.Tab): Promise<Tab> { const mine = await take(tab, this); if (this.#auto) this.#tell(mine); return mine; }
  #tell(tab: Tab): void {
    if (this.#told.has(tab) || !tab.info) return;
    this.#told.add(tab);
    this.send({ method: "Target.attachedToTarget", params: { sessionId: tab.session, targetInfo: { ...tab.info, attached: true }, waitingForDebugger: false } });
  }
  gone(tab: Tab): void { if (this.#told.delete(tab)) this.send({ method: "Target.detachedFromTarget", params: { sessionId: tab.session, targetId: tab.info?.targetId } }); }

  async #hear(text: string): Promise<void> {
    let m: any; try { m = JSON.parse(text); } catch { return this.close("not JSON"); }
    const { id, method, params, sessionId } = m;
    try {
      await this.#ready;
      this.send({ id, sessionId, result: (await this.#do(String(method), params, sessionId)) ?? {} });
    } catch (e) { this.send({ id, sessionId, error: errorOf(e as Error) }); }
  }
  async #do(method: string, params: any, session: string | undefined): Promise<any> {
    if (!access.isUsed()) throw new Error("The user ended the access to this Chrome");
    if (session !== undefined) { const tab = this.tabs().find((t) => t.knows(session)); if (!tab) throw new Error(`No tab for session ${session}`); return tab.command(session, method, params); }
    switch (method) {
      case "Browser.getVersion": return { protocolVersion: "1.3", product: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? "Chrome/125", revision: "", userAgent: navigator.userAgent, jsVersion: "" };
      // Playwright always asks for these. Nothing happens.
      case "Browser.setDownloadBehavior": case "Target.getTargetInfo": case "Target.activateTarget": return {};
      case "Target.setAutoAttach": this.#auto = true; this.tabs().forEach((t) => this.#tell(t)); return {};
      case "Target.createTarget": return { targetId: (await this.#open(params?.url)).info.targetId };
      case "Target.closeTarget": { const tab = this.tabs().find((t) => t.info.targetId === params?.targetId); if (tab) await chrome.tabs.remove(tab.id); return { success: Boolean(tab) }; }
    }
    throw new Error(`${method} is not on the list of commands that Hwee permits in the user's Chrome`);
  }
  /** Always empty first: the address may open only after Chrome has the rule for this tab. */
  async #open(url: string | undefined): Promise<Tab> {
    if (!access.isAllowed(url)) throw new Error(access.askSite(url, this.title));
    if (this.shut) { const why = this.shut; this.shut = ""; throw new Error(why); }
    access.step();
    const last = this.tabs().at(-1), windowId = last && (await chrome.tabs.get(last.id).catch(() => null))?.windowId;
    const make = (o: object) => chrome.tabs.create({ url: "about:blank", active: false, ...o });
    const tab = await this.adopt(await (windowId === undefined ? make({}) : make({ windowId }).catch(() => make({})))); // that window can be closed by now
    if (url && url !== "about:blank") await tab.command(tab.session, "Page.navigate", { url });
    return tab;
  }
}
/** Chrome gives its error as JSON inside the text. */
function errorOf(e: Error): { code?: number; message: string } {
  try { const { code, message } = JSON.parse(e.message); if (typeof message === "string") return { code, message }; } catch { /* a plain text */ }
  return { message: e.message };
}
