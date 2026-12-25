import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { call, getCatalog } from "./api.ts";
import { Icon } from "./icons.tsx";
import { get } from "./state.ts";
import { about, type Where } from "./suggest.tsx";
import { looksLikeFile, promptParts, type PromptPart } from "./text.ts";

const KNOWN_MS = 20_000; // a file can appear while you write
const PAUSE_MS = 600;
type Span = { words: string; is: string };
type Colours = { on: boolean; spans: Span[]; kind: string; note: string };
/** What the server said about a file or a folder's skills. */
type Facts = Map<string, { value: unknown; at: number }>;

/**
 * Colours in the message box. A text box can have only one colour, so the same words lie again on top of yours, with colours.
 * Yours stay below, so writing, marking and the keyboard work as always.
 */
export function usePainter(ref: RefObject<HTMLTextAreaElement | null>, where: Where, hasFiles: () => boolean) {
  const [colours, setColours] = useState<Colours>({ on: false, spans: [], kind: "", note: "" }), facts = useRef<Facts>(new Map()), words = useRef<HTMLDivElement>(null), paint = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), still = useRef(false); // no letter came for a moment
  useEffect(() => () => clearTimeout(timer.current), []);

  function ask<T>(key: string, load: () => Promise<T>): T | undefined {
    const known = facts.current.get(key), keep = (value: unknown) => facts.current.set(key, { value, at: Date.now() });
    if (!known || Date.now() - known.at > KNOWN_MS) { keep(known?.value); load().then((value) => { keep(value); latest.current(still.current); }, () => {}); }
    return known?.value as T | undefined;
  }
  function draw(paused = false) {
    const text = ref.current;
    if (!text) return;
    still.current = paused;
    const { value, selectionStart: caret } = text, [cwd, of] = where(), missing: string[] = [], choosing = Boolean(text.form?.querySelector(".menu:not([hidden]) button")); // the list still has something for you
    let at = 0, note = "", kind = "", wait = false;
    const colourOf = ([words, is, name]: PromptPart): string => {
      at += words.length;
      const writing = (!paused || choosing) && document.activeElement === text && caret > at - words.length && !/\s/.test(value.slice(at, caret)); // not finished, so not wrong
      wait ||= writing && Boolean(is);
      if (is === "cmd") { kind = "cmd"; note = "Runs on the computer"; }
      if (is === "skill") {
        const all = ask(`skills ${of ?? get().profile} ${cwd}`, () => getCatalog(cwd, of).then((c) => c.commands)), it = all?.find((c) => c.name === name || c.aliases?.includes(name));
        if (it) { kind = "skill"; note = about(it); } else if (all && !writing) { missing.push(`/${name}`); return "none"; }
      }
      if (is === "file") {
        const sure = looksLikeFile(name) || words[1] === '"';
        const there = writing ? undefined : ask(`file ${cwd} ${name}`, () => call<{ found: boolean }>(`/api/exists?cwd=${encodeURIComponent(cwd)}&name=${encodeURIComponent(name)}`).then((r) => r.found));
        if (there === false && sure) { missing.push(name); return "none"; }
        if (!there && !sure) return "";
      }
      return is;
    };
    const spans = (value.length > 20_000 ? [] : promptParts(value, hasFiles())).map((part) => ({ words: part[0], is: colourOf(part) }));
    clearTimeout(timer.current); if (wait) timer.current = setTimeout(() => latest.current(true), PAUSE_MS);
    if (missing.length) { kind = "none"; note = `Not found: ${missing.join(", ")}`; }
    const on = spans.some((s) => s.is);
    setColours((was) => ({ on, kind, note, spans: on ? spans : was.spans }));
  }
  const latest = useRef(draw); // an answer can come after the folder changed
  useLayoutEffect(() => { latest.current = draw; });
  useLayoutEffect(() => {
    const text = ref.current!, over = paint.current!;
    if (!colours.on) { text.removeAttribute("writingsuggestions"); return; }
    text.setAttribute("writingsuggestions", "false"); // its grey words would have no colour here
    over.style.right = `${text.offsetWidth - text.clientWidth}px`; over.scrollTop = text.scrollTop;
    words.current!.classList.toggle("painted", Math.abs(over.scrollHeight - text.scrollHeight) <= 2); // else the lines break in other places here: better no colours than words beside the cursor
  }, [colours]);
  return { ...colours, words, paint, draw };
}
export type Painter = ReturnType<typeof usePainter>;
export function Words({ of, children }: { of: Painter; children: React.ReactNode }) {
  return <div ref={of.words} className={of.on ? "words painted" : "words"}>{children}<div ref={of.paint} className="paint" aria-hidden="true">{of.spans.map((s, i) => <span key={i} data-is={s.is || undefined}>{s.words}</span>)}{of.spans.length > 0 && "\n" /* the last empty line counts only with a character behind it */}</div></div>;
}
export const Says = ({ of: { kind, note } }: { of: Painter }) => <p className="says" hidden={!note} aria-live="polite" data-is={kind} title={note}>{kind === "cmd" && <Icon name="run" />}{note}</p>;

/** What you sent, in the same colours. */
export function Painted({ text }: { text: string }) {
  if (text.length > 20_000) return text;
  return promptParts(text, true).map(([words, is, name], i) => <span key={i} data-is={is === "skill" || (is === "file" && (looksLikeFile(name) || words[1] === '"')) ? is : undefined}>{words}</span>);
}
