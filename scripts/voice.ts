/**
 * Gets the speech models for the microphone button. In the package this is `hwee voice`.
 *   node scripts/voice.ts          both models
 *   node scripts/voice.ts small    one of them: v3 or small
 */
import { askedVoices, getVoices } from "../src/voice-get.ts";
import { VOICE_KEYS } from "../src/voices.ts";

const voices = askedVoices(process.argv.slice(2));
if (!voices) { console.error(`Choose from: ${VOICE_KEYS.join(", ")}`); process.exit(1); }
if (!(await getVoices(voices))) process.exitCode = 1;
