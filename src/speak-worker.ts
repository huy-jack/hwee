import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FromModel, ToModel } from "./model.ts";
import type { Sentence, Sound } from "./speak.ts";
import { speakerFiles, type Lang } from "./speaker.ts";

/* Runs as its own process and holds the model that speaks, as `voice-worker.ts` does for the one that listens. Neither the text nor the sound is ever written to a log or a file. */
try { writeFileSync("/proc/self/oom_score_adj", "600"); } catch { /* not on Linux */ }

const { OfflineTts } = createRequire(import.meta.url)("sherpa-onnx-node"), [durationPredictor, textEncoder, vectorEstimator, vocoder, ttsJson, unicodeIndexer, voiceStyle] = speakerFiles()!;
const model = new OfflineTts({ model: { supertonic: { durationPredictor, textEncoder, vectorEstimator, vocoder, ttsJson, unicodeIndexer, voiceStyle }, numThreads: 4, provider: "cpu", debug: 0 }, maxNumSentences: 1 });
/** One of its 10 voices. Vietnamese is slow at the normal speed: about 2 syllables a second, and people speak 4 or more. */
const VOICE = 5, SPEED: Record<Lang, number> = { en: 1.05, vi: 1.25 };
process.on("message", ({ id, data: { text, lang } }: ToModel<Sentence>) => {
  let sound: Sound | null = null;
  if (/[\p{L}\p{N}]/u.test(text)) {
    // Its own buffer: Node does not take one from the library.
    const { samples, sampleRate } = model.generate({ text, enableExternalBuffer: false, generationConfig: { sid: VOICE, speed: SPEED[lang], numSteps: 8, extra: { lang } } }) as { samples: Float32Array; sampleRate: number };
    if (samples?.length) sound = { samples: Int16Array.from(samples, (n) => Math.max(-1, Math.min(1, n)) * 32_767).buffer, rate: sampleRate };
  }
  process.send!({ id, data: sound } satisfies FromModel<Sound | null>);
});
process.on("disconnect", () => process.exit(0));
