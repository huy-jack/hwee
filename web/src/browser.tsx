import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { takeOver } from "./actions.tsx";
import { answeredIn, attempt, call, copyText, message } from "./api.ts";
import { useBack } from "./ask.tsx";
import { stepWords } from "./browser-step.ts";
import { DONE, handoffOf, siteOf, SKIP } from "./handoff.ts";
import { dialog, fine, isLogin, slim, store } from "./lib.ts";
import { Icon } from "./icons.tsx";
import { leaveReview } from "./layout.tsx";
import { askFirst } from "./moves.tsx";
import { MineGuide, MineLine, MineOffer, useMine, useWords } from "./my-chrome.tsx";
import { get, set, toast, useApp, useView } from "./state.ts";
import { BLANK, isUsedUp, typed } from "./typed.ts";
import type { Mine, ScreenEvent, Tab, Touch } from "./types.ts";
import { closeDialog, confirmDialog, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* The browser that Claude uses, on this screen. You look at it, or you take control: then your mouse, finger and keys work in it, and Claude's browser tools wait. */

export const browserPanel = () => { const v = get().view!; panel("Browser", <Browser id={v.id} />, { kind: "web", doc: true }); };
/** Opens the panel, and asks for control at once. */
export const takeBrowser = () => { const v = get().view!; if (mine?.id === v.id) mine.take(); else panel("Browser", <Browser id={v.id} takes />, { kind: "web", doc: true }); };
const leave = () => { if (dialog().open) closeDialog(); else leaveReview(); };

/** Only a session that is open here has a browser that you can see. The others say how to get one. */
function Browser({ id, takes }: { id: string; takes?: boolean }) {
  const s = useView((v) => v.session)!;
  if (s.control === "full") return <Screen id={id} profile={s.profile} takes={takes} />;
  if (s.control === "resume") return <div className="screen"><Guide title="This session is closed" text="Your message opens it again. The page shows here, live, and you can take over at any time, for example to log in." /></div>;
  return <div className="screen"><Soft>{s.control === "background" ? "This session runs in the background, so its browser cannot be shown." : "This session is open in another program, so its browser cannot be shown."} Take this session over to use its browser here.</Soft>
    {(s.control === "background" || s.held) && <div className="keys"><button className="btn primary" type="button" onClick={(e) => takeOver(s, e.currentTarget)}>Take over</button></div>}</div>;
}
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** Sends a message to this session. What you wrote in the message box stays there. */
function tell(button: HTMLButtonElement | null, text: string, then?: () => void): void {
  const v = get().view!, s = v.session!;
  if (v.pending.length) return toast("Answer Claude first. Then try again.");
  askFirst(s, () => attempt(button, async () => {
    await freeBrowser(v.id); // its browser can be gone while you had control, and Claude could not open the next one
    await call(`/api/sessions/${v.id}/message`, { profile: s.profile, mode: s.control === "full" ? v.mode : store.get("mode", "default"), text }); answeredIn(v.id); then?.(); }));
}
/** No browser is open: what this is for, and a start. */
function Guide({ title, text, own }: { title: string; text: string; /** It is your own Chrome. */ own?: boolean }) {
  const [sent, setSent] = useState(false);
  const start = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, what = String(new FormData(form).get("what")).trim();
    if (what) tell(form.querySelector("button"), `Use ${own ? "my own Chrome" : "your browser"} for this: ${what}${/[.!?]$/.test(what) ? "" : "."} If the page needs something that only I can do, such as a login, ask me and I do it in the Browser panel.`, () => { form.reset(); setSent(true); });
  };
  return <div className="guide"><h4>{title}</h4><p>{text}</p>
    <form onSubmit={start}><input name="what" required maxLength={4_000} aria-label="Website, and what Claude does there" placeholder="shop.example.com, check my last order" autoComplete="off" autoCapitalize="off" /><button className="btn primary" type="submit">Ask Claude</button></form>
    {sent && <p role="status">Sent. The page shows here when Claude opens it.</p>}
  </div>;
}

