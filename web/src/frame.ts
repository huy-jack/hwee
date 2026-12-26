import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { FromPage, ToPage } from "../../src/terminals.ts";

/*
 * The document with one terminal. The page shows it in a frame (terminal.tsx), because xterm.js makes its own styles
 * and the page allows none. It talks with the server by itself, and with the page only by small messages.
 */
export type FromFrame =
  | { type: "line"; state: "open" | "lost" | "gone" | "login"; text?: string } | { type: "name"; name: string; busy: boolean } | { type: "limit"; gb: number }
  | { type: "exit"; code: number; odd: boolean } | { type: "untyped" } | { type: "key"; key: "leave" | "toggle" } | { type: "text"; why: "ask" | "copy"; text: string };
export type ToFrame = { type: "focus" } | { type: "take"; why: "ask" | "copy" };

const id = location.hash.slice(1), tell = (m: FromFrame) => parent.postMessage({ terminal: id, ...m }, location.origin);

/* ---------- the look: the same colours and letters as the page ---------- */
const probe = document.body.appendChild(Object.assign(document.createElement("i"), { hidden: true })), dot = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
/** A colour of the page as #rrggbb: it can be written there in many ways. */
function colour(name: string): string {
  probe.style.color = `var(${name})`;
  dot.clearRect(0, 0, 1, 1); dot.fillStyle = getComputedStyle(probe).color; dot.fillRect(0, 0, 1, 1);
  return `#${[...dot.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}
function theme(): ITheme {
  const [background, foreground, soft, red, green, yellow, blue, magenta, cyan, mark] = ["--panel", "--text", "--soft", "--bad", "--plus", "--warn", "--hue-blue", "--hue-purple", "--hue-teal", "--new"].map(colour);
  const dark = parseInt(background.slice(1, 3), 16) < 128, [black, white] = dark ? [soft, foreground] : [foreground, soft];
  return { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: `${mark}55`, black, red, green, yellow, blue, magenta, cyan, white, brightBlack: soft, brightRed: red, brightGreen: green, brightYellow: yellow, brightBlue: blue, brightMagenta: magenta, brightCyan: cyan, brightWhite: foreground };
}
function letters() { probe.style.font = "var(--c13)/1 var(--mono)"; const { fontFamily, fontSize } = getComputedStyle(probe); return { fontFamily, fontSize: parseFloat(fontSize) }; }

const open = (_: MouseEvent, url: string) => { if (/^https?:/i.test(url)) window.open(url, "_blank", "noopener"); };
// A program can choose colours that nobody can read on this background, so the contrast is at least that of the page.
const term = new Terminal({ ...letters(), theme: theme(), scrollback: 5_000, minimumContrastRatio: 4.5, cursorBlink: true, macOptionIsMeta: false, linkHandler: { activate: open } }), fit = new FitAddon();
term.loadAddon(fit); term.loadAddon(new WebLinksAddon(open));
term.open(document.body);

/* ---------- the line to the shell ---------- */
let line: WebSocket | null = null, ended = false, retry: ReturnType<typeof setTimeout> | undefined, drawn = 0, away = 0;
const isOpen = () => line?.readyState === WebSocket.OPEN;
const send = (m: FromPage) => { if (isOpen()) line!.send(`1${JSON.stringify(m)}`); };
const asRgb = (hex: string) => `rgb:${hex.slice(1, 3)}/${hex.slice(3, 5)}/${hex.slice(5, 7)}`;
const sayColours = () => { const { foreground, background } = term.options.theme!; send({ type: "colours", text: asRgb(foreground!), back: asRgb(background!) }); };
/** The room here decides the size of the shell. */
const measure = () => { const s = fit.proposeDimensions(); return s && s.cols > 1 && s.rows > 0 && !Number.isNaN(s.cols) ? { cols: s.cols, rows: s.rows } : null; };
function claim(): void { const size = measure(); if (size && isOpen()) { term.resize(size.cols, size.rows); send({ type: "size", ...size }); } }

function connect(): void {
  clearTimeout(retry);
  const size = measure(), mine = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/terminals/${id}/ws${size ? `?cols=${size.cols}&rows=${size.rows}` : ""}`);
  line = mine;
  mine.onopen = sayColours;
  mine.onmessage = ({ data }: MessageEvent<string>) => {
    if (line !== mine) return;
    const text = data.slice(1);
    if (data[0] === "0") {
      // The shell waits when this page is too far behind, so it hears what is drawn. Not for each letter.
      term.write(text, () => { if (line !== mine) return; drawn += text.length; if (drawn >= 25_000) { send({ type: "drawn", n: drawn }); drawn = 0; } });
      return;
    }
    const m = JSON.parse(text) as ToPage;
    switch (m.type) {
      case "screen": drawn = 0; term.reset(); term.resize(m.cols, m.rows); term.write(m.data); tell({ type: "line", state: "open" }); tell({ type: "limit", gb: m.limitGb }); return;
      case "size": if (m.cols !== term.cols || m.rows !== term.rows) term.resize(m.cols, m.rows); return;
      case "name": return tell(m);
      case "untyped": return tell(m);
      case "exit": ended = true; term.options.cursorBlink = false; term.options.disableStdin = true; term.write("\x1b[?25l"); return tell(m);
    }
  };
  mine.onclose = () => { if (line !== mine || ended) return; line = null; tell({ type: "line", state: "lost" }); later(); };
}
/** A phone stops the page while you are in another app. The login can have ended too, or the shell, and only a normal request says so. */
function later(ms = 2_000): void {
  clearTimeout(retry);
  if (document.hidden) return; // it goes on when you look at it again
  retry = setTimeout(async () => {
    const res = await fetch("/api/terminals").catch(() => null), data = await res?.json().catch(() => null);
    if (res?.status === 401) return tell({ type: "line", state: "login" });
    if (res?.status === 403) return tell({ type: "line", state: "gone", text: data?.error });
    if (!res?.ok) return later();
    if (!data.terminals.some((t: { id: string }) => t.id === id)) return tell({ type: "line", state: "gone" });
    connect();
  }, ms);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { away = Date.now(); return; }
  if (ended) return;
  // After some time in the background the line can be dead, and nothing here says so.
  if (isOpen() && Date.now() - away > 20_000) { const old = line!; line = null; old.close(); }
  if (!line) connect();
});

