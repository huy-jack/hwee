import DOMPurify from "dompurify";
import { marked } from "marked";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Answer } from "./cards.tsx";
import { colourBlock } from "./colour.tsx";
import { Drawing } from "./drawing.tsx";
import { openFile } from "./files.tsx";
import { Sets } from "./media.tsx";
import { get } from "./state.ts";
import { isAddress, leadsAway, namesFinished } from "./text.ts";
import { CopyButton } from "./ui.tsx";

/* ---------- files you can look at: Markdown, images, sound and video ---------- */
const PICTURES = "png|jpe?g|gif|webp", PLAYED = "mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac", ALL = `md|markdown|${PICTURES}|${PLAYED}`;
export const IMAGE = new RegExp(`\\.(${PICTURES})$`, "i"), MEDIA = new RegExp(`\\.(${PLAYED})$`, "i"), SHOWN = new RegExp(`\\.(${ALL})$`, "i");
/** A path to a file of one of these types. */
const pathTo = (types: string, top = "", slash = "\\/") => new RegExp(`(?<![\\p{L}\\p{N}_/:.~@-])(?:${top}~${slash}|${slash}|(?:\\.{1,2}${slash})+)?(?:[\\p{L}\\p{N}_@.+-]+${slash})*[\\p{L}\\p{N}_@.+-]+\\.(?:${types})(?![\\p{L}\\p{N}_/-])`, "giu");
const ANY = new RegExp(`\\.(${ALL})`, "i"), TYPES = [ALL, `${PICTURES}|${PLAYED}`];
const PATHS = { "": TYPES.map((t) => pathTo(t)), /** Also "C:\\Users\\you\\a.png". */ windows: TYPES.map((t) => pathTo(t, "[A-Za-z]:[\\\\/]|", "[\\\\/]")) };
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...kids: (Node | string)[]) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
type From = () => void;
const docLink = (label: string, path: string, base: string, from?: From) => { const a = element("a", { className: "doclink", href: "#", title: `Preview ${path}`, onclick: (e) => { e.preventDefault(); openFile(path, base, from); } }, label); a.dataset.path = path; return a; };
/** Never inside a cell or a sentence: a set goes below the whole paragraph, list or table. Images that follow each other become one set. */
function spotsIn(node: HTMLElement): SetSpot[] {
  const out: SetSpot[] = [];
  let before: SetSpot | null = null; // the part right above has only images
  for (const part of [...node.children] as HTMLElement[]) {
    const names = [...part.querySelectorAll<HTMLAnchorElement>("a.doclink")].flatMap((link) => { const as = link.dataset.path!; return IMAGE.test(as) || MEDIA.test(as) ? [{ as, link, shown: "image" in link.dataset }] : []; });
    if (!names.length) { before = null; continue; }
    const alone = part.localName === "p" && names.every((n) => n.shown) && !part.textContent.replaceAll(/\[Image: [^\]]*\]/g, "").trim();
    if (alone && before) { before.names.push(...names); before.alone.push(part); part.after(before.spot); continue; }
    const set: SetSpot = { spot: element("div", { className: "setspot", hidden: true }), names, alone: alone ? [part] : [] };
    part.after(set.spot); out.push(set); before = alone ? set : null;
  }
  return out;
}
/** In an answer only the server knows what a name means. A link to a file waits for that as plain words, so it never leads to an address of Hwee. */
function holdFiles(node: HTMLElement) {
  for (const a of node.querySelectorAll<HTMLAnchorElement>("a[data-href], a[href]")) {
    const href = a.getAttribute("href"), to = href ?? a.dataset.href!, path = to.replace(/#.*$/, "");
    if (href === null && !isAddress(path) && (IMAGE.test(path) || MEDIA.test(path))) { a.setAttribute("href", to); delete a.dataset.href; continue; } // "C:/a.png" looked like a strange address and was taken away. The next step makes a button of it
    if (href !== null && (leadsAway(href, location.href) || (!isAddress(path) && (IMAGE.test(path) || MEDIA.test(path))))) { delete a.dataset.href; continue; } // linkDocs has the pictures, video and sound
    const words = element("span", {}, ...a.childNodes); words.dataset.href = to; a.replaceWith(words);
  }
}
/** The path of each file that the page can show opens a preview. `answer`: only pictures, sound and video. */
function linkDocs(node: HTMLElement, base: string, answer: boolean, from?: From) {
  if (!ANY.test(node.innerHTML)) return;
  for (const a of node.querySelectorAll("a[href]")) {
    const path = a.getAttribute("href")!.replace(/#.*$/, "");
    if (isAddress(path) || !SHOWN.test(path)) continue;
    let plain = path; try { plain = decodeURIComponent(path); } catch { /* a real % in the name */ }
    const link = docLink(a.textContent, plain, base, from);
    if (a.classList.contains("image")) link.dataset.image = "";
    a.replaceWith(link);
  }
  const texts: Text[] = [], walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement!.closest("a, pre, button, [data-href]")) texts.push(walk.currentNode as Text);
  for (const t of texts) {
    const parts: (Node | string)[] = []; let at = 0;
    for (const m of t.data.matchAll(PATHS[get().windows && "windows"][answer ? 1 : 0])) { parts.push(t.data.slice(at, m.index), docLink(m[0], m[0], base, from)); at = m.index + m[0].length; }
    if (at) t.replaceWith(...parts, t.data.slice(at));
  }
}

/** A code block: React puts its buttons in `head`. */
export type Code = { head: HTMLElement; pre: HTMLElement; language: string; text: string; /** Claude still writes it. */ open: boolean; /** A diagram: React draws the whole block here. */ spot?: HTMLElement; /** Only full paths, one on each line: in an answer they are names of files. */ paths: boolean };
/** Where the pictures of a part of the text go: below it. `shown`: written as an image. `alone`: paragraphs with nothing but images. */
export type SetSpot = { spot: HTMLElement; names: { as: string; link: HTMLAnchorElement; shown: boolean }[]; alone: HTMLElement[] };
export type Rendered = { nodes: ChildNode[]; codes: Code[]; sets: SetSpot[]; /** An answer that names a file which can get a card. */ finished: boolean };
type RenderOptions = { /** The folder that short file paths start from. Null: no previews. */ base?: string | null; /** A file keeps its own line breaks, a message shows each one. */ breaks?: boolean; /** Where "Back" in a preview goes. */ from?: From; /** Claude still writes this text. */ live?: boolean; /** An answer: pictures and cards show below the part that names them, and the server says which name is a file. */ sets?: boolean };
/** Safe HTML elements from Markdown. React does not know them: `Page` puts them in the page. */
export function render(text: string, { base = get().view?.session?.cwd ?? "", breaks = true, from, live = false, sets = false }: RenderOptions = {}): Rendered {
  const node = document.createElement("div"), answer = sets || live;
  // Check boxes and images are not allowed below, so they become text first.
  const drawn = (marked.parse(text, { gfm: true, breaks, async: false }) as string).replace(/<input\b[^>]*type="checkbox"[^>]*>/g, (box) => (/\schecked/.test(box) ? "☑" : "☐")).replace(/<img\b[^>]*>/g, (img) => {
    const name = `[Image: ${img.match(/\salt="([^"]*)"/)?.[1] || "no name"}]`, src = img.match(/\ssrc="([^"]*)"/)?.[1] ?? "";
    return (IMAGE.test(src) || MEDIA.test(src)) && !isAddress(src) ? `<a href="${src}" class="image">${name}</a>` : `<em>${name}</em>`; // a file on the server opens in the preview
  });
  const html = answer ? drawn.replace(/<a href="([^"]*)"/g, '<a data-href="$1" href="$1"') : drawn; // DOMPurify takes "server.ts:120" away
  node.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "img"], FORBID_ATTR: ["style"] });
  for (const e of node.querySelectorAll("*")) if (e instanceof HTMLAnchorElement) { e.target = "_blank"; e.rel = "noopener noreferrer"; } else { e.removeAttribute("href"); e.removeAttribute("xlink:href"); } // an <area>, or a link in a drawing or a formula
  if (answer) holdFiles(node);
  for (const n of [...node.childNodes]) if (sets && n instanceof Text && n.data.trim()) { const part = element("span", {}); n.replaceWith(part); part.append(n); } // after raw HTML words can stand alone, and cards go below an element
  node.querySelectorAll("table").forEach((t) => { const wrap = element("div", { className: "table" }); t.replaceWith(wrap); wrap.append(t); t.querySelectorAll("code, a, [data-href]").forEach((e) => e.classList.toggle("long", e.textContent.length > 30)); }); // only a long path can break
  const codes = [...node.querySelectorAll("pre")].map((pre): Code => {
    const language = pre.querySelector("code")?.className.match(/language-([\w+#-]+)/)?.[1] ?? "", source = pre.textContent.replace(/\n$/, "");
    const open = live && node.lastElementChild!.contains(pre) && !/\n[ \t>]*(`{3,}|~{3,})\s*$/.test(text);
    if (language === "mermaid") {
      const spot = element("div", { className: "code diagram" });
      pre.replaceWith(spot);
      return { head: spot, pre, language, text: source, open, spot, paths: false };
    }
    const head = element("div", { className: "codehead" }, element("span", { textContent: language })), box = element("div", { className: "code" });
    pre.replaceWith(box); box.append(head, pre);
    return { head, pre, language, text: source, open, paths: sets && source.split("\n").every((l) => !l.trim() || (/^~?\/\S*$/.test(l.trim()) || (get().windows && /^[a-z]:[\\/]\S*$/i.test(l.trim())))) };
  });
  if (base !== null) linkDocs(node, base, answer, from); // a file links its own paths
  return { sets: sets ? spotsIn(node) : [], nodes: [...node.childNodes], codes, finished: sets && namesFinished(text) };
}
type Click = { onClick?: React.MouseEventHandler<HTMLDivElement> };
/** On its own and before the diagrams: React runs the effects in this order, so a diagram is in the page when it asks for its width. */
function Nodes({ of, onClick }: { of: Rendered } & Click) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current!.replaceChildren(...of.nodes);
    const ends = of.codes.filter((c) => !c.spot && !c.open && !c.paths /* the colours would come over its links */).map((c) => colourBlock(c.pre, c.language, c.text));
    return () => { for (const end of ends) end(); };
  }, [of]);
  return <div className="md" ref={ref} onClick={onClick} />;
}
/** `buttons` come before "Copy" in the head of a code block. */
/** `uuid`: the text of Claude that this is, so its pictures and files can show. */
export function Page({ of, buttons, onClick, uuid }: { of: Rendered; buttons?: (code: Code) => ReactNode; uuid?: string } & Click) {
  return <><Nodes of={of} onClick={onClick} />{of.sets.length > 0 && <Sets spots={of.sets} uuid={uuid} />}{uuid && <Answer uuid={uuid} of={of} />}{of.codes.map((code, n) => (code.spot ? createPortal(<Drawing text={code.text} open={code.open} />, code.spot, String(n))
    : createPortal(<>{buttons?.(code)}<CopyButton text={() => code.text} /></>, code.head, String(n))))}</>;
}
export function Markdown({ text, base, breaks, live }: { text: string } & Omit<RenderOptions, "from">) {
  const of = useMemo(() => render(text, { base, breaks, live }), [text, base, breaks, live]);
  return <Page of={of} />;
}