type Control = "claude" | "wait" | "you";
/** The open panel, for the question card: your answer also gives the browser back. */
let mine: { id: string; giveBack: () => Promise<boolean>; take: () => void } | null = null;
/** False when a password is still in the page. Then you keep control, and Claude does not get your answer yet. */
export const freeBrowser = (id: string): Promise<boolean> => (mine?.id === id ? mine.giveBack() : Promise.resolve(true));

const NAMED = /^(Enter|Tab|Backspace|Delete|Escape|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|F([1-9]|1[0-2]))$/;
/** Null: this key stays with your own browser. On a Mac, Cmd counts as Ctrl: the browser runs on Linux. */
function toTouch(e: React.KeyboardEvent): Touch | null {
  const { key } = e, strong = e.ctrlKey || e.metaKey;
  if (key.length === 1 && !strong) return { t: "type", text: key }; // with Shift, and with Option on a Mac, it is the right letter already
  if (!NAMED.test(key) && !(strong && /^[acxzy]$/i.test(key))) return null; // Cmd+V comes as a paste
  return { t: "key", key: `${strong ? "Control+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${key.length === 1 ? key.toLowerCase() : key}` };
}

/** The last two steps of Claude in its browser. `live`: it is on the last one now. */
function useSteps(): { live: boolean; now: string; last: string; before: string } {
  const log = useView((v) => v.log);
  return useMemo(() => {
    const found: { now: string; past: string }[] = []; let live = false;
    for (let b = log.blocks.length - 1; b >= 0 && found.length < 2; b--) {
      const block = log.blocks[b];
      if (block.kind === "user" && !block.queued && found.length) break;
      if (block.kind !== "steps") continue;
      for (let t = block.tools.length - 1; t >= 0 && found.length < 2; t--) {
        const words = block.tools[t].failed ? null : stepWords(block.tools[t].name, block.tools[t].detail); // a refused step opened nothing
        if (words) { if (!found.length) live = block.live && t === block.tools.length - 1; found.push(words); }
      }
    }
    return { live, now: found[0]?.now ?? "", last: found[0]?.past ?? "", before: found[1]?.past ?? "" };
  }, [log]);
}

