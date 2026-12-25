import DOMPurify from "dompurify";
import { marked } from "marked";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { colourBlock } from "./colour.tsx";
import { Drawing } from "./drawing.tsx";
import { openFile } from "./files.tsx";
import { get } from "./state.ts";
import { CopyButton } from "./ui.tsx";

/* ---------- files you can look at: Markdown, images, sound and video ---------- */
const PICTURES = "png|jpe?g|gif|webp", PLAYED = "mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac", ALL = `md|markdown|${PICTURES}|${PLAYED}`;
export const IMAGE = new RegExp(`\\.(${PICTURES})$`, "i"), MEDIA = new RegExp(`\\.(${PLAYED})$`, "i"), SHOWN = new RegExp(`\\.(${ALL})$`, "i");
const ANY = new RegExp(`\\.(${ALL})`, "i"), FILE_PATH = new RegExp(`(?<![\\p{L}\\p{N}_/:.~@-])(?:~\\/|\\/|(?:\\.{1,2}\\/)+)?(?:[\\p{L}\\p{N}_@.+-]+\\/)*[\\p{L}\\p{N}_@.+-]+\\.(?:${ALL})(?![\\p{L}\\p{N}_/-])`, "giu");
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...kids: (Node | string)[]) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
type From = () => void;
const docLink = (label: string, path: string, base: string, from?: From) => element("a", { className: "doclink", href: "#", title: `Preview ${path}`, onclick: (e) => { e.preventDefault(); openFile(path, base, from); } }, label);
/** The path of each file that the page can show opens a preview. */
function linkDocs(node: HTMLElement, base: string, from?: From) {
  if (!ANY.test(node.innerHTML)) return;
  for (const a of node.querySelectorAll("a[href]")) {
    const path = a.getAttribute("href")!.replace(/#.*$/, "");
    if (/^[a-z][\w+.-]*:|^\/\//i.test(path) || !SHOWN.test(path)) continue;
    let plain = path; try { plain = decodeURIComponent(path); } catch { /* a real % in the name */ }
    a.replaceWith(docLink(a.textContent, plain, base, from));
  }
  const texts: Text[] = [], walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement!.closest("a, pre, button")) texts.push(walk.currentNode as Text);
  for (const t of texts) {
    const parts: (Node | string)[] = []; let at = 0;
    for (const m of t.data.matchAll(FILE_PATH)) { parts.push(t.data.slice(at, m.index), docLink(m[0], m[0], base, from)); at = m.index + m[0].length; }
    if (at) t.replaceWith(...parts, t.data.slice(at));
  }
}

/** A code block: React puts its buttons in `head`. */
export type Code = { head: HTMLElement; pre: HTMLElement; language: string; text: string; /** Claude still writes it. */ open: boolean; /** A diagram: React draws the whole block here. */ spot?: HTMLElement };
export type Rendered = { nodes: ChildNode[]; codes: Code[] };
type RenderOptions = { /** The folder that short file paths start from. Null: no previews. */ base?: string | null; /** A file keeps its own line breaks, a message shows each one. */ breaks?: boolean; /** Where "Back" in a preview goes. */ from?: From; /** Claude still writes this text. */ live?: boolean };
/** Safe HTML elements from Markdown. React does not know them: `Page` puts them in the page. */
export function render(text: string, { base = get().view?.session?.cwd ?? "", breaks = true, from, live = false }: RenderOptions = {}): Rendered {
  const node = document.createElement("div");
  // Check boxes and images are not allowed below, so they become text first.
  const html = (marked.parse(text, { gfm: true, breaks, async: false }) as string).replace(/<input\b[^>]*type="checkbox"[^>]*>/g, (box) => (/\schecked/.test(box) ? "☑" : "☐")).replace(/<img\b[^>]*>/g, (img) => {
    const name = `[Image: ${img.match(/\salt="([^"]*)"/)?.[1] || "no name"}]`, src = img.match(/\ssrc="([^"]*)"/)?.[1] ?? "";
    return (IMAGE.test(src) || MEDIA.test(src)) && !/^[a-z][\w+.-]*:|^\/\//i.test(src) ? `<a href="${src}">${name}</a>` : `<em>${name}</em>`; // a file on the server opens in the preview
  });
  node.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "img"], FORBID_ATTR: ["style"] });
  node.querySelectorAll("a").forEach((a) => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
  node.querySelectorAll("table").forEach((t) => { const wrap = element("div", { className: "table" }); t.replaceWith(wrap); wrap.append(t); t.querySelectorAll("code, a").forEach((e) => e.classList.toggle("long", e.textContent.length > 30)); }); // only a long path can break
  const codes = [...node.querySelectorAll("pre")].map((pre): Code => {
    const language = pre.querySelector("code")?.className.match(/language-([\w+#-]+)/)?.[1] ?? "", source = pre.textContent.replace(/\n$/, "");
    const open = live && node.lastElementChild!.contains(pre) && !/\n[ \t>]*(`{3,}|~{3,})\s*$/.test(text);
    if (language === "mermaid") {
      const spot = element("div", { className: "code diagram" });
      pre.replaceWith(spot);
      return { head: spot, pre, language, text: source, open, spot };
    }
    const head = element("div", { className: "codehead" }, element("span", { textContent: language })), box = element("div", { className: "code" });
    pre.replaceWith(box); box.append(head, pre);
    return { head, pre, language, text: source, open };
  });
  if (base !== null) linkDocs(node, base, from); // a file links its own paths
  return { nodes: [...node.childNodes], codes };
}
type Click = { onClick?: React.MouseEventHandler<HTMLDivElement> };
/** On its own and before the diagrams: React runs the effects in this order, so a diagram is in the page when it asks for its width. */
function Nodes({ of, onClick }: { of: Rendered } & Click) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current!.replaceChildren(...of.nodes);
    const ends = of.codes.filter((c) => !c.spot && !c.open).map((c) => colourBlock(c.pre, c.language, c.text));
    return () => { for (const end of ends) end(); };
  }, [of]);
  return <div className="md" ref={ref} onClick={onClick} />;
}
/** `buttons` come before "Copy" in the head of a code block. */
export function Page({ of, buttons, onClick }: { of: Rendered; buttons?: (code: Code) => ReactNode } & Click) {
  return <><Nodes of={of} onClick={onClick} />{of.codes.map((code, n) => (code.spot ? createPortal(<Drawing text={code.text} open={code.open} />, code.spot, String(n))
    : createPortal(<>{buttons?.(code)}<CopyButton text={() => code.text} /></>, code.head, String(n))))}</>;
}
export function Markdown({ text, base, breaks, live }: { text: string } & Omit<RenderOptions, "from">) {
  const of = useMemo(() => render(text, { base, breaks, live }), [text, base, breaks, live]);
  return <Page of={of} />;
}
