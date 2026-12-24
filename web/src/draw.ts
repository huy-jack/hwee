import type { Ask, Face, Look, Picture, Said } from "./diagram.ts";

/* From the text of a diagram to a picture. A worker draws it, and the page shows it as an image: an image runs no script, loads nothing, and its own styles stay inside it. */

/* ---------- the look of the page ---------- */
const COLOURS = { bg: "--panel", box: "--sunk", edge: "--soft", text: "--text", soft: "--soft" };
/** The main colours of the settings, and a second green. They tell parts apart, so their order puts unlike ones side by side. */
const TONES = ["light-dark(#1d5fd0, #7db0ff)", "light-dark(#9c4700, #ffab5e)", "light-dark(#17693a, #6fd09a)", "light-dark(#6b3bd0, #b79bff)", "light-dark(#b01f68, #ff93c2)", "light-dark(#0b6e6e, #5cc8c0)"];
const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
/** The browser writes a mixed colour in a form that Mermaid does not know, so read back what it paints. */
const plain = (colour: string) => { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); return `#${[...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, "0")).join("")}`; };
function readLook(): Look {
  const probe = document.createElement("i"); probe.className = "offscreen"; document.body.append(probe);
  const paint = (colour: string) => { probe.style.color = colour; return plain(getComputedStyle(probe).color); }, on = (colour: string, part: number) => paint(`color-mix(in srgb, ${colour} ${part}%, var(--panel))`);
  probe.style.font = "var(--f14) var(--sans)";
  const own = getComputedStyle(probe), of = {
    ...(Object.fromEntries(Object.entries(COLOURS).map(([k, name]) => [k, paint(`var(${name})`)])) as Record<keyof typeof COLOURS, string>), line: on("var(--soft)", 45), note: on("var(--mark)", 45),
    tones: TONES.map(paint), tints: TONES.map((t) => on(t, 24)), dark: paint("light-dark(#fff, #000)") === "#000000", font: own.fontFamily, size: own.fontSize,
  };
  probe.remove();
  return { ...of, key: JSON.stringify(of) };
}
let look: Look | undefined;
const eyes = new Set<() => void>(), changed = () => { const now = readLook(); if (now.key !== look!.key) { look = now; for (const tell of eyes) tell(); } };
/** Reads the look when the first diagram asks for it, and again when the settings or the device change it. */
export function lookNow(): Look {
  if (!look) {
    look = readLook();
    new MutationObserver(changed).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-scheme", "data-font", "data-size"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", changed);
  }
  return look;
}
export function onLook(tell: () => void) { eyes.add(tell); return () => { eyes.delete(tell); }; }

/* ---------- the font of the page: a picture must bring its own ---------- */
const files = new Map<string, Promise<ArrayBuffer>>();
const covers = (range: string, text: string) => { const parts = range.split(",").map((r) => r.trim().slice(2).split("-").map((n) => parseInt(n, 16))); return [...text].some((c) => parts.some(([from, to = from]) => c.codePointAt(0)! >= from && c.codePointAt(0)! <= to)); };
/** The files of this font that have a letter of the text. None for a font of the device. */
function facesOf(font: string, text: string): Promise<Face[]> {
  const first = font.split(",")[0].replace(/["']/g, "").trim(), rules = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r instanceof CSSFontFaceRule);
  return Promise.all(rules.flatMap(({ style }) => {
    const get = (name: string) => style.getPropertyValue(name).replace(/["']/g, "").trim(), url = get("src").match(/url\(([^)]+)\)/)?.[1], range = get("unicode-range");
    if (get("font-family") !== first || !url || !covers(range, text)) return [];
    const data = files.get(url) ?? fetch(url).then((r) => { if (!r.ok) throw new Error("The font did not load."); return r.arrayBuffer(); });
    files.set(url, data); data.catch(() => files.delete(url));
    return [data.then((data): Face => ({ key: url, family: first, weight: get("font-weight"), range, data }))];
  }));
}
const base64 = (data: ArrayBuffer) => { let s = ""; for (const b of new Uint8Array(data)) s += String.fromCharCode(b); return btoa(s); };
/** What Mermaid has no setting for: round corners, and no frame around the words on an arrow. */
const QUIET = ".node > rect:not([rx]) { rx: 8px; } .cluster > rect { rx: 10px; } .edgeLabel > rect { stroke: none; }";
const dressed = (svg: string, faces: Face[]) => svg.replace(/<svg\b[^>]*>/, (start) => `${start}<style>${QUIET}${faces.map((f) => `@font-face{font-family:"${f.family}";font-weight:${f.weight};unicode-range:${f.range};src:url(data:font/woff2;base64,${base64(f.data)}) format("woff2")}`).join("")}</style>`);

/* ---------- the worker ---------- */
const PATIENCE = 20_000;
let worker: Worker | null = null, last = 0;
const waiting = new Map<number, (said: Said) => void>();
/** Ends the worker and everything it had to do. The next diagram starts a new one. The first in the row is the one it was on. */
function stop(error: string, tooLong = false) {
  worker?.terminate(); worker = null;
  const all = [...waiting]; waiting.clear();
  all.forEach(([id, done], at) => done({ id, error, final: tooLong && at === 0 }));
}
function ask(order: Omit<Ask, "id">): Promise<Said> {
  if (!worker) {
    worker = new Worker(new URL("./draw.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Said>) => { const done = waiting.get(e.data.id); waiting.delete(e.data.id); done?.(e.data); };
    worker.onerror = () => stop("The drawing program did not load.");
  }
  const id = ++last, clock = setTimeout(() => stop("Drawing took too long.", true), PATIENCE);
  return new Promise<Said>((done) => { waiting.set(id, done); worker!.postMessage({ ...order, id } satisfies Ask); }).finally(() => clearTimeout(clock));
}

/* ---------- what was drawn ---------- */
export type Drawn = { src: string; width: number; height: number } | { error: string };
const KEEP = 150, kept = new Map<string, Drawn | Promise<Drawn>>();
/** At once when it was drawn before: a message is drawn again when it is complete, and a picture may not blink then. */
export function draw(text: string, width: number, look: Look): Drawn | Promise<Drawn> {
  const key = `${width} ${look.key} ${text}`, had = kept.get(key);
  if (had) return had;
  const job = (async (): Promise<Drawn> => {
    let final = false, drawn: Drawn;
    try {
      const faces = await facesOf(look.font, text), said = await ask({ text, look, faces, width });
      if ("error" in said) { final = said.final; drawn = { error: said.error }; }
      else { final = true; drawn = { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(dressed((said as Picture).svg, faces))}`, width: said.width, height: said.height }; }
    } catch (e) { drawn = { error: (e as Error).message }; }
    if (final) kept.set(key, drawn); else kept.delete(key);
    return drawn;
  })();
  kept.set(key, job);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
  return job;
}

/** The picture as a PNG, sharp on any screen. An iPhone draws no canvas of more than 16 million points. */
export async function toPng({ src, width, height }: { src: string; width: number; height: number }): Promise<Blob> {
  const image = new Image(width, height); image.src = src; await image.decode();
  const scale = Math.min(3, Math.sqrt(16_000_000 / (width * height))), canvas = Object.assign(document.createElement("canvas"), { width: Math.floor(width * scale), height: Math.floor(height * scale) }), to = canvas.getContext("2d")!;
  to.fillStyle = lookNow().bg; to.fillRect(0, 0, canvas.width, canvas.height); to.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("The browser could not make the picture."))), "image/png"));
}
