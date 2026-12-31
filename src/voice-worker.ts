import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FromModel, ToModel } from "./model.ts";
import { tiny } from "./tiny.ts";
import { RATE, voiceFiles, type Voice } from "./voices.ts";

/*
 * Runs as its own process and holds one speech model. The model can be a native library: when it crashes, only this process ends.
 * What you say passes through here, so neither the sound nor the text is ever written to a log or a file.
 */
// When the computer has no memory left, this ends before any session (300): it comes back with the next press of the button.
try { writeFileSync("/proc/self/oom_score_adj", "600"); } catch { /* not on Linux */ }

function parakeet([encoder, decoder, joiner, tokens]: string[]): (sound: Int16Array) => string {
  const { OfflineRecognizer } = createRequire(import.meta.url)("sherpa-onnx-node");
  // More than 4 threads made it slower on the 12 cores here (measured with 8).
  const model = new OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder, decoder, joiner }, tokens, modelType: "nemo_transducer", numThreads: 4, provider: "cpu", debug: 0 } });
  return (sound) => {
    const stream = model.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples: Float32Array.from(sound, (n) => n / 32_768) });
    model.decode(stream);
    return String(model.getResult(stream).text);
  };
}
const voice = process.argv[2] as Voice, files = voiceFiles(voice)!, write = voice === "vi" ? tiny(files, "vi") : parakeet(files);
// A recording can come before the model is ready, so this listens at once and waits for it.
process.on("message", async ({ id, data: sound }: ToModel<ArrayBuffer>) => {
  process.send!({ id, data: (await write)(new Int16Array(sound)).trim() } satisfies FromModel<string>);
});
process.on("disconnect", () => process.exit(0));
