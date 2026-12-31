/*
 * What Claude may do in your Chrome. Only rules, nothing of Chrome itself, so test/chrome-rules.test.ts tries them without a browser.
 * They are here and not in Hwee: Claude has a shell on the computer of Hwee, so it can write any command to its port.
 */

/* ---------- the sites ---------- */
/** "www." is the same site, except where nothing but an ending is left. */
export const bare = (host: string) => (/^www\..+\../.test(host) ? host.slice(4) : host);
/** The name of a site, from an address or from what you type. Null when it cannot be one. The words that you see are this name and nothing else. */
export function siteOf(text: unknown): string | null {
  if (typeof text !== "string" || !text.trim() || text.length > 8_000) return null;
  const all = text.trim(), full = /^[a-z][a-z0-9+.-]*:\/\//i.test(all) ? all : `https://${all}`;
  if (!URL.canParse(full)) return null;
  const { protocol, hostname } = new URL(full);
  return /^https?:$/.test(protocol) && /^([a-z0-9_-]+\.)*[a-z0-9_-]+$/.test(hostname) ? bare(hostname) : null;
}
/** The names that this Chrome kept. Only what is a name still. */
export const namesIn = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.map(siteOf))].filter((s) => s !== null) : []);
/** Exact names: "accounts.example.com" does not open "mail.example.com". An empty page belongs to nobody. */
export function isOn(url: string | undefined, sites: readonly string[]): boolean {
  if (!url || url === "about:blank" || url === "about:srcdoc") return true;
  const own = url.replace(/^blob:/, ""), site = /^https?:\/\//.test(own) ? siteOf(own) : null; // a page can open what it made itself, such as a bill
  return site !== null && sites.includes(site);
}
/** For Chrome's own rules, which stop a request before it leaves. */
export const siteFilter = (site: string) => `^https?://(www\\.)?${site.replaceAll(".", "\\.")}(:[0-9]+)?/`;

