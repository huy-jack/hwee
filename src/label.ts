/** What you put on a session to know it without its title. The page checks it with the same rules, so nothing here may need Node. */
export const LABEL_COLOURS = ["pink", "teal", "blue", "orange", "purple", "green"] as const;
export type LabelColour = (typeof LABEL_COLOURS)[number] | "";
export type Label = { text: string; /** Empty: grey. */ colour: LabelColour };

const letters = new Intl.Segmenter("en", { granularity: "grapheme" });
/** As you see them: an emoji of several parts is one, and so is a letter with its accents. */
export const signsIn = (text: string): string[] => [...letters.segment(text)].map((s) => s.segment);
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u, WORD = /^[\p{L}\p{M}\p{N}]+$/u;
/** One emoji, or 1 to 3 letters or digits. Null: something else. The length also counts: accents and joined emoji have no other limit. */
export function labelText(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 100) return null;
  const text = value.trim().normalize("NFC"), signs = signsIn(text);
  if (signs.length === 1 && EMOJI.test(text)) return text.length <= 40 ? text : null;
  return signs.length >= 1 && signs.length <= 3 && text.length <= 12 && WORD.test(text) ? text : null;
}
export const isLabelColour = (value: unknown): value is LabelColour => value === "" || LABEL_COLOURS.some((c) => c === value);
