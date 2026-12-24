import { useEffect, useRef, useState } from "react";
import { takeOver } from "./actions.tsx";
import { attempt, call, message } from "./api.ts";
import { boxes, write } from "./boxes.ts";
import { fine, isLogin } from "./lib.ts";
import { Icon } from "./icons.tsx";
import { get, toast, useApp, useView } from "./state.ts";
import type { ScreenEvent, Tab, Touch } from "./types.ts";
import { closeDialog, confirmDialog, CopyButton, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* The browser that Claude uses, on this screen. You look at it, or you take control: then your mouse, finger and keys work in it, and Claude's browser tools wait. */

export const browserPanel = () => { const v = get().view!; panel("Browser", <Browser id={v.id} />, { kind: "web", doc: true }); };

/** Only a session that is open here has a browser that you can see. The others say how to get one. */
function Browser({ id }: { id: string }) {
  const s = useView((v) => v.session)!;
  if (s.control === "full") return <Screen id={id} profile={s.profile} />;
  if (s.control === "resume") return <div className="screen"><Guide first="This session is closed. Your next message opens it again." /></div>;
  return <div className="screen"><Soft>{s.control === "background" ? "This session runs in the background, so its browser cannot be shown." : "This session is open in another program, so its browser cannot be shown."} Take this session over to use its browser here.</Soft>
    {(s.control === "background" || s.held) && <div className="keys"><button className="btn primary" type="button" onClick={(e) => takeOver(s, e.currentTarget)}>Take over</button></div>}</div>;
}
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** No browser is open: what this is for, and a start. */
function Guide({ first }: { first: string }) {
  const start = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), site = String(f.get("site")).trim(), what = String(f.get("what")).trim(), had = boxes.session?.text.value.trim();
    if (!boxes.session) return toast("Close the question first, then try again.");
    closeDialog(); // on a phone the message box is under this panel
    write(boxes.session, `${had ? `${had}\n\n` : ""}Open ${site} in your browser.${what ? ` ${what}` : ""}${/[.!?]$/.test(what || ".") ? "" : "."} If it needs a login, ask me and I do it in the Browser panel.`);
  };
  return <div className="guide">
    <p>{first}</p>
    <ol><li>Ask Claude to open a website.</li><li>The page shows here, live.</li><li>When it needs a login, press <b>Take control</b>, log in, then <b>Give back</b>.</li></ol>
    <form onSubmit={start}>
      <label>Website<input name="site" required maxLength={2_000} placeholder="shop.example.com" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} /></label>
      <label>What should Claude do there?<input name="what" maxLength={2_000} placeholder="Check that my last order was sent" autoComplete="off" /></label>
      <button className="btn primary" type="submit">Put in message box</button><small>It is not sent yet.</small>
    </form>
  </div>;
}

type Control = "claude" | "wait" | "you";
/** The open panel, for the question card: your answer also gives the browser back. */
let mine: { id: string; giveBack: () => Promise<boolean> } | null = null;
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

