import { attempt, call } from "./api.ts";
import { Icon } from "./icons.tsx";
import { isNear, toBottom } from "./layout.tsx";
import { store } from "./lib.ts";
import type { Log, TextBlock } from "./log.ts";
import { get, set, setNow, useApp, useView, type View } from "./state.ts";

/* A spoken summary of an answer: Claude writes a few sentences, a voice on the computer of Hwee makes the sound, and this page plays it. */

export type Lang = "en" | "vi";
/** `lines` is empty while Claude writes. */
export type Speaking = { uuid: string; lang: Lang; lines: string[]; /** You can hear it. */ on: boolean };
/* Both belong to this device: a phone in your pocket and a computer at work are not the same. */
export const speakLang = (): Lang => (store.get("speaklang", "en") === "vi" ? "vi" : "en");
export const speaksAlone = () => store.get("speakalone", "no") === "yes";

/* ---------- sound ---------- */
let out: AudioContext | null = null, /** A tap opened it once. */ opened = false;
/** An iPhone with its switch on silent plays only what says that it is playback. Later it goes back, because the microphone needs another kind. */
const kind = (type: "playback" | "auto") => { const s = (navigator as { audioSession?: { type: string } }).audioSession; if (s) try { s.type = type; } catch { /* an older one */ } };
/** False: a browser plays nothing before you tap or type on the page. */
async function ready(): Promise<boolean> {
  out ??= new AudioContext(); // in the first step, because Safari counts a tap only until the first wait
  await Promise.race([out.resume().catch(() => {}), new Promise((r) => setTimeout(r, 500))]); // always: just after `rest` it still says that it runs
  const runs = out.state === "running"; opened ||= runs;
  return runs;
}
const rest = () => { kind("auto"); void out?.suspend().catch(() => {}); };
/** The first tap anywhere opens the sound, so a later answer can speak by itself. An answer that came before that tap was refused, and the next one is not. */
function open() {
  if (!speaksAlone() || opened) return;
  void ready().then((is) => { if (is && !now) rest(); });
}
addEventListener("pointerup", open); addEventListener("keydown", open);

/* ---------- one summary at a time ---------- */
type Now = { gone: AbortController; plays: AudioBufferSourceNode[] };
let now: Now | null = null;
/** What Claude wrote, so the same answer costs only once while this page is open. */
const written = new Map<string, string[]>();
/** The words under an answer make it longer. At the end of the conversation you stay at the end, or the message box hides them. */
function draw(speaking: Speaking | null) { const near = isNear(); setNow({ speaking }); if (near) toBottom(); }
/** Ends it, also in the middle. False when nothing speaks. `leaves`: its answer is no longer on the screen. */
export function hushSpeech(leaves = false): boolean {
  if (!now) return false;
  now.gone.abort();
  for (const p of now.plays) { p.onended = null; try { p.stop(); } catch { /* it did not start */ } }
  now = null; rest(); if (leaves) set({ speaking: null }); else draw(null);
  return true;
}
async function soundOf(text: string, lang: Lang, signal: AbortSignal): Promise<AudioBuffer> {
  const res = await fetch("/api/speak/sound", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, lang }), signal }).catch((e) => { throw signal.aborted ? e : new Error("Hwee does not answer. Press Speak again."); });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Server error ${res.status}`);
  const all = new Int16Array(await res.arrayBuffer()), sound = out!.createBuffer(1, all.length, Number(res.headers.get("x-sample-rate"))), to = sound.getChannelData(0);
  for (let i = 0; i < all.length; i++) to[i] = all[i] / 32_768;
  return sound;
}
const NO_TAP = "Your browser plays sound only after a tap. Press Speak under the answer.";
/** `alone`: the answer speaks by itself, without a tap. */
export function speakAnswer({ uuid, answer }: { uuid: string; answer: string }, alone = false) {
  hushSpeech();
  const mine: Now = now = { gone: new AbortController(), plays: [] }, { signal } = mine.gone, lang = speakLang(), key = `${lang} ${uuid}`, profile = get().view!.session!.profile;
  const show = (more: Partial<Speaking>) => draw({ uuid, lang, lines: [], on: false, ...get().speaking, ...more });
  const sounds = ready();
  show({});
  void attempt(null, async () => {
    try {
      const can = await sounds;
      if (signal.aborted) return;
      if (!can) throw new Error(alone ? NO_TAP : "This browser does not let the page play sound."); // before Claude writes, so it costs nothing
      const lines = written.get(key) ?? (await call<{ lines: string[] }>("/api/speak/words", { profile, lang, text: answer }, signal)).lines;
      written.set(key, lines); show({ lines });
      let end = 0;
      for (const line of lines) { // a sentence is made in less time than it takes to say it, so the next one is ready in time
        const sound = await soundOf(line, lang, signal);
        if (signal.aborted) return;
        kind("playback");
        const play = Object.assign(out!.createBufferSource(), { buffer: sound }), at = Math.max(out!.currentTime + 0.05, end);
        play.connect(out!.destination); play.start(at); mine.plays.push(play); end = at + sound.duration + 0.25;
        if (!get().speaking?.on) show({ on: true });
      }
      mine.plays.at(-1)!.onended = () => { if (now === mine) hushSpeech(); };
    } catch (e) { if (signal.aborted) return; if (now === mine) hushSpeech(); throw e; }
  });
}

/** Claude finished. A message that was stopped, or that ended with a step, is no answer. */
export function speakNewest(v: View, log: Log) {
  const last = log.blocks.at(-1), p = log.points.at(-1);
  if (!speaksAlone() || last?.kind !== "text" || !p || p.uuid !== last.uuid || store.get("spoke", "") === p.uuid) return;
  store.set("spoke", p.uuid); // the same session in two windows speaks once
  if (get().view?.id === v.id) speakAnswer(p, true);
}

/** Under the last text of each turn. While Claude works, its newest text is not the answer yet. */
export function Speak({ b }: { b: TextBlock }) {
  const p = useView((v) => { const p = b.uuid ? v.log.points.find((x) => x.uuid === b.uuid) : undefined; return p && !(p.turn === v.log.turn && v.session?.status !== "idle" && v.session?.status !== "stopped") ? p : null; });
  const s = useApp((x) => (b.uuid && x.speaking?.uuid === b.uuid ? x.speaking : null));
  if (!p) return null;
  const says = !s ? "" : !s.lines.length ? "Writing a summary…" : !s.on ? "Making the sound…" : "AI voice";
  return <div className="speak" aria-live="off">
    <button className="copy" type="button" title={s ? "Stop (Esc)" : "Hear a short summary of this answer"} onClick={() => { if (s) hushSpeech(); else speakAnswer(p); }}><Icon name={s ? "stop" : "speak"} /><span>{s ? "Stop" : "Speak"}</span></button>
    {s && <small role="status">{says}</small>}
    {s && s.lines.length > 0 && <p lang={s.lang}>{s.lines.join(" ")}</p>}
  </div>;
}
