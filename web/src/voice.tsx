import { useEffect, useRef, useState } from "react";
import { attempt, call } from "./api.ts";
import { Icon } from "./icons.tsx";
import { fine } from "./lib.ts";
import { hushSpeech } from "./speak.tsx";
import { toast } from "./state.ts";
import { talkKeyName } from "./talk.ts";

/* Speech to text: the page records, the server writes the words, and they go in the message box. Only the key you hold can also send them. */

/** What the speech model takes. The server has the same two numbers in `src/voices.ts`. */
const RATE = 16_000, MAX_SECONDS = 120;
/** `again`: the server did not take the recording, and it is still here. */
type Step = "off" | "asks" | "hears" | "writes" | "again";
type Talk = { gone: boolean; recorder?: MediaRecorder; stream?: MediaStream; clock?: ReturnType<typeof setInterval>; sound?: ArrayBuffer; /** Send the message after it. */ sends?: boolean };

const WHY: Record<string, string> = {
  NotAllowedError: "The microphone is blocked for this page. Allow it in the settings of your browser, then press the button again.",
  NotFoundError: "No microphone found on this device.", NotReadableError: "Another program uses the microphone. Close it there first.",
};
/** On an http:// address a browser gives none. */
function mustBeSecure() {
  if (!navigator.mediaDevices) throw new Error("The microphone needs a secure address. Open this page on the computer where it runs, at http://127.0.0.1, or at an https:// address.");
}
async function microphone(): Promise<MediaStream> {
  try { return await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { throw new Error(WHY[(e as Error).name] ?? `The microphone did not start: ${(e as Error).message}`); }
}
/** Each browser records in its own format. All of them can read their own, so the server needs no program for that. */
async function plain(recorded: Blob): Promise<ArrayBuffer> {
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await recorded.arrayBuffer()).catch(() => { throw new Error("Nothing was recorded. Check the microphone, then try again."); });
  if (audio.sampleRate !== RATE) throw new Error("This browser cannot change the sound to what the speech model takes."); // else the words would be nonsense
  const sides = Array.from({ length: audio.numberOfChannels }, (_, n) => audio.getChannelData(n)), out = new Int16Array(audio.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, sides.reduce((sum, side) => sum + side[i], 0) / sides.length)) * 32_767;
  return out.buffer;
}
async function words(sound: ArrayBuffer): Promise<string> {
  const res = await fetch("/api/voice", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: sound }).catch(() => { throw new Error("Hwee does not answer. Your recording is still here: press the button to send it again."); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
  return data.text;
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** `put` gets the words, and if the message goes out with them. `opens` runs at the start: on a phone the box is one line until then. `instead`: what the button does when nothing is recorded. */
export function useVoice(put: (words: string, sends: boolean) => void, opens?: () => void, instead?: () => void) {
  const [step, setStep] = useState<Step>("off"), [seconds, setSeconds] = useState(0), now = useRef<Talk | null>(null), last = useRef(put);
  useEffect(() => { last.current = put; });
  const quiet = (t: Talk) => { clearInterval(t.clock); for (const track of t.stream?.getTracks() ?? []) track.stop(); };
  /** Ends it, also in the middle. What was said is gone. */
  const drop = () => { const t = now.current; if (!t) return false; t.gone = true; now.current = null; quiet(t); setStep("off"); return true; };
  useEffect(() => () => { drop(); }, []); // the microphone never stays on after you left

  const send = async (t: Talk) => {
    setStep("writes");
    try {
      const text = await words(t.sound!);
      if (t.gone) return;
      drop();
      if (text) last.current(text, Boolean(t.sends)); else toast("No words heard. Check the microphone, then try again.");
    } catch (e) { if (!t.gone) { t.sends = false; /* you look at it first */ setStep("again"); throw e; } }
  };
  const begin = () => attempt(null, async () => {
    mustBeSecure();
    hushSpeech(); // else the microphone hears it
    const t: Talk = now.current = { gone: false };
    setStep("asks"); setSeconds(0); opens?.();
    // The model loads while you speak. When it cannot, you know it before you said everything.
    call("/api/voice/wake", {}).catch((e: Error) => { if (now.current === t && !t.sound) { drop(); toast(e.message); } });
    try {
      t.stream = await microphone();
      if (t.gone) return quiet(t);
      const parts: Blob[] = [], recorder = t.recorder = new MediaRecorder(t.stream), from = Date.now();
      recorder.ondataavailable = (e) => { parts.push(e.data); };
      // Also when the device ends it, such as a phone call: what you said until then counts.
      recorder.onstop = () => {
        quiet(t);
        if (t.gone) return;
        setStep("writes");
        void attempt(null, async () => {
          try { t.sound = await plain(new Blob(parts, { type: recorder.mimeType })); } catch (e) { if (t.gone) return; drop(); throw e; }
          if (!t.gone) await send(t);
        });
      };
      recorder.start();
      t.clock = setInterval(() => { const s = Math.floor((Date.now() - from) / 1000); setSeconds(s); if (s >= MAX_SECONDS) stop(); }, 250);
      setStep("hears");
    } catch (e) { if (!t.gone) { drop(); throw e; } quiet(t); }
  });
  const stop = () => { const r = now.current?.recorder; if (r?.state === "recording") r.stop(); };
  /** The button and its key: starts, ends, or sends the same recording again. */
  const press = () => { if (step === "off") void begin(); else if (step === "hears") stop(); else if (step === "again") void attempt(null, () => send(now.current!)); };

  /** The key goes down. False when something else is still here. */
  const start = () => {
    if (now.current) { toast(step === "again" ? "First send or discard the recording that is still here." : step === "writes" ? "The words before this are still being written. Then hold again." : "The microphone is already on."); return false; }
    void begin();
    return true;
  };
  /** The key goes up. */
  const release = (sends: boolean) => {
    const t = now.current;
    if (!t) return false;
    if (t.recorder?.state === "recording") { t.sends = sends; stop(); } else if (!t.recorder) { drop(); toast("The microphone was not on yet. Hold again, and speak when you see the time."); }
    return true;
  };

  const name = { off: "Speak your message", asks: "Starting the microphone", hears: "Stop and write it down", writes: "Writing it down", again: "Send the recording again" }[step], label = instead && step === "off" ? "Hold to talk" : name;
  const node = <span className="voice" data-step={step}>
    {step !== "off" && <button className="ico" type="button" aria-label="Discard the recording" title="Discard the recording (Esc)" onClick={drop}><Icon name="close" /></button>}
    <button className="ico talk" type="button" aria-label={label} title={step === "off" && fine() ? `${name} (or hold ${talkKeyName()})` : label} disabled={step === "asks" || step === "writes"} onClick={instead && step === "off" ? instead : press}>
      <Icon name={step === "hears" ? "stop" : step === "again" ? "reload" : "mic"} />{step === "hears" && <time>{clock(seconds)}</time>}
    </button>
    <span className="offscreen" role="status">{step === "off" ? "" : name}</span>
  </span>;
  return { node, press, start, release, drop, step, seconds };
}
