import { keepModel } from "./model.ts";
import { BUILD } from "./part.ts";
import { speakerFiles, type Lang } from "./speaker.ts";

/** Text to speech, one sentence at a time: the page plays the first one while the next one is made. */

export type Sentence = { text: string; lang: Lang };
/** 16-bit numbers, one channel. */
export type Sound = { samples: ArrayBuffer; rate: number };

export const NO_SPEAKER = `The voice that speaks is not on the computer yet. Run this in a terminal there: ${BUILD ? "hwee voice speak" : "node scripts/voice.ts speak"}`;
const model = keepModel<"speak", Sentence, Sound | null>({ worker: "speak-worker", isHere: () => speakerFiles() !== null, missing: NO_SPEAKER, stopped: "The voice stopped. Press Speak again.", busy: "Too much to speak at once. Try again in a moment." });
export const isSpeakerAwake = () => model.isAwake("speak"), speakPid = model.pid, wakeSpeaker = () => model.wake("speak");
/** Null: there is nothing in it that can be spoken. */
export const speak = (sentence: Sentence) => model.ask("speak", { ...sentence, text: sayable(sentence.text, sentence.lang) });

/** What a voice would read wrong. */
export function sayable(text: string, lang: Lang): string {
  return text.replace(/[*_`#~<>|\\]+/g, " ").replace(/\bHwee\b/gi, lang === "vi" ? "Huy" : "Hwee").replace(/\s+/g, " ").trim(); // in Vietnamese, "Huy" sounds like the name
}
