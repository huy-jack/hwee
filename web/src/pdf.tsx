import * as pdf from "pdfjs-dist/legacy/build/pdf.mjs";
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs"; // after the line above: it takes its parts from there
import script from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import { attempt, message, readPart } from "./api.ts";
import { downloadSrc, fileOf } from "./cards.tsx";
import { KEY } from "./lib.ts";
import { loadSessionFiles } from "./live.ts";
import { Icon } from "./icons.tsx";
import { Head, NO_READER } from "./reader.tsx";
import type { SessionFile } from "./types.ts";
import { ErrorLine, Soft } from "./ui.tsx";

/* The pages of a PDF, drawn by PDF.js. It is a file from outside: nothing in it runs, no form of it is filled in or sent, and no address in it loads by itself. This part of the page is loaded only when you open a PDF. The "legacy" build is the same reader for browsers that are more than a few months old. */
/** The letters, fonts and picture readers that a PDF may need. vite.config.ts copies them. */
const PARTS = `/pdf/${pdf.version}/`;

/** Reads the file in parts, so page 1 of a large one is there at once. Each part says which version it belongs to. A disk or a server that is away for a moment gets three more tries. */
const PART = 256 * 1024, WAITS = [300, 1_000, 3_000];
class Parts extends pdf.PDFDataRangeTransport {
  #src: string; #failed: (e: unknown) => void; #gone = new AbortController();
  constructor(f: SessionFile, failed: (e: unknown) => void) { super(f.size, null); this.#src = `${downloadSrc(f)}&v=${f.changed}`; this.#failed = failed; }
  override abort() { this.#gone.abort(); }
  override async requestDataRange(from: number, to: number) {
    const { signal } = this.#gone;
    for (let n = 0; !signal.aborted; n++) {
      let bytes: Uint8Array | null = null;
      try { bytes = await readPart(this.#src, from, to, signal); } catch (e) {
        if (signal.aborted) return;
        const { status } = e as { status?: number };
        if (n === WAITS.length || (status && status !== 503)) { this.abort(); return this.#failed(e); }
      }
      if (signal.aborted) return;
      if (bytes) return this.onDataRange(from, bytes);
      await new Promise((r) => setTimeout(r, WAITS[n]));
    }
  }
}

/** A PDF can name any address. Only the web and a letter open, when you press them, in a new tab. A place in the PDF itself has no address, and a file inside the PDF stays there. */
class Links extends PDFLinkService {
  override addLinkAttributes(link: HTMLAnchorElement, url: string) { if (/^(https?|mailto):/i.test(url)) super.addLinkAttributes(link, url); }
  override getDestinationHash() { return "#"; }
  override getAnchorUrl() { return "#"; }
  override getAttachmentContent() { return Promise.resolve(null as never); }
}

const STEP = 1.25, MOST = 5;
/** Larger and smaller. The point under the mouse or between the fingers stays where it is. Without a point: the middle. */
function zoomIn(viewer: PDFViewer, box: HTMLDivElement, signal: AbortSignal) {
  /** The size where the page fills the width, and the smallest one: the whole page. */
  const sizes = () => { const v = viewer.getPageView(viewer.currentPageNumber - 1), wide = box.clientWidth / v.width * v.scale; return { v, wide, least: Math.min(wide, box.clientHeight / v.height * v.scale) }; };
  const to = (scale: number, x?: number, y?: number) => {
    if (!viewer.pagesCount) return;
    const { v, wide, least } = sizes(), b = box.getBoundingClientRect(), px = x ?? b.x + b.width / 2, py = y ?? b.y + b.height / 2, page: Element = document.elementFromPoint(px, py)?.closest(".pdfViewer > .page") ?? v.div, was = page.getBoundingClientRect(), next = Math.min(Math.max(MOST, wide), Math.max(least, scale));
    if (Math.abs(next / wide - 1) < .01) viewer.currentScaleValue = "page-width";
    else if (x === undefined || next < .11) viewer.currentScale = next; // the other way knows no smaller ones
    else viewer.updateScale({ scaleFactor: next / viewer.currentScale, drawingDelay: 400 }); // while you move, the picture only grows: to draw each step is slow
    const is = page.getBoundingClientRect();
    box.scrollLeft += is.x + (px - was.x) / was.width * is.width - px; box.scrollTop += is.y + (py - was.y) / was.height * is.height - py;
  };
  let goal = 0, apart = 0, start = 1;
  box.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // two fingers on a trackpad come as Ctrl and the wheel
    e.preventDefault();
    const now = viewer.currentScale; if (Math.abs(goal / now - 1) > .05) goal = now; // the viewer rounds, and many small steps must not get lost
    goal *= Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100); to(goal, e.clientX, e.clientY);
  }, { passive: false, signal });
  const between = ({ touches: [p, q] }: TouchEvent) => Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY);
  box.addEventListener("touchstart", (e) => { if (e.touches.length === 2) { apart = between(e); start = viewer.currentScale; } }, { passive: true, signal });
  box.addEventListener("touchmove", (e) => { if (e.touches.length !== 2 || !apart) return; e.preventDefault(); const [p, q] = e.touches; to(start * between(e) / apart, (p.clientX + q.clientX) / 2, (p.clientY + q.clientY) / 2); }, { passive: false, signal });
  /** A step of a button stops where the page fills the width. */
  return (by: number) => { if (!viewer.pagesCount) return; const now = viewer.currentScale, { wide } = sizes(), next = now * by; to((now < wide * .99 && next > wide) || (now > wide * 1.01 && next < wide) ? wide : next); };
}