function Screen({ id, profile, takes = false }: { id: string; profile: string; takes?: boolean }) {
  const [tabs, setTabs] = useState<{ list: Tab[]; shown: number } | null>(null), [control, setControl] = useState<Control>("claude"), [size, setSize] = useState({ width: 0, height: 0 });
  const shown = tabs?.list.find((t) => t.id === tabs.shown);
  const [error, setError] = useState(""), [lost, setLost] = useState(false), [secret, setSecret] = useState(false), [large, setLarge] = useState(false), [hide, setHide] = useState(false), [about, setAbout] = useState({ logins: false, remote: false, others: [] as string[], hidden: false, mine: { chromes: [] } as Mine }), /** Claude works in your own Chrome. */ has = about.mine.has;
  const [menu, setMenu] = useState(false), [writes, setWrites] = useState(false), /** You write another address. */ [goes, setGoes] = useState(false), /** The page gets the size of this phone while you have control. */ [fits, setFits] = useState(() => slim() && !fine());
  const steps = useSteps(), busy = useView((v) => v.session?.status === "busy"), question = useView((v) => v.pending.find((p) => handoffOf(p))), /** Your answer to this one is on its way. */ [gone, setGone] = useState("");
  const handoff = question && question.requestId !== gone ? handoffOf(question) : "", site = siteOf(handoff);
  const lostAt = useApp((s) => s.sessions.find((x) => x.id === id)?.lost);
  const view = useRef(""), picture = useRef<HTMLImageElement>(null), frame = useRef<HTMLDivElement>(null), /** You had control when the connection broke. */ again = useRef(takes), now = useRef<Control>("claude");
  /** The first picture can come before its place is on the screen, so it is drawn from here. */
  const newest = useRef<{ src: string; ratio: number; seen: () => void } | null>(null);
  const draw = () => { const img = picture.current, p = newest.current; if (!img || !p) return; img.onload = img.onerror = p.seen; img.src = p.src; img.style.setProperty("--ratio", String(p.ratio)); };
  const paint = useCallback((img: HTMLImageElement | null) => { picture.current = img; draw(); }, []);
  const post = (body: object) => call<{ secret?: true }>(`/api/sessions/${id}/touch`, { view: view.current, ...body });

  /* A phone opens its keyboard only for a real text field, and only during your tap. So a tap goes to this hidden one, and what changes in it goes to the page. */
  const pad = useRef<HTMLTextAreaElement>(null), padText = useRef(BLANK), /** Taps without an answer yet: did it land in a text field? */ asked = useRef(0), tapped = useRef(false);
  const isTyping = () => document.activeElement === pad.current && pad.current !== null;
  /** The cursor in the page went somewhere else, so what you typed before does not count any more. */
  const blank = () => { if (!isTyping()) return; const p = pad.current!; p.value = padText.current = BLANK; p.setSelectionRange(BLANK.length, BLANK.length); };
  /** The hidden field lies where you tapped, so the phone keeps that place above its keyboard. */
  const openKeyboard = (e?: { clientX: number; clientY: number }) => {
    const p = pad.current!, img = picture.current!, r = img.getBoundingClientRect(), box = frame.current!, b = box.getBoundingClientRect(), inside = (n: number, all: number) => Math.max(0, Math.min(n, all));
    if (e) { p.style.left = `${r.left - b.left + box.scrollLeft + inside(e.clientX - r.left, r.width - 2)}px`; p.style.top = `${r.top - b.top + box.scrollTop + inside(e.clientY - r.top - 10, r.height - 22)}px`; }
    p.focus(); blank();
  };
  const onPad = () => {
    const now = pad.current!.value, { back, text, moved } = typed(padText.current, now);
    padText.current = now;
    for (let n = 0; n < back; n++) void send({ t: "key", key: "Backspace" });
    if (text) void send({ t: "type", text });
    if (moved || isUsedUp(now)) blank();
  };

  /* One request at a time, so everything arrives in the order you did it. What comes meanwhile goes together in the next one. */
  const waiting = useRef<Touch[]>([]), sending = useRef(false);
  const send = async (e: Touch) => {
    const list = waiting.current, last = list.at(-1);
    if (e.t === "move" && last?.t === "move") list[list.length - 1] = e;
    else if (e.t === "wheel" && last?.t === "wheel") list[list.length - 1] = { ...e, dx: last.dx + e.dx, dy: last.dy + e.dy };
    else if (e.t === "type" && last?.t === "type" && last.text.length + e.text.length < 4_000) list[list.length - 1] = { t: "type", text: last.text + e.text };
    else list.push(e);
    if (sending.current) return;
    sending.current = true;
    try { while (waiting.current.length) await post({ events: waiting.current.splice(0, 100) }); } catch (x) { waiting.current = []; asked.current = 0; if (!lost) setError(message(x)); }
    sending.current = false;
  };

  useEffect(() => {
    let source: EventSource | null = null, retry: ReturnType<typeof setTimeout>, on = true;
    const open = () => {
      source?.close(); clearTimeout(retry);
      const mine = (source = new EventSource(`/api/sessions/${id}/screen?profile=${profile}`));
      mine.onmessage = (m) => {
        if (source !== mine) return;
        const e: ScreenEvent = JSON.parse(m.data);
        switch (e.type) {
          case "open": view.current = e.view; waiting.current = []; asked.current = 0; setLost(false); setError(""); if (again.current) void post({ control: true }).catch(() => {}); return;
          case "tabs": setTabs({ list: e.tabs, shown: e.shown }); return;
          case "about": setAbout(e); return;
          case "problem": setError(e.text); return;
          // You tapped a button or a link: the keyboard closes again. Only the answer to your last tap counts.
          case "field": asked.current = Math.max(0, asked.current - 1); if (!e.on && !asked.current && isTyping()) frame.current?.focus({ preventScroll: true }); return;
          case "control": now.current = e.control; if (e.control !== "wait") again.current = e.control === "you"; setControl(e.control); setSecret(false); setError(e.text ?? ""); if (e.control === "you") frame.current?.focus({ preventScroll: true }); return;
          case "frame": {
            // The next picture is made only after this one is here, so a slow connection never falls behind.
            newest.current = { src: `data:image/jpeg;base64,${e.data}`, ratio: e.width / e.height, seen: () => { if (source === mine) void post({ events: [{ t: "seen" }] }).catch(() => {}); } };
            draw();
            setSize((s) => (s.width === e.width && s.height === e.height ? s : { width: e.width, height: e.height }));
          }
        }
      };
      mine.onerror = () => {
        if (source !== mine) return;
        mine.close(); setLost(true); now.current = "claude"; setControl("claude");
        // A phone stops the page while you are in another app. The login can have ended too, and only a normal request says so.
        retry = setTimeout(async () => { try { await call(`/api/sessions?profile=${profile}`); if (on) open(); } catch { if (on && !isLogin()) mine.onerror?.(new Event("error")); } }, 2_000);
      };
    };
    const back = () => { if (!document.hidden && source?.readyState === EventSource.CLOSED) open(); };
    open();
    document.addEventListener("visibilitychange", back);
    return () => { on = false; clearTimeout(retry); document.removeEventListener("visibilitychange", back); const s = source, had = now.current !== "claude"; source = null;
      // With a password still in the page nothing is given back: Claude can only close the browser then.
      void (had ? post({ control: false }).then((left) => { if (left.secret) toast("A password may still be in the page. Claude cannot use the browser until you open the Browser panel, take control and give it back."); }, () => {}) : Promise.resolve()).then(() => s?.close());
    };
  }, []);
  const giveBack = async (anyway = false): Promise<boolean> => {
    if (now.current === "claude") return true;
    const left = await post({ control: false, anyway });
    setSecret(left.secret === true);
    return !left.secret;
  };
  const take = () => { if (now.current === "claude") void attempt(null, () => post({ control: true })); };
  useEffect(() => { const own = (mine = { id, giveBack: () => giveBack(), take }); return () => { if (mine === own) mine = null; }; }, []);
  // The card of the question says who has the browser.
  useEffect(() => { set({ drives: control === "you" ? id : "" }); return () => set({ drives: "" }); }, [control]);
  /** Claude gets the browser first, and then your answer. With a password still in the page it gets neither. */
  const answer = (button: HTMLButtonElement, label: string, anyway = false) => attempt(button, async () => {
    const p = question;
    if (p) setGone(p.requestId);
    let done = false;
    try {
      if (!(await giveBack(anyway))) return;
      if (p) { await call(`/api/sessions/${id}/answer`, { requestId: p.requestId, decision: "allow", answers: { [handoffOf(p)]: label } }); answeredIn(id); }
      done = true;
    } finally { if (!done) setGone(""); }
  });

  /* ---------- mouse and finger ---------- */
  const at = (e: { clientX: number; clientY: number }) => {
    const r = picture.current!.getBoundingClientRect(), part = (n: number, all: number) => Math.min(1, Math.max(0, n / all));
    return { x: Math.round(part(e.clientX - r.left, r.width) * size.width), y: Math.round(part(e.clientY - r.top, r.height) * size.height) };
  };
  const finger = useRef<{ x: number; y: number; moved: boolean } | null>(null), clicks = useRef({ at: 0, n: 0, x: 0, y: 0 }), you = control === "you";
  const count = (e: React.PointerEvent) => { const c = clicks.current, near = Math.hypot(e.clientX - c.x, e.clientY - c.y) < 6; clicks.current = { at: Date.now(), n: near && Date.now() - c.at < 400 ? Math.min(3, c.n + 1) : 1, x: e.clientX, y: e.clientY }; return clicks.current.n; };
  const pointer = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 1) return;
      if (e.pointerType === "touch") { tapped.current = false; finger.current = { x: e.clientX, y: e.clientY, moved: false }; return; }
      frame.current!.focus({ preventScroll: true });
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
      void send({ t: "down", ...at(e), right: e.button === 2, count: count(e) });
    },
    onPointerMove: (e: React.PointerEvent) => {
      const f = finger.current;
      if (e.pointerType !== "touch") return void send({ t: "move", ...at(e) });
      if (!f) return;
      const dx = f.x - e.clientX, dy = f.y - e.clientY;
      if (!f.moved && Math.hypot(dx, dy) < 8) return;
      const scale = size.width / picture.current!.getBoundingClientRect().width;
      finger.current = { x: e.clientX, y: e.clientY, moved: true };
      if (large) return;
      // With the keyboard open you see only a part of the page: the picture moves first, and then the page itself.
      const box = frame.current!, was = box.scrollTop; box.scrollTop += dy;
      const left = dy - (box.scrollTop - was);
      if (Math.abs(left) >= 1 || dx) void send({ t: "wheel", ...at(e), dx: Math.round(dx * scale), dy: Math.round(left * scale) });
    },
    onPointerUp: (e: React.PointerEvent) => {
      const f = finger.current; finger.current = null;
      if (e.pointerType !== "touch") return void (e.button !== 1 && send({ t: "up", ...at(e), right: e.button === 2, count: clicks.current.n || 1 }));
      if (!f || f.moved) return;
      const n = count(e); tapped.current = true;
      void send({ t: "down", ...at(e), right: false, count: n }); void send({ t: "up", ...at(e), right: false, count: n });
    },
    // After a tap. An iPhone opens the keyboard here, and not later.
    onClick: (e: React.MouseEvent) => { if (!tapped.current) return; tapped.current = false; openKeyboard(e); asked.current++; void send({ t: "field" }); },
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(), // else the frame takes the cursor, and an open keyboard closes and opens
    onPointerCancel: () => { finger.current = null; },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
  // React listens to the wheel in a way that cannot stop the page from scrolling too.
  useEffect(() => {
    const node = picture.current;
    if (!you || large || !node) return;
    const turn = (e: WheelEvent) => { e.preventDefault(); const k = e.deltaMode ? 40 : 1; void send({ t: "wheel", ...at(e), dx: Math.round(e.deltaX * k), dy: Math.round(e.deltaY * k) }); };
    node.addEventListener("wheel", turn, { passive: false });
    return () => node.removeEventListener("wheel", turn);
  }, [you, large, size]);
  // A login is mostly in the middle of a page.
  useEffect(() => { const box = frame.current; if (large && box) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2; }, [large]);
  const keys = {
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape" && e.shiftKey) { e.preventDefault(); frame.current!.closest(".screen")!.querySelector<HTMLElement>(".giveback")?.focus(); return; }
      const touch = toTouch(e);
      // These change the hidden field, and that change is sent. 229: the keyboard still works on a word.
      if (e.target === pad.current && (touch?.t === "type" || (touch?.t === "key" && touch.key === "Backspace") || e.nativeEvent.keyCode === 229)) return;
      if (touch) { e.preventDefault(); void send(touch); blank(); }
    },
    onPaste: (e: React.ClipboardEvent) => { const text = e.clipboardData.getData("text/plain"); if (text) { e.preventDefault(); void send({ t: "type", text: text.slice(0, 4_000) }); } },
  };

  /** A phone gives the page its own size, so you can read it. The server puts it back before Claude looks. */
  useEffect(() => {
    if (!you || about.remote || has || !shown) return;
    const r = frame.current!.getBoundingClientRect(), side = (n: number) => Math.max(240, Math.min(2_000, Math.round(n)));
    if (fits) { void send({ t: "fit", width: side(r.width), height: side(r.height) }); return () => { if (now.current === "you") void send({ t: "own" }); }; }
  }, [you, fits, about.remote || Boolean(has), !tabs?.list.length]);
  // An iPhone lays its keyboard over the page. The panel ends above it, so the bar and the keys stay in view.
  useEffect(() => {
    const seen = window.visualViewport, box = frame.current?.closest("dialog");
    if (!seen || !box) return;
    const fit = () => { box.style.setProperty("--tall", `${seen.height}px`); box.style.setProperty("--from", `${seen.offsetTop}px`); if (isTyping()) pad.current!.scrollIntoView({ block: "center" }); };
    fit(); seen.addEventListener("resize", fit); seen.addEventListener("scroll", fit);
    return () => { seen.removeEventListener("resize", fit); seen.removeEventListener("scroll", fit); box.style.removeProperty("--tall"); box.style.removeProperty("--from"); };
  }, []);

  const finish = (what: "close" | "clear") => attempt(null, async () => { await call(`/api/sessions/${id}/browser`, { do: what }); toast(what === "close" ? "Browser closed. Its logins are kept." : "Logins deleted."); });
  const askClear = () => confirmDialog("Clear the logins of this session?", "Its browser closes, and its logins, cookies and history are deleted. Claude has to log in again everywhere. Other sessions keep theirs.", "Clear logins", () => finish("clear"));
  const write = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const box = e.currentTarget.querySelector("input")!; if (box.value) void send({ t: "type", text: box.value }); box.value = ""; };
  useBack(you && goes, () => { setGoes(false); frame.current!.focus({ preventScroll: true }); return true; });
  /** For a link from an email, for example. */
  const go = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const url = e.currentTarget.querySelector("input")!.value.trim(); if (url) void send({ t: "go", url: /^https?:\/\//i.test(url) ? url : `https://${url}` }); frame.current!.focus({ preventScroll: true }); };
  const paste = async () => {
    try { const text = await navigator.clipboard.readText(); if (text) void send({ t: "type", text: text.slice(0, 4_000) }); blank(); } catch { setWrites(true); toast("This browser does not give what you copied. Paste it in the text field."); }
  };
  const phone = !fine(), web = /^https?:/.test(shown?.url ?? ""), nav = (to: "back" | "reload") => () => void send({ t: "nav", to });
  const rows: (false | [sign: string, label: string, fn: () => unknown, note?: string])[] = [
    you && phone && ["back", "Back", nav("back")], you && phone && ["reload", "Reload", nav("reload")],
    ["copy", "Copy address", async () => toast((await copyText(shown!.url)) ? "Address copied." : "Could not copy the address.")],
    web && ["out", "Open in my own browser", () => window.open(shown!.url, "_blank", "noopener,noreferrer"), has ? undefined : "A login there does not count for Claude"],
    ["zoom", large ? "Fit" : "Larger", () => setLarge(!large)],
    you && !about.remote && !has && phone && ["phone", fits ? "Show the page as on a computer" : "Show the page as on a phone", () => setFits(!fits)],
    you && phone && ["pencil", writes ? "Hide the text field" : "Write the text first", () => setWrites(!writes), "For a long text, or from a password app"],
    ...(has || about.mine.asks ? [] : about.mine.chromes.filter((c) => c.on)).map((c): [string, string, () => unknown, string] => ["web", useWords(about.mine.chromes, c.name), () => useMine(id, c.id), "It asks you there first"]),
    !about.remote && !has && ["close", "Close Claude's browser", () => finish("close"), "Its logins are kept"],
    about.logins && !has && ["trash", "Clear logins", askClear],
  ];

  if (!shown) return <div className="screen"><div ref={frame} hidden />
    {lost ? <Soft>Connection lost. Trying again…</Soft> : !tabs ? <Soft>Connecting to the browser…</Soft>
      : MineGuide({ id, mine: about.mine }) ?? (has ? <Guide own title={`Claude uses ${has.name}`} text="It works there in tabs of its own. The page shows here, live." />
      : lostAt ? <Guide title="No browser is open" text={`Hwee restarted at ${time(lostAt)}. That closes every browser. Claude can open it again.`} />
      : about.hidden ? <div className="guide"><h4>Hwee cannot find Claude's browser</h4><p>Claude opened one, and may still use it. Hwee looks again every 2 seconds.</p><button className="btn" type="button" onClick={(e) => tell(e.currentTarget, "The Browser panel cannot find your browser. Close it with browser_close, and open the same page again.")}>Ask Claude to open it again</button></div>
      : <Guide title="Send Claude to a website" text="The page shows here, live. You can take over at any time, for example to log in." />)}
    {!lost && tabs && !about.mine.asks && !about.hidden && (!has || has.on) && <MineOffer id={id} mine={about.mine} />}
    {error && <ErrorLine>{error}</ErrorLine>}
    {!lost && tabs && about.logins && !has && <div className="ends"><Small label="Clear logins" sign="trash" title="Deletes the logins, cookies and history of this browser" onClick={askClear} /></div>}
  </div>;
  const [title, note, wait]: [string, string, boolean?] = lost ? ["Connection lost", "Trying again…", true]
    : secret ? ["A password may still be in the page", "Press the login button in the page first, or empty the field. Else Claude can read it."]
    : you ? ["You have control", `Claude waits and cannot look at the page.${fine() ? " Shift+Esc leaves the page." : ""}`]
    : control === "wait" ? ["Claude finishes its step first", "Then you have control.", true]
    : has?.password ? ["A password is in the page", "Claude waits, and sees nothing of this tab. Send it, or empty the field.", true]
    : site ? [`Allow ${site}?`, `A small window in ${has?.name ?? "your Chrome"} asks you.`]
    : handoff ? [handoff, `${fine() ? "Click" : "Tap"} the page to start.`]
    : steps.live && busy ? [`Claude ${steps.now}`, steps.before && `Before that: ${steps.before}`, true]
    : [busy ? "Claude works" : "You are watching", steps.last && `Last step here: ${steps.last}`, busy];
  return <div className="screen">
    {tabs!.list.length > 1 && <div className="webtabs" role="group" aria-label="Tabs">{tabs!.list.map((t) => <button key={t.id} type="button" aria-pressed={t.id === tabs!.shown} title={t.title || t.url} onClick={() => void send({ t: "tab", id: t.id })}>{t.title || t.url}</button>)}</div>}
    <div className="webbar">
      {!phone && <><button className="ico" type="button" aria-label="Back" title="Back" disabled={!you} onClick={nav("back")}><Icon name="back" /></button><button className="ico" type="button" aria-label="Reload" title="Reload" disabled={!you} onClick={nav("reload")}><Icon name="reload" /></button></>}
      {you && goes ? <form onSubmit={go}><input autoFocus defaultValue={shown.url} onFocus={(e) => e.currentTarget.select()} onBlur={() => setGoes(false)} aria-label="Address" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} /></form> : <Address url={shown.url} edit={you ? () => setGoes(true) : undefined} />}
      <button className="ico" type="button" aria-label="More for this page" title="More" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="dots" /></button>
      <button className="ico" type="button" aria-label="Close" title="Close (Esc)" onClick={leave}><Icon name={slim() ? "close" : "shrink"} /></button>
      {menu && <Menu rows={rows.filter((x) => x !== false)} close={() => setMenu(false)} />}
    </div>
    {about.others.length > 0 && <p className="shared"><b>Also in use by {about.others.map((t) => `"${t}"`).join(" and ")}.</b> It is Chrome on your computer, and all sessions share it. Let one session work at a time.</p>}
    <MineLine id={id} mine={about.mine} />
    <div ref={frame} id="screen" className={large ? "large" : undefined} data-control={control} data-asks={handoff && !site && control === "claude" ? "" : undefined} tabIndex={you ? 0 : -1} role={you ? "application" : "img"} aria-label={you ? "The page in Claude's browser. Your keys go there. Shift+Escape leaves it." : "The page in Claude's browser"} onClick={handoff && !site && control === "claude" ? take : undefined} {...(you ? keys : {})}>
      <img ref={paint} alt="" draggable={false} {...(you ? pointer : {})} />
      {you && <textarea ref={pad} defaultValue={BLANK} onInput={onPad} tabIndex={-1} aria-label="Keyboard for the page" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />}
    </div>
    {error && <ErrorLine>{error}</ErrorLine>}
    {you && phone && writes && <form className="writes" autoComplete="off" onSubmit={write}><input type={hide ? "password" : "text"} name="typed" aria-label="Text for the page" placeholder="Text for the field you tapped" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} /><button className="ico" type="button" aria-label={hide ? "Show text" : "Hide text"} aria-pressed={hide} onClick={() => setHide(!hide)}><Icon name="eye" /></button><button className="btn" type="submit">Type it</button></form>}
    {you && phone && !secret && <div className="keys" onMouseDown={(e) => { if (isTyping()) e.preventDefault(); /* the keyboard stays open */ }}>
      {([["Tab", "Tab"], ["Enter", "Enter"], ["Up", "ArrowUp"], ["Down", "ArrowDown"]] as const).map(([name, key]) => <button key={key} className="btn" type="button" aria-label={name} onClick={() => { void send({ t: "key", key }); blank(); }}>{name === "Up" ? <Icon name="up" /> : name === "Down" ? <Icon name="godown" /> : name}</button>)}
      <button className="btn" type="button" onClick={() => void paste()}>Paste</button>
      <button className="btn" type="button" aria-label="Keyboard" onClick={() => openKeyboard()}><Icon name="keyboard" /></button>
    </div>}
    <div className="lead" data-need={you || secret || handoff ? "" : undefined}>
      <i className={wait ? "dot busy" : "dot"} aria-hidden="true" />
      <p aria-live={you || secret || handoff || lost ? "polite" : "off"}><b title={title}>{title}</b>{note && <small>{note}</small>}</p>
      {!lost && <div>{secret ? <><button className="btn" type="button" onClick={(e) => void answer(e.currentTarget, DONE, true)}>{handoff || question ? "Continue anyway" : "Give back anyway"}</button><button className="btn primary" type="button" onClick={() => { setSecret(false); frame.current?.focus({ preventScroll: true }); }}>Back to the page</button></>
        : you ? <button className="btn primary giveback" type="button" onClick={(e) => void answer(e.currentTarget, DONE)}>{handoff || question ? "Done, continue" : "Give back"}</button>
        : control === "wait" ? <button className="btn giveback" type="button" onClick={(e) => void attempt(e.currentTarget, () => giveBack())}>Cancel</button>
        : <>{handoff && <button className="btn" type="button" onClick={(e) => void answer(e.currentTarget, SKIP)}>Skip this</button>}{site ? <button className="btn primary" type="button" onClick={(e) => void answer(e.currentTarget, DONE)}>{DONE}</button> : <button className={handoff ? "btn primary" : "btn"} type="button" onClick={(e) => void attempt(e.currentTarget, () => post({ control: true }))}>Take control</button>}</>}</div>}
    </div>
  </div>;
}
/** The site stands out: before you type a password, that is what you look at. */
function Address({ url, edit }: { url: string; /** You can write another one. */ edit?: () => void }) {
  const at = URL.canParse(url) ? new URL(url) : null, site = at?.host ?? "";
  const text = site ? <><Icon name={at!.protocol === "https:" ? "lock" : "web"} /><span><b>{site}</b>{url.slice(url.indexOf(site) + site.length).replace(/^\/$/, "")}</span></> : <span>{url}</span>;
  return edit ? <button className="address" type="button" title={`${url}\nPress to write another address`} onClick={edit}>{text}</button> : <span className="address" title={url}>{text}</span>;
}
function Menu({ rows, close }: { rows: [sign: string, label: string, fn: () => unknown, note?: string][]; close: () => void }) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    node.current!.querySelector("button")!.focus();
    const away = (e: PointerEvent) => { if (!node.current?.parentElement?.contains(e.target as Node)) close(); };
    addEventListener("pointerdown", away, true);
    return () => removeEventListener("pointerdown", away, true);
  }, []);
  const back = () => node.current?.parentElement?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
  useBack(true, () => { back(); close(); return true; });
  const key = (e: React.KeyboardEvent) => {
    const all = [...node.current!.querySelectorAll("button")], at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all.at((at + (e.key === "ArrowDown" ? 1 : -1)) % all.length)!.focus(); }
  };
  return <div ref={node} className="webmenu" onKeyDown={key}>{rows.map(([sign, label, fn, note]) => <button key={label} type="button" data-end={sign === "close" ? "" : undefined} onClick={() => { back(); close(); void fn(); }}><Icon name={sign} /><span>{label}{note && <small>{note}</small>}</span></button>)}</div>;
}
