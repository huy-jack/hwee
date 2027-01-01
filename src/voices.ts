import { existsSync } from "node:fs";
import { join } from "./path.ts";
import { VOICE_DIR } from "./paths.ts";

/** One download with everything in it, or some single files. Each has a known sum. */
type Source = { name: string; files: readonly string[] } & ({ sha256: string } | { from: string; sums: readonly string[] });
const PARAKEET = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"] as const;
/** The speech models. All are for one speaker, and run on the processor. `voice-get.ts` gets them. */
export const VOICES = {
  /** 0.5 seconds for 10 seconds of speech, 1.8 GB of memory. */
  v3: { name: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8", sha256: "a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1", files: PARAKEET },
  /** 0.15 seconds, 0.7 GB. It can make more mistakes. */
  small: { name: "sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8", sha256: "f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b", files: PARAKEET },
  /** Vietnamese, by Telegram (`tiny.ts`): 0.7 seconds for 10 seconds of speech, 0.35 GB. The other two know no Vietnamese, and this one writes English words the way they sound. */
  vi: {
    name: "tinyasr-vi-mt-c2e03f2", from: "https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84",
    files: ["web/tinyasr-mt-relaxed.wasm", "models/vi.tzf.gz", "models/silero_vad.onnx.gz", "LICENSE"],
    sums: ["a129bb4e1eb5beabd3bdf544fc0491c7d3231d2f01aad5d1273eeb960dc4923f", "3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb", "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13", "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"],
  },
} as const satisfies Record<string, Source>;
export type Voice = keyof typeof VOICES;
export const VOICE_KEYS = Object.keys(VOICES) as Voice[];
/** The files of a model, or null when it is not on this computer. */
export function voiceFiles(voice: Voice): string[] | null {
  const files = VOICES[voice].files.map((f) => join(VOICE_DIR, VOICES[voice].name, f));
  return files.every((f) => existsSync(f)) ? files : null;
}
/** What the page sends: 16-bit numbers, one channel, so many each second. */
export const RATE = 16_000;
export const MAX_SPEECH = 120;
