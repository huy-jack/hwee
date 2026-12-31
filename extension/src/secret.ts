import { Typed } from "./rules.ts";

/*
 * A password that Claude did not type. A small script watches the password fields of each page, in a script world of its own:
 * the page cannot see it, and Claude gets neither its name nor its number. What is in a field goes only to this extension.
 */
const mark = () => `w${[...crypto.getRandomValues(new Uint8Array(12))].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
export const WORLD = mark();
export const CALL = mark();
/** Chrome fills a saved password in before the page may read it. The field looks empty to a script then, and only Chrome's mark, `filled`, shows it. */
type Field = { text: string; filled: boolean };
type Send = (session: string | undefined, method: string, params?: object) => Promise<any>;

/** Runs in the page, before every script of the page. It must not use anything from outside. */
function watch(call: string): void {
  const self = globalThis as any, tell = self[call], known = new Set<WeakRef<HTMLInputElement>>(), seen = new WeakSet<HTMLInputElement>();
  if (typeof tell !== "function" || self.look) return;
  // Once a password, always one: the eye button makes it a normal text field.
  const note = (n: HTMLInputElement) => { if (!seen.has(n)) { seen.add(n); known.add(new WeakRef(n)); } };
  const hides = (n: HTMLInputElement) => n.type === "password" || seen.has(n) || (n.value !== "" && (getComputedStyle(n) as any).webkitTextSecurity !== "none");
  const field = (n: HTMLInputElement): { text: string; filled: boolean } => ({ text: n.value, filled: n.matches(":autofill") });
  // By its first owner: an element with the name "querySelectorAll" would take the place of the one of the document.
  const { querySelectorAll } = Document.prototype, inside = ShadowRoot.prototype.querySelectorAll;
  const search = (root: Document | ShadowRoot) => { for (const n of (root === document ? querySelectorAll : inside).call(root, "*")) if (n instanceof HTMLInputElement) { if (hides(n)) note(n); } else if (n.shadowRoot) search(n.shadowRoot); };
  const typed = (e: Event) => { const n = e.composedPath()[0]; if (n instanceof HTMLInputElement && hides(n)) { note(n); tell(JSON.stringify(field(n))); } };
  const turned = new MutationObserver((all) => { for (const m of all) if (m.oldValue === "password" && m.target instanceof HTMLInputElement) note(m.target); });
  // A new window starts with an empty page. Chrome puts the first real page into the same world, takes the listeners away, and does not run this script again.
  let page: Document | undefined;
  const follow = () => {
    if (page === document) return;
    page = document; known.clear(); turned.disconnect();
    turned.observe(document, { subtree: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true }); addEventListener("input", typed, true);
  };
  self.look = () => {
    follow(); search(document);
    const all: { text: string; filled: boolean }[] = [];
    for (const r of known) { const n = r.deref(); if (!n) known.delete(r); else if (n.isConnected) { const f = field(n); if (f.text || f.filled) all.push(f); } }
    return JSON.stringify(all);
  };
  follow();
  tell("here");
}

export class Secret {
  readonly typed = new Typed();
  /** There is one now. Claude gets nothing of this tab. */
  held = false;
  /** You pressed "Continue anyway" on this page. */
  #passes = false;
  #worlds = new Map<string, { session: string | undefined; world: number }>();
  /** The numbers of our script, which Claude could else remove. */
  #scripts = new Set<string>();
  /** The watcher of the page that is there now said that it runs. */
  #here: Promise<void> = Promise.resolve();
  #isHere: (next?: Promise<void>) => void = () => {};
  #timer: ReturnType<typeof setInterval> | undefined;
  #send: Send;
  #changed: () => void;
  constructor(send: Send, changed: () => void) { this.#send = send; this.#changed = changed; }

  /**
   * A new page is coming, and all script worlds of the last one are gone. Not "Page.frameNavigated": in a new
   * window that can come after the first word of the watcher, which speaks only once there. Chrome can use the numbers of the worlds again.
   */
  cleared(session: string | undefined): void { for (const [k, w] of this.#worlds) if (w.session === session) this.#worlds.delete(k); if (!session) { this.#passes = false; this.#wait(); } }
  /** Until its watcher speaks, nobody knows what is in a page. */
  #wait(): void { const before = this.#isHere; this.#here = new Promise((r) => { this.#isHere = r; }); before(this.#here); } // who waited for the last page waits for this one too
  /** Before Claude hears of this page or frame. */
  async arm(session?: string): Promise<void> {
    if (!session) this.#wait();
    // Without "Runtime.enable" the watcher cannot speak. client.ts gives Playwright the list of worlds that it missed by this.
    const all = [this.#send(session, "Page.enable"), this.#send(session, "Runtime.enable"), this.#send(session, "Runtime.addBinding", { name: CALL, executionContextName: WORLD }),
      this.#send(session, "Page.addScriptToEvaluateOnNewDocument", { source: `(${watch})(${JSON.stringify(CALL)})`, worldName: WORLD, runImmediately: true }).then(({ identifier }) => { this.#scripts.add(`${session ?? ""} ${identifier}`); })];
    await Promise.all(all);
  }
  isOurs(session: string | undefined, script: unknown): boolean { return this.#scripts.has(`${session ?? ""} ${script}`); }
  /** The watcher says something. */
  heard(session: string | undefined, { payload, executionContextId: world }: { payload: string; executionContextId: number }): void {
    this.#worlds.set(`${session ?? ""} ${world}`, { session, world });
    if (!session) this.#isHere();
    if (payload === "here") return;
    const field = JSON.parse(payload) as Field;
    if (this.#isForeign(field)) this.#set(true); else if (this.held) void this.look();
  }
  #isForeign(f: Field): boolean { return !(this.#passes && f.filled) && (f.text === "" ? f.filled : !this.typed.has(f.text)); }
  async #fields(): Promise<Field[]> {
    if (await Promise.race([this.#here, new Promise((r) => setTimeout(r, 3_000, "late"))]) === "late") throw new Error("The page did not start yet, so it is not known if a password is in it. Try again");
    return (await Promise.all([...this.#worlds].map(async ([key, { session, world }]) => {
      const late = new Promise<"late">((r) => setTimeout(r, 3_000, "late"));
      const got = await Promise.race([this.#send(session, "Runtime.evaluate", { expression: "look()", contextId: world, returnByValue: true }).catch((e) => { if (/context|session|target|attached/i.test(e?.message)) return null; throw e; }), late]);
      if (got?.exceptionDetails) throw new Error("It is not known if a password is in this page");
      if (got === "late") throw new Error("The page does not answer now, so it is not known if a password is in it");
      const text = got?.result?.value;
      if (typeof text !== "string") { this.#worlds.delete(key); return []; } // that page is gone
      return JSON.parse(text) as Field[];
    }))).flat();
  }
  /** Looks into every field, just before Claude does something. */
  async look(): Promise<boolean> { const is = (await this.#fields()).some((f) => this.#isForeign(f)); this.#set(is); return is; }
  /** The tab went to another page. The look also moves the watcher to it, if it is still at the empty page of a new window. */
  async left(): Promise<void> { this.#passes = false; await this.look().catch(() => {}); }
  async anyway(): Promise<void> { for (const f of await this.#fields()) this.typed.add(f.text); this.#passes = true; await this.look(); }
  #set(is: boolean): void {
    if (is === this.held) return;
    this.held = is; clearInterval(this.#timer);
    if (is) this.#timer = setInterval(() => void this.look().catch(() => {}), 2_000); // you emptied the field, and Claude asks nothing meanwhile
    // Chrome keeps what a page wrote to its console, and gives it to who asks later.
    else for (const session of new Set([undefined, ...[...this.#worlds.values()].map((w) => w.session)])) { void this.#send(session, "Runtime.discardConsoleEntries").catch(() => {}); void this.#send(session, "Log.clear").catch(() => {}); }
    this.#changed();
  }
  end(): void { clearInterval(this.#timer); this.#worlds.clear(); }
}
