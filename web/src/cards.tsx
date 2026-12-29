import { Lexer, type Token } from "marked";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { openFile } from "./files.tsx";
import { Icon } from "./icons.tsx";
import { keepLines, keepStill } from "./layout.tsx";
import { changedAgo, fileName, joined, sizeText } from "./lib.ts";
import type { Rendered } from "./markdown.tsx";
import { choose, missing, Parts } from "./media.tsx";
import { Save } from "./player.tsx";
import { Reader } from "./reader.tsx";
import { get, toast, useView } from "./state.ts";
import { placesOf } from "./text.ts";
import type { NamedFile, SessionFile } from "./types.ts";
import { CopyButton, ErrorLine, panel, Small } from "./ui.tsx";

/* The files that an answer names: links in its text, and cards for the finished ones. The server says which words are a file. The page only finds these words. */

/** src/secrets.ts and server.ts have the same words, but the page cannot load them. */
export const KEYS_SAY = "This file can hold keys, so Hwee does not show it.";
const FAR_SAYS = "Turn on Tailscale on this device to open files.";
export const fileOf = (id: string) => get().view?.files?.files.find((f) => f.id === id);
/** False at the public address. */
const isOpen = () => get().view?.files?.open !== false;
const srcOf = (what: string, f: SessionFile) => { const v = get().view!; return `/api/sessions/${v.id}/${what}?profile=${v.session!.profile}&file=${f.id}`; };
export const downloadSrc = (f: SessionFile) => srcOf("download", f);
/** `line`: 0 for none. */
export const textSrc = (f: SessionFile, line: number) => `${srcOf("file", f)}${line ? `&line=${line}` : ""}`;

/* ---------- one file ---------- */
/** At the public address only Markdown opens, by its path as before. */
export function openSessionFile(f: SessionFile, line = 0, from?: () => void): void {
  if (isOpen()) panel(f.name, <Reader f={f} line={line} from={from} />, { kind: "page", doc: true });
  else if (f.view === "markdown") openFile(f.path, "/", from);
  else toast(FAR_SAYS);
}
function openNamed(n: NamedFile): void {
  if (n.state === "keys") return toast(KEYS_SAY);
  if (n.state === "gone") return missing(n.path, <ErrorLine>File not found. It was deleted or moved.</ErrorLine>);
  const files = n.ids.flatMap((id) => fileOf(id) ?? []), ask = () => choose(n.as, files.map((f) => f.path), (path) => openSessionFile(files.find((f) => f.path === path)!, n.line, ask), "page");
  if (files.length === 1) return openSessionFile(files[0], n.line);
  if (!isOpen() && !files.some((f) => f.view === "markdown")) return toast(FAR_SAYS);
  ask();
}

