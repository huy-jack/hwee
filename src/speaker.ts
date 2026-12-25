import { existsSync } from "node:fs";
import { join } from "node:path";
import { VOICE_DIR } from "./paths.ts";

/** The languages of a spoken summary. The model knows 31, and `summary.ts` has a length for each of these. */
export const LANGS = ["en", "vi"] as const;
export type Lang = (typeof LANGS)[number];
/** The longest text that it gets at once. */
export const MAX_SENTENCE = 600;
/** The model that speaks: one for all languages, on the processor. About 0.5 GB of memory, and a sentence takes 1 to 3 seconds. `voice-get.ts` gets it. Its weights have the OpenRAIL-M licence: the page must say that the voice is made by a computer. */
export const SPEAKER = {
  name: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11", sha256: "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427",
  files: ["duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin"],
} as const;
/** The files of the model, or null when it is not on this computer. */
export function speakerFiles(): string[] | null {
  const files = SPEAKER.files.map((f) => join(VOICE_DIR, SPEAKER.name, f));
  return files.every((f) => existsSync(f)) ? files : null;
}
