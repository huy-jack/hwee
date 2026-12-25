import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FromModel, ToModel } from "./model.ts";
import { RATE, voiceFiles, type Voice } from "./voices.ts";

/*
 * Runs as its own process and holds one speech model. The model is a native library: when it crashes, only this process ends.
 * What you say passes through here, so neither the sound nor the text is ever written to a log or a file.
 */
// When the computer has no memory left, this ends before any session (300): it comes back with the next press of the button.
try { writeFileSync("/proc/self/oom_score_adj", "600"); } catch { /* not on Linux */ }

const { OfflineRecognizer } = createRequire(import.meta.url)("sherpa-onnx-node"), [encoder, decoder, joiner, tokens] = voiceFiles(process.argv[2] as Voice)!;
// More than 4 threads made it slower on the 12 cores here (measured with 8).
const model = new OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder, decoder, joiner }, tokens, modelType: "nemo_transducer", numThreads: 4, provider: "cpu", debug: 0 } });
process.on("message", ({ id, data: sound }: ToModel<ArrayBuffer>) => {
  const stream = model.createStream();
  stream.acceptWaveform({ sampleRate: RATE, samples: Float32Array.from(new Int16Array(sound), (n) => n / 32_768) });
  model.decode(stream);
  process.send!({ id, data: String(model.getResult(stream).text).trim() } satisfies FromModel<string>);
});
process.on("disconnect", () => process.exit(0));