/* Hwee itself. On its page Claude could press "Allow once" on its own requests, so it stays closed, also when you allow the name of that computer. */
const LOCAL = ["localhost", "127.0.0.1"];
/** With its port: another page of the same computer is not Hwee. "localhost" and "127.0.0.1" are one place with two names. */
export function homesOf(site: string | undefined): string[] {
  if (!site || !URL.canParse(site)) return [];
  const { protocol, hostname, port, origin } = new URL(site);
  return LOCAL.includes(hostname) ? LOCAL.map((h) => `${protocol}//${h}${port && `:${port}`}`) : [origin];
}
export const isHome = (url: string | undefined, homes: readonly string[]): boolean => { const own = url?.replace(/^blob:/, ""); return own !== undefined && URL.canParse(own) && homes.includes(new URL(own).origin); };
/** You typed the address of Hwee. Only for a clear answer: it is closed in any case. */
export const typedHome = (text: string, site: string | undefined): boolean => isHome(/^[a-z][a-z0-9+.-]*:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`, homesOf(site)) || isHome(`http://${text.trim()}`, homesOf(site));
export const homeFilter = (home: string) => `^${home.replaceAll(".", "\\.")}/`;

/* ---------- the commands ---------- */
/** All that Claude's tools need. Another one is refused, also one that Chrome gets next year. */
export const PERMITTED = new Set(Object.entries({
  Accessibility: "enable disable getFullAXTree queryAXTree",
  CSS: "enable disable getStyleSheetText",
  DOM: "enable disable describeNode getBoxModel getContentQuads getDocument getFrameOwner requestNode resolveNode scrollIntoViewIfNeeded",
  Emulation: "clearDeviceMetricsOverride setDefaultBackgroundColorOverride setDeviceMetricsOverride setEmulatedMedia setFocusEmulationEnabled setLocaleOverride setTimezoneOverride setTouchEmulationEnabled",
  Input: "dispatchDragEvent dispatchKeyEvent dispatchMouseEvent dispatchTouchEvent insertText setInterceptDrags",
  Inspector: "enable", Log: "enable", Network: "enable getResponseBody",
  Page: "addScriptToEvaluateOnNewDocument bringToFront captureScreenshot close createIsolatedWorld enable getFrameTree getLayoutMetrics getNavigationHistory handleJavaScriptDialog navigate navigateToHistoryEntry printToPDF reload removeScriptToEvaluateOnNewDocument screencastFrameAck setInterceptFileChooserDialog setLifecycleEventsEnabled startScreencast stopScreencast",
  Runtime: "addBinding callFunctionOn disable enable evaluate getProperties releaseObject runIfWaitingForDebugger",
  Target: "detachFromTarget getTargetInfo setAutoAttach",
}).flatMap(([domain, all]) => all.split(" ").map((m) => `${domain}.${m}`)));
/** While a password is in the page: enough to leave the page, and to keep Playwright from waiting for ever. No picture, no text, no script. */
const WITH_PASSWORD = new Set(["Page.close", "Page.navigate", "Page.navigateToHistoryEntry", "Page.reload", "Page.enable", "Page.getFrameTree", "Page.handleJavaScriptDialog", "Page.screencastFrameAck", "Page.startScreencast", "Page.stopScreencast", "Page.setLifecycleEventsEnabled", "Page.removeScriptToEvaluateOnNewDocument", "Runtime.enable", "Runtime.runIfWaitingForDebugger", "Runtime.releaseObject", "Network.enable", "Log.enable", "Inspector.enable", "Target.detachFromTarget", "Target.getTargetInfo", "Target.setAutoAttach"]);
export const worksWithPassword = (method: string, params: any): boolean => WITH_PASSWORD.has(method) || (method === "Page.addScriptToEvaluateOnNewDocument" && !params?.runImmediately);
/** Claude works. An open Browser panel only takes pictures, and that is no step. */
export const isStep = (method: string): boolean => /^(Input\.|Page\.(navigate|reload|captureScreenshot|printToPDF)|Runtime\.(evaluate|callFunctionOn)$)/.test(method);

/** Playwright asks for a world without the limits of a site. In it a script could read other sites. */
const FREE_WORLD = /^grantUniver\w*Access$/i;
const isPaste = (p: any) => (Array.isArray(p?.commands) && p.commands.some((c: unknown) => /paste|yank/i.test(String(c))))
  || (Boolean((p?.modifiers ?? 0) & 6) && [String(p?.key).toLowerCase() === "v", p?.code === "KeyV", p?.windowsVirtualKeyCode === 86, p?.nativeVirtualKeyCode === 86].includes(true))
  || (Boolean((p?.modifiers ?? 0) & 8) && [p?.key === "Insert", p?.code === "Insert", p?.windowsVirtualKeyCode === 45].includes(true));
/** A permitted command can still carry something bad. Gives what goes to Chrome, or throws with the reason, which Claude reads. */
export function checked(method: string, params: any): any {
  if (!PERMITTED.has(method)) throw new Error(`${method} is not on the list of commands that Hwee permits in the user's Chrome`);
  switch (method) {
    case "Input.dispatchDragEvent": if (params?.data?.files !== undefined && params.data.files?.length !== 0) throw new Error("Hwee gives no files of the user's computer to a page"); return params;
    case "Input.dispatchKeyEvent": if (isPaste(params)) throw new Error("Hwee gives a page nothing from the clipboard of the user's computer. Type the text instead"); return params;
    // On Linux it pastes what you marked last, in any program.
    case "Input.dispatchMouseEvent": if (params?.button === "middle" || (params?.buttons ?? 0) & 4) throw new Error("The middle button is not permitted in the user's Chrome"); return params;
    case "Page.createIsolatedWorld": return Object.fromEntries(Object.entries(params ?? {}).filter(([k]) => !FREE_WORLD.test(k)));
    // With it a script has the console's own functions, and one of them writes to the clipboard.
    case "Runtime.evaluate": case "Page.addScriptToEvaluateOnNewDocument": { const { includeCommandLineAPI: _, ...rest } = params ?? {}; return rest; }
    // Nothing about another tab.
    case "Target.getTargetInfo": return {};
    case "Target.setAutoAttach": return { autoAttach: params?.autoAttach === true, waitForDebuggerOnStart: params?.waitForDebuggerOnStart === true, flatten: true };
    default: return params;
  }
}
/** The script world that a command wants to work in. An object says it in the middle of its number. */
export function worldsIn(params: any): unknown[] {
  const objects = [params?.objectId, ...(Array.isArray(params?.arguments) ? params.arguments.map((a: any) => a?.objectId) : [])].filter((o) => o !== undefined);
  return [params?.contextId, params?.executionContextId, params?.uniqueContextId, ...objects.map((o) => Number(String(o).split(".").at(-2)))].filter((w) => w !== undefined);
}

/* ---------- what comes back ---------- */
/** A login cookie also travels in the headers. The body of a request can hold a password. */
const SECRET = /^(cookie|set-cookie|authorization|proxy-authorization|x-csrf-token|x-xsrf-token)$/i;
const LEFT_OUT = /^(headersText|requestHeadersText|associatedCookies|blockedCookies|exemptedCookies|postData|postDataEntries|hasPostData)$/;
export function withoutSecrets(x: any): any {
  if (Array.isArray(x)) return x.filter((e) => !(e && typeof e === "object" && SECRET.test(e.name ?? ""))).map(withoutSecrets);
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(Object.entries(x).filter(([k]) => !SECRET.test(k) && !LEFT_OUT.test(k)).map(([k, v]) => [k, withoutSecrets(v)]));
}
const DOMAINS = /^(Accessibility|CSS|DOM|Emulation|Input|Inspector|Log|Network|Page|Runtime|Target)\./;
export const isKnownEvent = (method: string): boolean => DOMAINS.test(method);
/**
 * A message about the web, or null when it does not go on. Only the ones that Playwright needs. Chrome tells the headers a second time in messages of
 * their own (…ExtraInfo), without the address, and in any order. So nobody can know if they are of an allowed site, and none goes on: Playwright then
 * takes the headers from the message that has the address.
 */
export function networkEvent(method: string, params: any, isAllowed: (url: string) => boolean): any {
  const answer = (r: any) => (r && !(r.url && isAllowed(r.url)) ? { ...r, headers: {}, requestHeaders: undefined } : r);
  switch (method) {
    case "Network.requestWillBeSent": return { ...params, redirectHasExtraInfo: false, ...(params.redirectResponse && { redirectResponse: answer(params.redirectResponse) }) };
    case "Network.responseReceived": return { ...params, hasExtraInfo: false, response: answer(params.response) };
    // No address in these either.
    case "Network.webSocketWillSendHandshakeRequest": return { ...params, request: { headers: {} } };
    case "Network.webSocketHandshakeResponseReceived": return { ...params, response: { status: params.response?.status, statusText: params.response?.statusText, headers: {} } };
    case "Network.loadingFinished": case "Network.loadingFailed": case "Network.requestServedFromCache":
    case "Network.webSocketCreated": case "Network.webSocketFrameReceived": case "Network.webSocketFrameError": case "Network.webSocketClosed": return params;
    default: return null; // also webSocketFrameSent: it can hold what you typed, as the body of a request
  }
}
/** While a password is in the page, only what says where the page is. */
export const passesPassword = (method: string): boolean => /^(Network|Target|Inspector)\.|^Runtime\.executionContext|^Page\.(frame|lifecycle|domContent|load|navigated|backForward)/.test(method);
/** An address can hold what was typed, behind the "?". */
export const withoutQuery = (x: any): any => (typeof x === "string" ? (/^https?:/.test(x) ? x.replace(/[?#].*$/s, "") : x) : Array.isArray(x) ? x.map(withoutQuery) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, withoutQuery(v)])) : x);

/* ---------- a password ---------- */
/** What Claude typed in a tab, so its own password does not pause it. */
export class Typed {
  #texts: string[] = [];
  /** The letters since the last click, Tab or Enter: Claude can also type them one by one. */
  #run = "";
  note(method: string, params: any): void {
    if (method === "Input.insertText") { this.add(String(params?.text ?? "")); this.#run = ""; return; }
    if (method === "Input.dispatchMouseEvent" && params?.type === "mousePressed") this.#run = "";
    if (method !== "Input.dispatchKeyEvent" || params?.type === "keyUp") return;
    const text = String(params?.text ?? "");
    if (params?.key === "Backspace") this.#run = this.#run.slice(0, -1);
    else if (text && !/[\r\n\t]/.test(text)) this.#run += text;
    else if (/^(Tab|Enter|Escape|Home|End|Arrow.*)$/.test(params?.key)) this.#run = "";
  }
  add(text: string): void { if (text) this.#texts = [...this.#texts.slice(-49), text]; }
  has(text: string): boolean { return text === "" || text === this.#run || this.#texts.includes(text); }
}