/** So long a worker may take to end by itself after you closed its PDF. */
const LAST = 1_000;
class Missing extends Error {}
type Tell = { page: (n: number, of: number) => void; failed: (e: unknown) => void };
/** Shows it from page `first` on. `close` ends the worker and every request, also in the middle of the load. */
function show(box: HTMLDivElement, f: SessionFile, first: number, tell: Tell) {
  const gone = new AbortController(), { signal } = gone, eventBus = new EventBus(), linkService = new Links({ eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: "noopener noreferrer", ignoreDestinationZoom: true });
  const viewer = new PDFViewer({ container: box, eventBus, linkService, annotationMode: pdf.AnnotationMode.ENABLE, annotationEditorMode: pdf.AnnotationEditorType.DISABLE, imageResourcesPath: `${PARTS}web/images/`, removePageBorders: true, enableSelectionRendering: false, abortSignal: signal } as ConstructorParameters<typeof PDFViewer>[0]); // its types forgot the signal
  linkService.setViewer(viewer);
  const failed = (e: unknown) => { if (signal.aborted) return; close(); tell.failed(e); }, range = new Parts(f, failed);
  // PDF.js could start it by itself. But closed in the middle of the load, such a worker ends with an error, and without its script the pages would hold up all of Hwee.
  const worker = new Worker(script, { type: "module" }); let loaded = false;
  worker.addEventListener("error", () => { if (!loaded) failed(new Missing()); }, { signal });
  const task = pdf.getDocument({ worker: new pdf.PDFWorker({ port: worker as never }), range, rangeChunkSize: PART, disableAutoFetch: true, disableStream: true, useWasm: false, enableXfa: false, cMapUrl: `${PARTS}cmaps/`, standardFontDataUrl: `${PARTS}standard_fonts/`, wasmUrl: `${PARTS}wasm/` });
  const close = () => {
    if (signal.aborted) return;
    range.abort(); sized.disconnect(); viewer.setDocument(null as never); linkService.setDocument(null); gone.abort();
    void viewer.l10n!.destroy(); if (!loaded) worker.terminate();
    // It hears that it must end only after its work, and a very large picture takes seconds.
    const late = setTimeout(() => worker.terminate(), LAST);
    void task.destroy().catch(() => {}).finally(() => { clearTimeout(late); worker.terminate(); });
  };
  eventBus.on("pagesinit", () => { viewer.currentScaleValue = "page-width"; if (first > 1) viewer.currentPageNumber = Math.min(first, viewer.pagesCount); tell.page(viewer.currentPageNumber, viewer.pagesCount); });
  eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => tell.page(pageNumber, viewer.pagesCount));
  // A phone turns, or the window gets another size: a page that fills the width goes on to fill it.
  let width = box.clientWidth;
  const sized = new ResizeObserver(() => { if (!box.clientWidth /* the window closes */ || box.clientWidth === width) return; width = box.clientWidth; if (viewer.currentScaleValue === "page-width") viewer.currentScaleValue = "page-width"; });
  sized.observe(box);
  void (async () => {
    const doc = await task.promise; loaded = true;
    await doc.getPage(1); // a PDF without a page that can be read
    if (signal.aborted) return;
    // The viewer calls each answer that does not come an error, also when you closed it meanwhile. Without the language of the PDF it does as well.
    for (const name of ["getPage", "getMetadata"] as const) { const ask = (doc[name] as (n?: number) => Promise<unknown>).bind(doc); Object.assign(doc, { [name]: (n?: number) => ask(n).catch((e) => (signal.aborted || name === "getMetadata" ? new Promise(() => {}) : Promise.reject(e))) }); }
    if (doc.numPages > 10_000) throw new Error("PDF.js shows only one page at a time then, with no way to the next.");
    linkService.setDocument(doc); viewer.setDocument(doc);
  })().catch(failed);
  return { close, zoom: zoomIn(viewer, box, signal) };
}