/* ---------- keys ---------- */
term.onData((d) => { if (isOpen()) line!.send(`0${d}`); });
term.onBinary((d) => { if (isOpen()) line!.send(`2${d}`); });
// What a program asks the terminal is answered once, on the server. Here the answer would come from every page that is open.
const quiet = () => true, { parser } = term;
for (const name of [{ final: "c" }, { prefix: ">", final: "c" }, { prefix: "=", final: "c" }, { final: "n" }, { prefix: "?", final: "n" }, { intermediates: "$", final: "p" }, { prefix: "?", intermediates: "$", final: "p" }, { prefix: ">", final: "q" }, { final: "t" }]) parser.registerCsiHandler(name, quiet);
parser.registerDcsHandler({ intermediates: "$", final: "q" }, quiet);
for (const n of [4, 10, 11, 12]) parser.registerOscHandler(n, (d) => d.endsWith("?"));

const WINDOWS = /^Win/.test(navigator.platform);
const chosen = (why: "ask" | "copy"): string => {
  if (term.hasSelection()) return term.getSelection();
  if (why === "copy") return "";
  const { active: b } = term.buffer, rows: string[] = [];
  for (let y = b.viewportY; y < b.viewportY + term.rows; y++) { const row = b.getLine(y); if (!row) continue; const text = row.translateToString(true); if (row.isWrapped && rows.length) rows[rows.length - 1] += text; else rows.push(text); }
  return rows.join("\n").trimEnd();
};
term.attachCustomKeyEventHandler((e) => {
  const mine = (does?: () => void) => { if (e.type === "keydown") { e.preventDefault(); does?.(); } return false; };
  if (e.key === "Escape" && e.shiftKey) return mine(() => tell({ type: "key", key: "leave" }));
  if (e.code === "Backquote" && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return mine(() => tell({ type: "key", key: "toggle" }));
  if (e.code === "KeyC" && e.ctrlKey && e.shiftKey) return mine(() => tell({ type: "text", why: "copy", text: chosen("copy") }));
  if (e.code === "KeyV" && e.ctrlKey && e.shiftKey) return false; // the browser pastes it as plain text
  // As in the terminal of Windows. Everywhere else Ctrl+C and Ctrl+V belong to the program.
  if (WINDOWS && e.ctrlKey && !e.altKey && !e.shiftKey) { if (e.code === "KeyV") return false; if (e.code === "KeyC" && term.hasSelection()) return mine(() => { tell({ type: "text", why: "copy", text: chosen("copy") }); term.clearSelection(); }); }
  return true;
});
addEventListener("message", ({ source, origin, data }: MessageEvent<ToFrame>) => {
  if (source !== parent || origin !== location.origin) return;
  if (data.type === "focus") term.focus();
  else if (data.type === "take") tell({ type: "text", why: data.why, text: chosen(data.why) });
});
/** A finger scrolls the lines. In a program that shows its own pages, such as `less`, it does what the wheel of a mouse does. */
let finger: { y: number; moved: boolean; /** Not a whole line yet. */ rest: number } | null = null;
addEventListener("touchstart", (e) => { finger = e.touches.length === 1 ? { y: e.touches[0].clientY, moved: false, rest: 0 } : null; }, { passive: true });
addEventListener("touchmove", (e) => {
  if (!finger) return;
  const { clientX, clientY } = e.touches[0], deltaY = finger.y - clientY;
  if (!finger.moved && Math.abs(deltaY) < 8) return;
  e.preventDefault();
  if (term.buffer.active.type === "normal" && term.modes.mouseTrackingMode === "none") {
    const all = finger.rest + deltaY, line = term.element!.querySelector(".xterm-screen")!.clientHeight / term.rows, lines = Math.trunc(all / line);
    finger = { y: clientY, moved: true, rest: all - lines * line };
    if (lines) term.scrollLines(lines);
    return;
  }
  finger = { y: clientY, moved: true, rest: 0 };
  term.element!.querySelector(".xterm-screen")!.dispatchEvent(new WheelEvent("wheel", { deltaY, clientX, clientY, bubbles: true, cancelable: true }));
}, { passive: false });

/* ---------- the size and the look change ---------- */
new ResizeObserver(() => { if (!document.hidden) claim(); }).observe(document.body);
addEventListener("focus", claim);
function redraw(): void { Object.assign(term.options, letters(), { theme: theme() }); sayColours(); claim(); }
addEventListener("storage", () => setTimeout(redraw));
new MutationObserver(redraw).observe(document.documentElement, { attributes: true });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
document.fonts.addEventListener("loadingdone", redraw);
void document.fonts.load(`${term.options.fontSize}px ${term.options.fontFamily}`).catch(() => {});
connect();
