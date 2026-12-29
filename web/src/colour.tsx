import { memo, startTransition, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fits, languageNamed, looseSides, MOST, putBack, ROLES, wholeSides, type Asked, type Language, type Line, type Painted, type Parts, type Side, type Told } from "./syntax.ts";

/* Colours for code. The text is there at once, and the colours come when the worker has them. They change no size, so nothing moves. Without them the text stays as it is. */

/* ---------- the worker ---------- */
const PATIENCE = 20_000;
type Job = Omit<Asked, "id"> & { done: (painted: Painted | null) => void };
let worker: Worker | null = null, now: { id: number; job: Job; clock: ReturnType<typeof setTimeout> } | null = null, last = 0, broken = false;
const waiting: Job[] = [];
/** One at a time, so the clock is only about this one. The newest first: that is what you look at. */
function next() {
  const job = now ? undefined : waiting.pop();
  if (!job) return;
  if (broken) { job.done(null); return next(); }
  if (!worker) {
    worker = new Worker(new URL("./syntax.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Told>) => { if (e.data.id === now?.id) end(e.data.painted); };
    worker.onerror = () => { broken = true; stop(); }; // it did not load, so the next one would not load either
  }
  const id = ++last;
  now = { id, job, clock: setTimeout(stop, PATIENCE) };
  worker.postMessage({ id, language: job.language, texts: job.texts } satisfies Asked);
}
function end(painted: Painted | null) { const { job, clock } = now!; clearTimeout(clock); now = null; job.done(painted); next(); }
/** Ends the worker with what it was on. The next one starts a new worker. */
function stop() { worker?.terminate(); worker = null; if (now) end(null); }
const ask = (language: Language, texts: string[]) => new Promise<Painted | null>((done) => { waiting.push({ language, texts, done }); next(); });

/** Short code is kept: a message is drawn again while Claude writes, and its colours may not blink then. */
const KEEP = 300, SHORT = 20_000, kept = new Map<string, Painted>();
const size = (texts: string[]) => texts.reduce((n, t) => n + t.length, 0), keyOf = (language: Language, texts: string[]) => `${language}\0${texts.join("\0")}`;
function had(language: Language, texts: string[]): Painted | undefined {
  if (size(texts) > SHORT) return;
  const key = keyOf(language, texts), painted = kept.get(key);
  if (painted) { kept.delete(key); kept.set(key, painted); } // the one that was used the longest time ago goes first
  return painted;
}
async function paint(language: Language, texts: string[]): Promise<Painted | null> {
  if (texts.some((t) => t.length > MOST)) return null;
  const painted = had(language, texts) ?? await ask(language, texts);
  if (painted && size(texts) <= SHORT) { kept.set(keyOf(language, texts), painted); if (kept.size > KEEP) kept.delete(kept.keys().next().value!); }
  return painted;
}

/** Runs `fn` when the element comes near the screen. A long conversation has hundreds of edits, and most of them stay closed. The scroll margin is for the boxes that scroll, such as the conversation: a browser without it starts when the element is in sight. */
export function onSight(node: Element, fn: () => void): () => void {
  const eye = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) { eye.disconnect(); fn(); } }, { rootMargin: "600px", scrollMargin: "600px" } as IntersectionObserverInit);
  eye.observe(node);
  return () => eye.disconnect();
}

/* ---------- text with its colours ---------- */
/** The pieces of a line, each with its class. */
function pieces(text: string, parts: Parts): [text: string, role: string][] {
  const out: [string, string][] = [];
  for (let i = 0, at = 0; i < parts.length; at += parts[i], i += 2) out.push([text.slice(at, at + parts[i]), ROLES[parts[i + 1]]]);
  return out;
}
export const Coloured = memo(function Coloured({ text, parts }: { text: string; parts?: Parts }) {
  return parts ? pieces(text, parts).map(([t, role], i) => (role ? <span key={i} className={`c-${role}`}>{t}</span> : t)) : text;
});

/** The part of a change that `file` belongs to: `lines` of its lines. */
export type Whole = { from: number; to: number; /** Null: it is too long, or not there. */ file: string | null };
/** The parts of each line, or none until they are there. `node` is what must come near the screen first. */
export function useColours(lines: Line[], language: Language | null, whole?: Whole[]) {
  const node = useRef<HTMLDivElement & HTMLPreElement>(null);
  const work = useMemo(() => {
    if (!language) return null;
    const sides: Side[] = [];
    const add = (from: number, to: number, file: string | null) => { const own = lines.slice(from, to); for (const s of (file !== null && wholeSides(own, file)) || looseSides(own)) sides.push({ text: s.text, at: s.at.map(([i, n]) => [i + from, n]) }); };
    if (whole) for (const w of whole) add(w.from, w.to, w.file); else add(0, lines.length, null);
    const texts = sides.map((s) => s.text), first = had(language, texts);
    return { language, sides, texts, first: first && putBack(lines, sides, first) };
  }, [lines, language, whole]);
  const [drawn, setDrawn] = useState<{ of: typeof work; parts: (Parts | undefined)[] } | null>(null);
  useLayoutEffect(() => {
    if (!work || work.first) return;
    let on = true;
    const leave = onSight(node.current!, () => void paint(work.language, work.texts).then((p) => { if (on && p) startTransition(() => setDrawn({ of: work, parts: putBack(lines, work.sides, p) })); }));
    return () => { on = false; leave(); };
  }, [work]);
  return { node, parts: work?.first ?? (drawn?.of === work ? drawn?.parts : undefined) };
}

/** A block of code that React does not draw, from the text of a message. */
export function colourBlock(pre: HTMLElement, name: string, text: string): () => void {
  const language = languageNamed(name), place = pre.querySelector("code") ?? pre;
  if (!language) return () => {};
  let on = true;
  const put = (painted: Painted | null) => {
    const rows = text.split("\n"), lines = painted?.[0];
    if (!on || lines?.length !== rows.length || !lines.every((parts, i) => fits(parts, rows[i]))) return;
    place.replaceChildren(...lines.flatMap((parts, i) => [...pieces(rows[i], parts).map(([t, role]) => { if (!role) return t; const node = document.createElement("span"); node.className = `c-${role}`; node.textContent = t; return node; }), "\n"]));
  };
  const first = had(language, [text]);
  if (first) { put(first); return () => {}; }
  const leave = onSight(pre, () => void paint(language, [text]).then(put));
  return () => { on = false; leave(); };
}
/** A text of one language, such as a command or a file. */
export function Code({ text, language, className }: { text: string; language: Language; className?: string }) {
  const lines = useMemo(() => text.split("\n").map((t): Line => ({ kind: "", n: "", text: t, was: 0 })), [text]), { node, parts } = useColours(lines, language);
  return <pre className={className} ref={node}>{parts ? lines.map((l, i) => <span key={i}><Coloured text={l.text} parts={parts[i]} />{i < lines.length - 1 && "\n"}</span>) : text}</pre>;
}
