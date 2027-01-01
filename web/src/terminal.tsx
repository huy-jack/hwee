import { useEffect, useRef, useState } from "react";
import { attempt, call, copyText, message } from "./api.ts";
import { boxes, write } from "./boxes.ts";
import type { FromFrame, ToFrame } from "./frame.ts";
import { Icon } from "./icons.tsx";
import { leaveReview } from "./layout.tsx";
import { dialog, fine, shortPath } from "./lib.ts";
import { showLogin } from "./route.ts";
import { get, toast, useView } from "./state.ts";
import { fenced } from "./text.ts";
import type { TerminalInfo } from "./types.ts";
import { closeDialog, confirmDialog, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* Your terminals. Each one runs on the computer, also when no page shows it. The screen itself is in a frame (frame.ts). */

/** The one that you looked at last, for each session. */
const last = new Map<string, string>();
export const terminalPanel = (text?: string) => { const { id } = get().view!; panel("Terminal", <Terminals id={id} text={text} />, { kind: "term", doc: true }); };
const isShown = () => get().review?.kind === "term";
export function toggleTerminal(): void { if (isShown()) leaveReview(); else terminalPanel(); }
const leave = () => { if (isShown()) leaveReview(); else if (dialog().open) closeDialog(); };

function Terminals({ id, text }: { id: string; text?: string }) {
  const s = useView((v) => v.session)!, [all, setAll] = useState<TerminalInfo[] | null>(null), [shown, setShown] = useState(last.get(id) ?? ""), [error, setError] = useState(""), [lost, setLost] = useState(false), [ends, setEnds] = useState<{ code: number } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null), begun = useRef(false), own = (all ?? []).filter((t) => t.session === id), others = (all ?? []).filter((t) => t.session !== id), now = all?.find((t) => t.id === shown);
  const show = (to: string) => { if (to) last.set(id, to); else last.delete(id); setShown(to); setLost(false); setEnds(null); };
  const look = async () => { try { const { terminals } = await call<{ terminals: TerminalInfo[] }>("/api/terminals"); setAll(terminals); setError(""); return terminals; } catch (e) { setError(message(e)); return null; } };
  const open = async (text?: string) => { const t = await call<TerminalInfo>("/api/terminals/open", { session: id, profile: s.profile, cwd: s.cwd, text }); setAll((was) => [...(was ?? []), t]); show(t.id); };
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    void look().then(async (list) => {
      if (!list) return;
      const mine = list.filter((t) => t.session === id);
      if (text || !mine.length) await attempt(null, () => open(text));
      else if (!list.some((t) => t.id === shown)) show(mine.at(-1)!.id);
    });
  }, []);
  // Another device can open and close them too.
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void look(); }, 5_000); return () => clearInterval(t); }, []);
  const gone = (t: string) => { const rest = own.filter((x) => x.id !== t); setAll((was) => was && was.filter((x) => x.id !== t)); if (t !== shown) return; if (rest.length) show(rest.at(-1)!.id); else { show(""); leave(); } };

  const say = (m: ToFrame) => frame.current?.contentWindow?.postMessage(m, location.origin);
  /** Puts it in the message box. Claude gets nothing of a terminal by itself. */
  const ask = (what: string) => {
    if (!what.trim()) return toast("The terminal is empty.");
    const box = boxes.session, had = box?.text.value.trim();
    if (!box) return toast("There is no message box now. If a question is open, answer it first.");
    if (!isShown()) closeDialog(); // on a phone the message box is under this panel
    write(box, `${had ? `${had}\n\n` : ""}From my terminal:\n${fenced(what)}\n`);
  };
  useEffect(() => {
    const hear = ({ source, origin, data: m }: MessageEvent<FromFrame & { terminal: string }>) => {
      if (origin !== location.origin || !source || source !== frame.current?.contentWindow || m.terminal !== shown) return;
      switch (m.type) {
        case "line": if (m.state === "login") return showLogin(); if (m.state === "gone") { if (m.text) return setError(m.text); toast("This terminal is closed."); return gone(m.terminal); } if (m.state === "open" && lost) void look(); return setLost(m.state === "lost");
        case "name": return setAll((was) => was && was.map((t) => (t.id === shown ? { ...t, name: m.name, busy: m.busy } : t)));
        case "exit": return m.odd ? setEnds({ code: m.code }) : gone(m.terminal);
        case "untyped": return toast("The command is not typed: this kind of shell would run its lines at once.");
        case "key": if (isShown()) boxes.session?.text.focus(); return leave(); // first the focus: else it goes to the button in the header
        case "text": if (m.why === "ask") return ask(m.text); if (!m.text) return toast("Select some text in the terminal first."); return void copyText(m.text).then((ok) => toast(ok ? "Copied." : "Could not copy."));
      }
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  });
  const close = (t: TerminalInfo) => { const end = () => attempt(null, async () => { await call("/api/terminals/close", { id: t.id }); gone(t.id); }); if (t.busy || t.unsure) confirmDialog("Close this terminal?", t.busy ? `"${t.name}" still runs in it. It ends.` : "What still runs in it ends too.", "Close terminal", end); else void end(); };
  const tab = (t: TerminalInfo) => <span key={t.id} className="termtab" data-on={t.id === shown || undefined}><button type="button" role="tab" aria-selected={t.id === shown} title={shortPath(t.cwd)} onClick={() => { show(t.id); }}>{t.name}{t.busy && <i role="img" aria-label="A program runs" />}</button><button type="button" aria-label={`Close ${t.name}`} onClick={() => close(t)}><Icon name="close" /></button></span>;
  return <div className="term">
    <div className="termtabs"><div role="tablist" aria-label="Terminals of this session">{own.map(tab)}</div><button className="ico" type="button" aria-label="New terminal" title="New terminal" onClick={(e) => void attempt(e.currentTarget, () => open())}><Icon name="plus" /></button>
      {others.length > 0 && <select aria-label="Terminals of other sessions" value={others.some((t) => t.id === shown) ? shown : ""} onChange={(e) => { if (e.target.value) show(e.target.value); }}><option value="">{others.length === 1 ? "1 other terminal" : `${others.length} other terminals`}</option>{others.map((t) => <option key={t.id} value={t.id}>{`${t.name}, ${titleOf(t.session)}`}</option>)}</select>}
    </div>
    {error && <ErrorLine>{error}</ErrorLine>}
    {lost && <Soft>Connection lost. Trying again…</Soft>}
    {ends && <div className="lead"><p>{ends.code === 137 ? "This terminal was ended by force. Often it used too much memory." : `The shell ended at its start, with code ${ends.code}.`}</p><button className="btn" type="button" onClick={() => gone(shown)}>Close</button></div>}
    {now && <iframe key={now.id} ref={frame} src={`/terminal.html#${now.id}`} title={`Terminal, ${now.name}`} onLoad={() => { if (fine()) { frame.current?.focus(); say({ type: "focus" }); } }} />}
    {all && !now && !error && <Soft>No terminal is open in this session.</Soft>}
    {now && !ends && <div className="keys"><Small label="Ask Claude" sign="note" title="Puts the text you selected, or else what you see, in the message box" onMouseDown={(e) => e.preventDefault()} onClick={() => say({ type: "take", why: "ask" })} /><Small label="Copy" sign="copy" title="Copies the text you selected" onMouseDown={(e) => e.preventDefault()} onClick={() => say({ type: "take", why: "copy" })} />{others.includes(now) && <Small label="Close" sign="close" onClick={() => close(now)} />}<small>{fine() ? "Shift+Esc leaves it. It goes on when you close this panel." : "It goes on when you close this panel."}</small></div>}
  </div>;
}
const titleOf = (id: string) => get().sessions.find((s) => s.id === id)?.title ?? "another session";
