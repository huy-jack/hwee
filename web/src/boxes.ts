import type { Attached } from "./state.ts";

/** The message boxes on the page, for code outside them: the keys, pasted files, and buttons that write in a box. */
export type Later = { name: string; photo: boolean; file: () => Promise<File> };
export type Box = {
  text: HTMLTextAreaElement;
  take: (files: File[]) => void;
  /** The same for files that still have to load: each one shows at once, and the message waits for it. */ bring: (files: Later[]) => Promise<unknown>;
  /** Call it after you wrote in `text`. */ changed: () => void;
  isEmpty: () => boolean;
  /** Files are in it. */ isBusy: () => boolean;
  /** No text and no files. */ clear: () => void;
  /** This went out: it goes, and what you wrote or added since then stays. */ took: (text: string, files: Attached[]) => void;
  /** The name under which the browser keeps its text. */ draft: string;
  /** After you changed its list of files. */ redraw: () => void;
  /** Fits the height again. */ grow: () => void;
  /** On a phone: one line again. */ shrink?: () => void;
  /** The key you hold to speak. "start" gives false when it cannot start now. "send" and "keep" end it with its words, "drop" without them. */ hold: (how: "start" | "send" | "keep" | "drop") => boolean;
  /** Ends a recording without its words. False when there is none. */ hush: () => boolean;
};
export const boxes: { session: Box | null; reply: Box | null; home: Box | null } = { session: null, reply: null, home: null };
/** Puts a text in a box. It is not sent yet. */
export function write(box: Box | null, text: string) {
  if (!box) return;
  box.text.value = text; box.changed(); box.text.focus();
}
