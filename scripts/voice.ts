/**
 * Gets the speech models. In the package this is `hwee voice`.
 *   node scripts/voice.ts          all of them
 *   node scripts/voice.ts small    one of them: v3, small or vi (Vietnamese) for the microphone button, speak for spoken summaries
 */
import { askedVoices, getVoices, MODEL_KEYS } from "../src/voice-get.ts";

const voices = askedVoices(process.argv.slice(2));
if (!voices) { console.error(`Choose from: ${MODEL_KEYS.join(", ")}`); process.exit(1); }
if (!(await getVoices(voices))) process.exitCode = 1;
