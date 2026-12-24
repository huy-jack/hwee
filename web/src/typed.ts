/** What fills the hidden text field at the start. Without something to delete, a phone says nothing when you press Backspace. Empty lines, so the keyboard sees no word before yours. */
export const BLANK = "\n".repeat(100);
/** Few of them are left, after many times Backspace. */
export const isUsedUp = (text: string) => !text.startsWith(BLANK.slice(50));

const signs = new Intl.Segmenter(undefined, { granularity: "grapheme" }), split = (text: string) => Array.from(signs.segment(text.normalize("NFC")), (s) => s.segment);
/** What changed in the hidden text field, as keys: this many times Backspace, then this text. A phone keyboard does not only add letters: it goes back to put an accent on a word, or to write another word. `moved`: you moved the cursor up into the empty lines. Only what you added counts then, and the field has to start again: the cursor in the page did not move. */
export function typed(was: string, now: string): { back: number; text: string; moved: boolean } {
  const a = split(was), b = split(now);
  let same = 0;
  while (same < a.length && a[same] === b[same]) same++;
  const lines = a.findIndex((s) => s !== "\n"), moved = same < (lines < 0 ? a.length : lines) && b.length > same;
  if (!moved) return { back: a.length - same, text: b.slice(same).join(""), moved };
  let end = 0;
  while (end < Math.min(a.length, b.length) - same && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { back: 0, text: b.slice(same, b.length - end).join(""), moved };
}
