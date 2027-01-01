export const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
/** ⌘ on a Mac, Ctrl elsewhere. On a Mac, Ctrl with a letter moves the text cursor. */
export const command = (e: KeyboardEvent) => (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;
export const KEY = MAC ? "⌘" : "Ctrl ";
/** The place of the key and not its sign: with Shift, a keyboard types another one. */
export const isFocusKey = (e: KeyboardEvent) => e.code === "Period" && e.shiftKey && !e.altKey && (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
export const FOCUS_KEY = MAC ? "⌘⇧." : "Ctrl Shift .";
export type Options = readonly (readonly [value: string, label: string])[];
export const MODES: Options = [["default", "Ask before each action"], ["acceptEdits", "Accept file edits"], ["plan", "Plan only"], ["auto", "Auto (Claude checks risk)"]];
export const SHORT_MODES: Options = [["default", "Ask first"], ["acceptEdits", "Accept edits"], ["plan", "Plan only"], ["auto", "Auto mode"]];
export const EFFORTS: Options = [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Maximum"]];
export const labelOf = (options: Options, value: string) => options.find(([v]) => v === value)?.[1];
/** What this device remembers. The names are old: a new name would lose the settings of every device. */
export const store = {
  get(k: string, d: string) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private window */ } },
  drop(k: string) { try { localStorage.removeItem(k); } catch { /* private window */ } },
};

export const $ = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s);
export const dialog = () => $<HTMLDialogElement>("#dialog")!;
/** The large view of a picture. It lies on top of everything, also on a window. */
export const viewer = () => $<HTMLDialogElement>("#viewer")!;
/** A window is open, so keys, files and focus are not for the page below it. */
export const isCovered = () => dialog().open || viewer().open;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Claude can write a path of Windows with "\\". */
const slashes = (p: string) => (/^[A-Za-z]:\\/.test(p) ? p.replaceAll("\\", "/") : p);
export const shortPath = (p: string) => slashes(p).replace(/^(?:\/home|(?:[A-Za-z]:)?\/Users)\/[^/]+/, "~").replace("/.claude/worktrees/", " › ").replace("/.local/share/hwee/worktrees/", " › ");
export const fileName = (p: string) => slashes(p).split("/").pop()!;
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};
/** 950, 12K, 4.1M, 240M, 11.4B. */
export const short = (n: number) => { const [by, unit] = n < 1000 ? [1, ""] : n < 999_500 ? [1e3, "K"] : n < 999_500_000 ? [1e6, "M"] : [1e9, "B"], x = n / by; return `${unit !== "" && unit !== "K" && x < 99.95 ? x.toFixed(1) : Math.round(x)}${unit}`; };
/** "changed 3h ago", but "changed now". */
export const changedAgo = (t: number) => `changed ${ago(t)}${ago(t) === "now" ? "" : " ago"}`;
export const sizeText = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : n < 1_000_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${(n / 1_000_000_000).toFixed(1)} GB`);
export const joined = (...parts: (string | number | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");
export const toolName = (name: string) => name.replace(/^mcp__/, "").replaceAll("__", " ");
export const modelName = (id = "") => id.replace(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d).*$/, (_, n: string, a: string, b?: string) => `${n[0].toUpperCase()}${n.slice(1)} ${a}${b ? `.${b}` : ""}`);
/** A mouse or a trackpad. On a phone, focus opens the keyboard. */
export const fine = () => matchMedia("(pointer: fine)").matches;
export const slim = () => matchMedia("(max-width: 800px)").matches;
export const isLogin = () => document.body.classList.contains("login");
