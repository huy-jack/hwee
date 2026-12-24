import { existsSync } from "node:fs";
import { join } from "node:path";
import { VOICE_DIR } from "./paths.ts";

/** The speech models. Both are for one speaker, and run on the processor. `voice-get.ts` gets them. */
export const VOICES = {
  /** 0.5 seconds for 10 seconds of speech, 1.8 GB of memory. */
  v3: { name: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8", sha256: "a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1" },
  /** 0.15 seconds, 0.7 GB. It can make more mistakes. */
  small: { name: "sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8", sha256: "f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b" },
} as const;
export type Voice = keyof typeof VOICES;
export const VOICE_KEYS = Object.keys(VOICES) as Voice[];
export const VOICE_FILES = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"] as const;
/** The four files of a model, or null when it is not on this computer. */
export function voiceFiles(voice: Voice): string[] | null {
  const files = VOICE_FILES.map((f) => join(VOICE_DIR, VOICES[voice].name, f));
  return files.every((f) => existsSync(f)) ? files : null;
}
/** What the page sends: 16-bit numbers, one channel, so many each second. */
export const RATE = 16_000;
export const MAX_SPEECH = 120;
