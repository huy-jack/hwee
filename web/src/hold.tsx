import { useEffect, useRef, useState } from "react";
import type { Box } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { toast } from "./state.ts";
import { SHORT, talkSends } from "./talk.ts";
import { clock, type useVoice } from "./voice.tsx";

/** So far above or below the button, the release throws the recording away. */
const AWAY = 60;
/** On a phone: hold it, speak, release it. The small button beside it brings the message box back. */
export function HoldButton({ voice, hold, goes, label, write }: { voice: ReturnType<typeof useVoice>; hold: Box["hold"]; goes: boolean; label: string; write: () => void }) {
  const { step, seconds } = voice, finger = useRef<{ id: number; at: number } | null>(null), [away, setAway] = useState(false), last = useRef(hold);
  useEffect(() => { last.current = hold; });
  const end = (how: "send" | "keep" | "drop") => { if (!finger.current) return; finger.current = null; setAway(false); last.current(how); };
  // A call or another app takes the screen: what you said stays, and it is not sent.
  useEffect(() => { const leave = () => end("keep"); addEventListener("blur", leave); return () => removeEventListener("blur", leave); }, []);
  const isAway = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY < r.top - AWAY || e.clientY > r.bottom + AWAY; };
  const says = goes ? "Sending…" : step === "asks" ? "Starting the microphone…" : step === "hears" ? (away ? "Release to discard" : talkSends() ? "Release to send" : "Release to write") : step === "writes" ? "Writing it down…" : step === "again" ? "Send it again" : label;
  return <>
    {step === "again" ? <button className="ico" type="button" aria-label="Discard the recording" onClick={voice.drop}><Icon name="close" /></button>
      : <button className="ico" type="button" aria-label="Write a message" disabled={step !== "off" || goes} onClick={write}><Icon name="keyboard" /></button>}
    <button className="holdit" type="button" data-step={goes ? "writes" : away ? "away" : step} aria-describedby="holdhint"
      onPointerDown={(e) => {
        if (finger.current || goes || e.button !== 0 || step !== "off") return;
        e.currentTarget.setPointerCapture(e.pointerId); // the release counts, wherever the finger is then
        if (hold("start")) { finger.current = { id: e.pointerId, at: Date.now() }; navigator.vibrate?.(10); }
      }}
      onPointerMove={(e) => { if (finger.current?.id === e.pointerId) setAway(isAway(e)); }}
      onPointerUp={(e) => {
        if (finger.current?.id !== e.pointerId) return;
        const short = Date.now() - finger.current.at < SHORT;
        if (short) toast("Hold the button while you speak, and release it at the end.");
        end(short || isAway(e) ? "drop" : "send");
      }}
      onPointerCancel={() => end("keep")} onContextMenu={(e) => e.preventDefault()}
      // Without a finger, as a screen reader or a keyboard does it: once to start, once more to end.
      onClick={(e) => { if (step === "again") voice.press(); else if (e.detail === 0 && !finger.current) { if (step === "off") hold("start"); else if (step === "hears") hold("send"); } }}>
      <Icon name={step === "again" ? "reload" : away ? "close" : "mic"} />{step === "hears" && <time>{clock(seconds)}</time>}<span>{says}</span>
    </button>
    <span id="holdhint" className="offscreen">Slide your finger away to discard</span>
  </>;
}
