/* Which key you hold to speak. No page here, so the tests load this file too. A key is its place on the keyboard: "Alt+KeyV", "F8", or a key such as "AltRight" alone. */

export const FIRST_KEY = "Alt+KeyV";
type Press = { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean };
const ALONE = /^(Alt|Control)(Left|Right)$/, PLAIN = /^(F([1-9]|1\d|2[0-4])|Pause|ScrollLock)$/, BROWSER = /^F(5|11|12)$/;
/** Held alone, this key also starts other shortcuts. So the recording waits a moment, and another key soon after it ends it. */
export const isAlone = (key: string) => ALONE.test(key);
/** What you pressed, as a key to hold. `no` says why it cannot be one. Nothing for Shift and ⌘ while you still press the rest. */
export function keyFrom(e: Press): { key: string } | { no: string } | null {
  if (/^(Meta|OS)/.test(e.code) || e.metaKey) return e.code.startsWith("Meta") ? null : { no: "Not with the ⌘ or Windows key: the browser does not always hear when you release it." };
  if (e.code.startsWith("Shift")) return null;
  if (ALONE.test(e.code)) return { key: e.code };
  if (BROWSER.test(e.code)) return { no: `The browser uses ${e.code}.` };
  if (PLAIN.test(e.code) && !e.ctrlKey && !e.altKey && !e.shiftKey) return { key: e.code };
  if (e.altKey && /^Digit[1-9]$/.test(e.code)) return { no: "This one opens a session from the list." };
  if (e.altKey && !e.shiftKey && !e.ctrlKey && /^(Key[A-Z]|Digit0)$/.test(e.code)) return { key: `Alt+${e.code}` };
  return { no: "This key writes or already does something. Take right Alt or Option, right Ctrl, F8, or Alt or Option with a letter." };
}
/** This press starts the recording. */
export function starts(e: Press, key: string): boolean {
  if (isAlone(key)) return e.code === key && !e.metaKey && !e.shiftKey;
  const found = keyFrom(e);
  return found !== null && "key" in found && found.key === key;
}
/** Releasing any part of it ends the recording. */
export const ends = (code: string, key: string) => key.startsWith("Alt+") ? code === key.slice(4) || /^Alt/.test(code) : code === key;
export const isKey = (key: string) => ALONE.test(key) || (PLAIN.test(key) && !BROWSER.test(key)) || /^Alt\+(Key[A-Z]|Digit0)$/.test(key);
export function keyName(key: string, mac: boolean): string {
  const side = key.match(ALONE);
  if (side) return `${side[2]} ${side[1] === "Alt" ? (mac ? "Option" : "Alt") : "Ctrl"}`;
  return key.startsWith("Alt+") ? `${mac ? "⌥" : "Alt "}${key.slice(4).replace(/^(Key|Digit)/, "")}` : key === "ScrollLock" ? "Scroll Lock" : key;
}
