import { useEffect, useRef, useState } from "react";
import { boxes } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { $, fine } from "./lib.ts";
import { get } from "./state.ts";
import { quoted } from "./text.ts";

/* Reply to one part of an answer: choose the text, press the button, and it stands in the message box as a quote. */

type Chosen = { text: string; /** Where the button goes. Null: at its fixed place, because a phone shows its own menu beside the text. */ at: { x: number; y: number } | null };
const answerOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest("#log > .md, #partial > .md");
/** What you chose in Claude's text. Null: nothing, or a part of it is something else. */
function chosen(): Chosen | null {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount || !boxes.session || !answerOf(s.anchorNode) || !answerOf(s.focusNode)) return null;
  const range = s.getRangeAt(0), text = s.toString().trim();
  if (!text) return null;
  if (fine()) {
    const log = $("#log")!.getBoundingClientRect(), r = [...range.getClientRects()].findLast((x) => x.width > 0) ?? range.getBoundingClientRect();
    return { text, at: { x: Math.min(Math.max(r.right, log.left + 80), log.right - 80), y: Math.min(Math.max(r.bottom + 6, log.top + 6), log.bottom - 44) } };
  }
  // A long press chooses one word. You mean the paragraph, the line of the list or the cell around it.
  const start = range.startContainer, part = /\s/.test(text) ? null : (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>("li, p, td, th, h1, h2, h3, h4, blockquote");
  return { text: part?.innerText.trim() || text, at: null };
}
export function QuoteButton() {
  const [now, setNow] = useState<Chosen | null>(null), down = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // A tap on the button takes the choice away before the button hears of it, so the button stays a moment.
    const look = () => { clearTimeout(timer); const c = chosen(); if (!c) timer = setTimeout(() => setNow(null), fine() ? 0 : 300); else if (!down.current) setNow(c); };
    const press = (e: PointerEvent) => { down.current = e.pointerType === "mouse"; }, release = () => { if (down.current) { down.current = false; setTimeout(look); } }; // not while the mouse still draws
    const log = $("#log")!, hide = () => { if (fine()) setNow(null); };
    document.addEventListener("selectionchange", look); addEventListener("pointerdown", press); addEventListener("pointerup", release); addEventListener("pointercancel", release); log.addEventListener("scroll", hide, { passive: true });
    return () => { clearTimeout(timer); document.removeEventListener("selectionchange", look); removeEventListener("pointerdown", press); removeEventListener("pointerup", release); removeEventListener("pointercancel", release); log.removeEventListener("scroll", hide); };
  }, []);
  const use = () => {
    const box = boxes.session;
    setNow(null);
    if (!box || !now || !get().view) return;
    getSelection()?.removeAllRanges();
    box.text.value = quoted(box.text.value, now.text); box.changed();
    box.text.focus(); box.text.setSelectionRange(box.text.value.length, box.text.value.length); box.text.scrollTop = box.text.scrollHeight;
  };
  return now && <div id="quote" className={now.at ? "near" : undefined} style={now.at ? { left: now.at.x, top: now.at.y } : undefined}><button className="btn" type="button" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={use}><Icon name="reply" />Reply to this</button></div>;
}