function Screen({ id, profile }: { id: string; profile: string }) {
  const [tabs, setTabs] = useState<{ list: Tab[]; shown: number } | null>(null), [control, setControl] = useState<Control>("claude"), [size, setSize] = useState({ width: 0, height: 0 });
  const [error, setError] = useState(""), [lost, setLost] = useState(false), [secret, setSecret] = useState(false), [large, setLarge] = useState(false), [hide, setHide] = useState(false), [about, setAbout] = useState({ logins: false, remote: false, others: [] as string[] });
  const lostAt = useApp((s) => s.sessions.find((x) => x.id === id)?.lost);
  const view = useRef(""), picture = useRef<HTMLImageElement>(null), frame = useRef<HTMLDivElement>(null), /** You had control when the connection broke. */ again = useRef(false), now = useRef<Control>("claude");
  const post = (body: object) => call<{ secret?: true }>(`/api/sessions/${id}/touch`, { view: view.current, ...body });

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
    try { while (waiting.current.length) await post({ events: waiting.current.splice(0, 100) }); } catch (x) { waiting.current = []; if (!lost) setError(message(x)); }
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
          case "open": view.current = e.view; waiting.current = []; setLost(false); setError(""); if (again.current) void post({ control: true }).catch(() => {}); return;
          case "tabs": setTabs({ list: e.tabs, shown: e.shown }); return;
          case "about": setAbout(e); return;
          case "problem": setError(e.text); return;
          case "control": now.current = e.control; if (e.control !== "wait") again.current = e.control === "you"; setControl(e.control); setSecret(false); setError(e.text ?? ""); if (e.control === "you") frame.current?.focus({ preventScroll: true }); return;
          case "frame": {
            const img = picture.current;
            if (!img) return;
            // The next picture is made only after this one is here, so a slow connection never falls behind.
            img.onload = img.onerror = () => { if (source === mine) void post({ events: [{ t: "seen" }] }).catch(() => {}); };
            img.src = `data:image/jpeg;base64,${e.data}`;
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
  useEffect(() => { const own = (mine = { id, giveBack: () => giveBack() }); return () => { if (mine === own) mine = null; }; }, []);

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
      frame.current!.focus({ preventScroll: true });
      if (e.pointerType === "touch") { finger.current = { x: e.clientX, y: e.clientY, moved: false }; return; }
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
      if (!large) void send({ t: "wheel", ...at(e), dx: Math.round(dx * scale), dy: Math.round(dy * scale) });
    },
    onPointerUp: (e: React.PointerEvent) => {
      const f = finger.current; finger.current = null;
      if (e.pointerType !== "touch") return void (e.button !== 1 && send({ t: "up", ...at(e), right: e.button === 2, count: clicks.current.n || 1 }));
      if (!f || f.moved) return;
      const n = count(e);
      void send({ t: "down", ...at(e), right: false, count: n }); void send({ t: "up", ...at(e), right: false, count: n });
    },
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
      if (touch) { e.preventDefault(); void send(touch); }
    },
    onPaste: (e: React.ClipboardEvent) => { const text = e.clipboardData.getData("text/plain"); if (text) { e.preventDefault(); void send({ t: "type", text: text.slice(0, 4_000) }); } },
  };

  const finish = (what: "close" | "clear") => attempt(null, async () => { await call(`/api/sessions/${id}/browser`, { do: what }); toast(what === "close" ? "Browser closed. Its logins are kept." : "Logins deleted."); });
  const askClear = () => confirmDialog("Clear the logins of this session?", "Its browser closes, and its logins, cookies and history are deleted. Claude has to log in again everywhere. Other sessions keep theirs.", "Clear logins", () => finish("clear"));
  const shown = tabs?.list.find((t) => t.id === tabs.shown), web = /^https?:/.test(shown?.url ?? "");
  const write = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const box = e.currentTarget.querySelector("input")!; if (box.value) void send({ t: "type", text: box.value }); box.value = ""; };
  /** For a link from an email, for example. */
  const go = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const url = e.currentTarget.querySelector("input")!.value.trim(); if (url) void send({ t: "go", url: /^https?:\/\//i.test(url) ? url : `https://${url}` }); frame.current!.focus({ preventScroll: true }); };
  return <div className="screen">
    {tabs && tabs.list.length > 1 && <select aria-label="Tab" value={tabs.shown} onChange={(e) => void send({ t: "tab", id: Number(e.target.value) })}>{tabs.list.map((t) => <option key={t.id} value={t.id}>{t.title || t.url}</option>)}</select>}
    {shown && <div className="where">{you ? <form onSubmit={go}><input key={shown.url} defaultValue={shown.url} aria-label="Address" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} /></form> : <span title={shown.url}>{shown.url}</span>}<CopyButton label="Copy address" text={() => shown.url} />{web && <a className="copy" href={shown.url} target="_blank" rel="noreferrer" title="Opens in your own browser. A login there does not count for Claude."><Icon name="out" /><span>Open here</span></a>}</div>}
    {lost ? <Soft>Connection lost. Trying again…</Soft> : !tabs ? <Soft>Connecting to the browser…</Soft> : !tabs.list.length && <Guide first={lostAt ? `The dashboard restarted at ${time(lostAt)}. That closes every browser. Claude can open it again.` : "No browser is open in this session now."} />}
    {about.others.length > 0 && <p className="shared"><b>Also in use by {about.others.map((t) => `"${t}"`).join(" and ")}.</b> It is Chrome on your computer, and all sessions share it. Let one session work at a time.</p>}
    {error && <ErrorLine>{error}</ErrorLine>}
    <div className="lead" hidden={(!shown && control === "claude") || lost}>
      {you ? <p><b>You have control.</b> Claude waits. Log in completely, then give the browser back.{fine() && " Click the page to type in it. Shift+Esc leaves it."}</p> : <p>{control === "wait" ? "Claude finishes its step in the browser first…" : "You only watch. Take control to log in, click or type."}</p>}
      {control === "claude" ? <button className="btn primary" type="button" onClick={(e) => void attempt(e.currentTarget, () => post({ control: true }))}>Take control</button> : <button className="btn giveback" type="button" onClick={(e) => void attempt(e.currentTarget, () => giveBack())}>{you ? "Give back" : "Cancel"}</button>}
    </div>
    {secret && <div className="ask"><h3>A password may still be in the page</h3><p>Claude can read every field. Press the login button in the page first, or empty the field.</p><div className="actions"><button className="btn bad" type="button" onClick={(e) => void attempt(e.currentTarget, () => giveBack(true))}>Give back anyway</button><button className="btn primary" type="button" onClick={() => setSecret(false)}>Keep control</button></div></div>}
    <div ref={frame} id="screen" className={large ? "large" : undefined} hidden={!shown} data-control={control} tabIndex={you ? 0 : -1} role={you ? "application" : "img"} aria-label={you ? "The page in Claude's browser. Your keys go there. Shift+Escape leaves it." : "The page in Claude's browser"} {...(you ? keys : {})}>
      <img ref={picture} alt="" draggable={false} {...(you ? pointer : {})} />
    </div>
    {you && <form autoComplete="off" onSubmit={write}><input type={hide ? "password" : "text"} name="typed" aria-label="Text for the page" placeholder="Text for the field you tapped" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} /><button className="btn" type="submit">Type it</button></form>}
    {shown && <div className="keys">
      {you && <>
        {[["Tab", "Tab"], ["Enter", "Enter"], ["Backspace", "Backspace"], ["Up", "ArrowUp"], ["Down", "ArrowDown"]].map(([name, key]) => <button key={key} className="btn" type="button" onClick={() => void send({ t: "key", key })}>{name}</button>)}
        <Small label={hide ? "Show text" : "Hide text"} sign="eye" onClick={() => setHide(!hide)} />
        <Small label="Back" sign="back" onClick={() => void send({ t: "nav", to: "back" })} /><Small label="Reload" sign="reload" onClick={() => void send({ t: "nav", to: "reload" })} />
      </>}
      <Small label={large ? "Fit" : "Larger"} sign="zoom" onClick={() => setLarge(!large)} />
    </div>}
    {!lost && tabs && ((shown && !about.remote) || about.logins) && <div className="keys ends">
      {shown && !about.remote && <Small label="Close browser" sign="close" title="Its logins are kept" onClick={() => void finish("close")} />}
      {about.logins && <Small label="Clear logins" sign="trash" title="Deletes the logins, cookies and history of this browser" onClick={askClear} />}
    </div>}
  </div>;
}