/* ---------- the words in the text ---------- */
/** How a Markdown link has its address in the page. */
const address = (as: string) => { try { return encodeURI(as).replaceAll("%25", "%"); } catch { return as; } };
/** Outside of code marks "__init__.py" shows as a bold "init" and ".py". */
const plain = (tokens: Token[]): string => tokens.map((t) => ("tokens" in t && t.tokens ? plain(t.tokens) : "text" in t ? t.text : t.raw)).join("");
const BLOCK = "p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote, dt, dd, summary, div";
type Bit = { node: Text; from: number; /** No name in here counts: it is another link. */ shut: boolean; code: boolean; /** In a code block. "paths": one with nothing but full paths. */ pre: "" | "code" | "paths" };
/** The part of the text that this is in: a paragraph, a list, a table. */
const partOf = (root: HTMLElement, node: Node) => { while (node.parentNode !== root) node = node.parentNode!; return node as Element; };
/** The text as you read it. One name can go over several elements, but never over two paragraphs or lines. */
function textIn(root: HTMLElement, of: Rendered): { text: string; bits: Bit[] } {
  const bits: Bit[] = [], own = (n: Node) => n instanceof Element && n.matches(".setspot, .filespot, .codehead, .diagram"); let text = "", block: Element | null = null;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) => (own(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  while (walk.nextNode()) {
    const n = walk.currentNode;
    if (!(n instanceof Text)) { if ((n as Element).localName === "br") text += "\n"; continue; }
    const up = n.parentElement!, near = up.closest(BLOCK), at = near && near !== root && root.contains(near) ? near : partOf(root, n), pre = up.closest("pre");
    if (at !== block) { text += "\n"; block = at; }
    bits.push({ node: n, from: text.length, shut: up.closest("a, button, [data-href]") !== null, code: up.closest("code") !== null, pre: !pre ? "" : of.codes.some((c) => c.pre === pre && c.paths) ? "paths" : "code" });
    text += n.data;
  }
  return { text, bits };
}
/** Words that are no link, but a tap or a key says something. */
export function asButton(node: HTMLElement, go: (e: Event) => void) { node.role = "button"; node.tabIndex = 0; node.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") go(e); }; }
/** The element that the words go into. Only a file is a link: the others only say something. */
function wrap(n: NamedFile): HTMLElement {
  const link = n.state === "file" || n.state === "choose", node = document.createElement(link ? "a" : "span"), go = (e: Event) => { e.preventDefault(); openNamed(n); };
  node.className = n.state === "keys" ? "withkeys" : n.state === "gone" ? "doclink gone" : "doclink";
  node.title = n.state === "keys" ? KEYS_SAY : n.state === "gone" ? `File not found: ${n.path}` : n.state === "choose" ? `${n.ids.length} files have this name. Choose one` : n.path;
  node.onclick = go;
  if (link) (node as HTMLAnchorElement).href = "#";
  else asButton(node, go);
  return node;
}
/** Where the cards of one part of the text go: right below it. A new list keeps the place, so its cards stay in the page. */
type Spots = Map<Element, HTMLElement>;
type Drawn = { cards: { part: Element; spot: HTMLElement; of: NamedFile[] }[]; /** Before the words of a file with keys. */ signs: HTMLElement[] };
const NOTHING: Drawn = { cards: [], signs: [] };
/** Puts the links in the text and makes the places for the cards. `undo` gives the text back as it was, each node of it: only the places stay. */
function link(of: Rendered, root: HTMLElement, named: NamedFile[], spots: Spots): Drawn & { undo: () => void } {
  const { text, bits } = textIn(root, of), was = new Map<Node, string | ChildNode[]>(), keep = (n: Node) => { if (!was.has(n)) was.set(n, n instanceof Text ? n.data : [...n.childNodes]); }, signs: HTMLElement[] = [], first = new Map<NamedFile, Node>(), at = (i: number) => bits.findLastIndex((p) => p.from <= i);
  const fill = (n: NamedFile, node: HTMLElement) => { if (n.state === "keys") { const sign = document.createElement("i"); node.prepend(sign); signs.push(sign); } };
  const may = (n: NamedFile, from: number, to: number) => { const bare = !/[/.]/.test(n.as); return bits.slice(at(from), at(to - 1) + 1).every((p) => !p.shut && (p.pre ? p.pre === "paths" && n.block : !bare || p.code)); };
  const words = named.flatMap((of) => { const drawn = plain(Lexer.lexInline(of.as)); return [{ words: of.as, of }, ...(drawn === of.as ? [] : [{ words: drawn, of }])]; });
  // From the end: a text that is cut keeps its start.
  for (const { from, to, of: n } of placesOf(text, words, may).reverse()) {
    const a = bits[at(from)], b = bits[at(to - 1)], node = wrap(n);
    for (const { node: t } of [a, b]) { keep(t); for (let up = t.parentElement!; ; up = up.parentElement!) { keep(up); if (up.contains(a.node) && up.contains(b.node)) break; } }
    if (to - b.from < b.node.length) b.node.splitText(to - b.from);
    const start = from > a.from ? a.node.splitText(from - a.from) : a.node, end = a === b ? start : b.node;
    if (start === end) { start.replaceWith(node); node.append(start); } else { const range = document.createRange(); range.setStartBefore(start); range.setEndAfter(end); node.append(range.extractContents()); range.insertNode(node); }
    fill(n, node); first.set(n, node);
  }
  for (const to of root.querySelectorAll<HTMLElement>("[data-href]")) {
    const n = named.find((x) => x.as === to.dataset.href || address(x.as) === to.dataset.href);
    if (!n) continue;
    const node = wrap(n), before = first.get(n); keep(to); node.append(...to.childNodes); to.append(node); fill(n, node);
    if (!before || to.compareDocumentPosition(before) & Node.DOCUMENT_POSITION_FOLLOWING) first.set(n, to);
  }
  // A name that is not in the text as you read it, such as the address of an image, still has its card: at the end.
  const below = new Map<Element, NamedFile[]>();
  for (const n of named) if (n.card) { const part = first.has(n) ? partOf(root, first.get(n)!) : of.nodes.findLast((x) => x instanceof Element); if (part) below.set(part, [...(below.get(part) ?? []), n]); }
  for (const [part, spot] of spots) if (!below.has(part)) { spot.remove(); spots.delete(part); }
  const cards = [...below].map(([part, of]) => {
    const spot = spots.get(part) ?? Object.assign(document.createElement("div"), { className: "filespot" }), above = part.nextElementSibling?.matches(".setspot") ? part.nextElementSibling : part;
    spots.set(part, spot); if (above.nextElementSibling !== spot) above.after(spot);
    return { part, spot, of };
  });
  const undo = () => { for (const [n, all] of was) if (typeof all === "string") (n as Text).data = all; else (n as Element).replaceChildren(...all); };
  return { cards, signs, undo };
}

/* ---------- in the answer ---------- */
const FIRST = 4;
/** What the server said when this text was drawn. A card never looks at the newest list by itself: it would change its size before your place in the conversation is held. */
type Said = { named: NamedFile[]; /** Of the cards, by ID. */ files: Map<string, SessionFile>; open: boolean };
function Card({ n, said: { files, open } }: { n: NamedFile; said: Said }) {
  const f = files.get(n.ids[0]);
  if (!f) return null;
  return <div className="filecard" role="group" aria-label={f.name}><span className="type" aria-hidden="true">{f.name.split(".").pop()}</span>
    <div><b>{f.name}</b><small>{joined(n.later && "Changed later", sizeText(f.size), changedAgo(f.changed))}</small><Parts text={f.path.slice(0, -fileName(f.path).length)} /></div>
    <p className="does">{f.view !== "none" && <Small label="Open" sign="eye" onClick={() => openSessionFile(f)} />}{open && <Save src={downloadSrc(f)} name={f.name} type="" size={f.size} />}<CopyButton text={() => f.path} label="Copy path" /></p>
  </div>;
}
/** `memo`: also "5m ago" gets longer only when the cards are drawn again. */
const Cards = memo(function Cards({ of, said }: { of: NamedFile[]; said: Said }) {
  const [all, setAll] = useState(false), box = useRef<HTMLDivElement>(null), rest = of.length > FIRST + 1 ? of.length - FIRST : 0;
  return <div className="cardset" ref={box}>{(rest && !all ? of.slice(0, FIRST) : of).map((n) => <Card key={n.ids[0]} n={n} said={said} />)}
    {rest > 0 && <button className="btn more" type="button" aria-expanded={all} onClick={() => keepStill(box.current!, () => flushSync(() => setAll(!all)))}>{all ? "Show less" : `Show ${rest} more`}</button>}</div>;
});
/** One list of the server can change many texts. They are drawn together. */
let waiting: { text: HTMLElement; draw: () => void }[] = [];
function drawSoon(text: HTMLElement, draw: () => void): () => void {
  const one = { text, draw }; waiting.push(one);
  if (waiting.length === 1) void Promise.resolve().then(() => { const all = waiting; waiting = []; if (all.length) keepLines(all.map((x) => x.text), () => flushSync(() => { for (const x of all) x.draw(); })); });
  return () => { waiting = waiting.filter((x) => x !== one); };
}
/** Only these change the size of a text. */
const takesRoom = (said: Said | undefined) => said?.named.some((n) => n.card || n.state === "keys") ?? false;
/** The links and the cards of one text of Claude. Most texts name no file, and then this does nothing. */
export function Answer({ uuid, of }: { uuid: string; of: Rendered }) {
  const named = useView((v) => v.files?.named[uuid]), whole = useView((v) => v.files?.whole !== false), open = useView((v) => v.files?.open !== false);
  // When the disk did not answer for every path, nothing is said to be gone.
  const names = useMemo(() => (whole || !named?.some((n) => n.state === "gone") ? named : named.filter((n) => n.state !== "gone")), [named, whole]);
  const next = useMemo((): Said | undefined => names && { named: names, files: new Map(names.flatMap((n) => { const f = n.card && fileOf(n.ids[0]); return f ? [[f.id, f]] : []; })), open }, [names, open]);
  const [now, setNow] = useState(next), [{ cards, signs }, setDrawn] = useState(NOTHING), spots = useRef<Spots>(new Map()), root = () => of.nodes[0]?.parentElement;
  useLayoutEffect(() => {
    if (next === now) return;
    const text = root(); // an answer can draw nothing, such as only a comment
    if (!text || (!takesRoom(next) && !takesRoom(now))) return setNow(next);
    return drawSoon(text, () => setNow(next));
  }, [next]);
  useLayoutEffect(() => {
    if (!root()) return;
    if (!now?.named.length && !spots.current.size) return setDrawn(NOTHING);
    const { undo, ...drawn } = link(of, root()!, now?.named ?? [], spots.current);
    setDrawn((was) => (was === NOTHING && !drawn.cards.length && !drawn.signs.length ? was : drawn));
    return undo;
  }, [now, of]);
  return <>{signs.map((sign, i) => createPortal(<Icon name="lock" />, sign, `sign ${i}`))}{now && cards.map(({ part, spot, of: all }) => createPortal(<Cards of={all} said={now} />, spot, `cards ${of.nodes.indexOf(part as ChildNode)}`))}</>;
}
