import type { IncomingMessage } from "node:http";
import { HttpError } from "./http.ts";
import { keepModel } from "./model.ts";
import { BUILD } from "./part.ts";
import { MAX_SPEECH, RATE, voiceFiles, type Voice } from "./voices.ts";

/** Speech to text. The other way is in `speak.ts`. */

export const NO_MODEL = `This speech model is not on the computer yet. Run this in a terminal there: ${BUILD ? "hwee voice" : "node scripts/voice.ts"}`;
/** `wake` runs when you start to speak, so the model loads while you do. */
export const { isAwake, pid: voicePid, wake, ask: hear } = keepModel<Voice, ArrayBuffer, string>({
  worker: "voice-worker", isHere: (v) => voiceFiles(v) !== null, missing: NO_MODEL,
  stopped: "The speech model stopped. Send the recording again.", busy: "Too many recordings at once. Send this one again in a moment.",
});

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