type Stop = { text: string; /** What a button can do about it. */ next: "" | "Try again" | "Open again" };
const NOT_HERE = "Download it to open it in another app.";
/** Only an error of a request has a `status`, or `lost` when nobody answered. Each other one is about the PDF. */
function why(e: unknown): Stop {
  const { status, lost } = e as { status?: number; lost?: boolean };
  if (status || lost) return { text: message(e), next: status === 409 ? "Open again" : lost || status! >= 500 ? "Try again" : "" };
  if (e instanceof Missing) return { text: NO_READER, next: "" };
  return { text: e instanceof pdf.PasswordException ? `This PDF has a password. ${NOT_HERE}` : `Hwee cannot show this PDF. ${NOT_HERE}`, next: "" };
}

export default function Pdf({ f, from }: { f: SessionFile; from?: () => void }) {
  const [file, setFile] = useState(f), [turn, setTurn] = useState(0), [page, setPage] = useState<{ n: number; of: number } | null>(null), [stop, setStop] = useState<Stop | null>(null);
  const box = useRef<HTMLDivElement>(null), zoom = useRef((_: number) => {}), last = useRef(1);
  useEffect(() => {
    const shown = show(box.current!, file, last.current, { page: (n, of) => { last.current = n; setPage({ n, of }); }, failed: (e) => { setPage(null); setStop(why(e)); } });
    zoom.current = shown.zoom;
    return shown.close;
  }, [turn]);
  const again = async () => { if (stop!.next === "Open again") { await loadSessionFiles(); setFile(fileOf(f.id) ?? file); } setStop(null); setTurn(turn + 1); };
  return <>
    <Head f={file} from={from}>{page && <>
      <small className="place">{`${page.n} of ${page.of}`}</small>
      <button className="ico" type="button" aria-label="Smaller" title="Smaller" onClick={() => zoom.current(1 / STEP)}><Icon name="zoomout" /></button>
      <button className="ico" type="button" aria-label="Larger" title={`Larger, or ${KEY}and the wheel`} onClick={() => zoom.current(STEP)}><Icon name="zoom" /></button></>}</Head>
    {stop ? <><ErrorLine>{stop.text}</ErrorLine>{stop.next && <button className="btn" type="button" onClick={(e) => void attempt(e.currentTarget, again)}>{stop.next}</button>}</>
      : <div className="pdfbox"><div ref={box} tabIndex={0} role="region" aria-label={`Pages of ${f.name}`}><div className="pdfViewer" /></div>{!page && <Soft>Loading…</Soft>}</div>}
  </>;
}
