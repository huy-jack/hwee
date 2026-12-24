import { fork, type ChildProcess } from "node:child_process";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { HttpError } from "./http.ts";
import { BUILD } from "./part.ts";
import { EXT } from "./paths.ts";
import { MAX_SPEECH, RATE, voiceFiles, type Voice } from "./voices.ts";

/** Speech to text. The model stays in memory while you use it, in its own process, and leaves after some minutes without use. */

export type ToVoice = { id: number; sound: ArrayBuffer };
export type FromVoice = { id: number; text: string };
type Waits = { done: (text: string) => void; fail: (e: Error) => void };
type Running = { voice: Voice; child: ChildProcess; waits: Map<number, Waits>; idle?: NodeJS.Timeout };

const IDLE_MS = Number(process.env.DASHBOARD_VOICE_IDLE_MS ?? 10 * 60_000), SLOW_MS = 60_000, MAX_WAITS = 4;
let running: Running | null = null, last = 0;

export const NO_MODEL = `This speech model is not on the computer yet. Run this in a terminal there: ${BUILD ? "hwee voice" : "node scripts/voice.ts"}`;
export const isAwake = (voice: Voice) => running?.voice === voice;
/** The process of the model, for the tests. */
export const voicePid = () => running?.child.pid;

/** Loads the model, when it is not there yet. It does not wait for it: that is done while you speak. */
export function wake(voice: Voice): void { rest(start(voice)); }
function start(voice: Voice): Running {
  if (running?.voice === voice) return running;
  if (!voiceFiles(voice)) throw new HttpError(409, NO_MODEL);
  if (running) leave(running);
  const env = Object.fromEntries(["PATH", "HOME", "LANG", "DASHBOARD_VOICE_DIR"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  const child = fork(join(import.meta.dirname, `voice-worker${EXT}`), [voice], { env, execArgv: [], serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const r: Running = running = { voice, child, waits: new Map() };
  const end = () => {
    clearTimeout(r.idle);
    if (running === r) running = null;
    for (const w of r.waits.values()) w.fail(new HttpError(502, "The speech model stopped. Send the recording again."));
    r.waits.clear();
  };
  child.on("error", end); child.on("exit", end);
  child.on("message", ({ id, text }: FromVoice) => { r.waits.get(id)?.done(text); r.waits.delete(id); if (running === r) rest(r); else leave(r); });
  return r;
}
/** Without use for some time, the memory is free again. */
function rest(r: Running): void {
  clearTimeout(r.idle);
  r.idle = setTimeout(() => { if (running === r) running = null; leave(r); }, IDLE_MS);
  r.idle.unref();
}
/** What it still works on is finished first. */
function leave(r: Running): void { clearTimeout(r.idle); if (!r.waits.size && r.child.connected) r.child.disconnect(); }

export async function hear(voice: Voice, sound: ArrayBuffer): Promise<string> {
  const r = start(voice), id = ++last;
  if (r.waits.size >= MAX_WAITS) throw new HttpError(429, "Too many recordings at once. Send this one again in a moment.");
  clearTimeout(r.idle);
  const slow = setTimeout(() => r.child.kill("SIGKILL"), SLOW_MS);
  try {
    return await new Promise<string>((done, fail) => {
      r.waits.set(id, { done, fail });
      r.child.send({ id, sound } satisfies ToVoice, (e) => { if (e && r.waits.delete(id)) fail(new HttpError(502, "The speech model stopped. Send the recording again.")); });
    });
  } finally { clearTimeout(slow); }
}

export async function readSound(req: IncomingMessage): Promise<ArrayBuffer> {
  const chunks: Buffer[] = [], max = (MAX_SPEECH + 5) * RATE * 2; // the clock of the page can be a little late
  let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, `A recording can be at most ${MAX_SPEECH / 60} minutes.`); chunks.push(c); }
  if (!size || size % 2) throw new HttpError(400, "This is not a recording.");
  const whole = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { whole.set(c, at); at += c.length; }
  return whole.buffer;
}
