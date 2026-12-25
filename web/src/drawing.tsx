import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { draw, lookNow, onLook, toPng, type Drawn } from "./draw.ts";
import { Icon } from "./icons.tsx";
import { keepStill, swapPart } from "./layout.tsx";
import { fine, KEY } from "./lib.ts";
import { get, setNow, toast } from "./state.ts";
import { closeDialog, CopyButton, openDialog, Small } from "./ui.tsx";

type Shot = Extract<Drawn, { src: string }>;
/** A diagram that Claude wrote as Mermaid text, as a picture. The text when it has a mistake. */
export function Drawing({ text, open }: { text: string; open: boolean }) {
  const look = useSyncExternalStore(onLook, lookNow), body = useRef<HTMLDivElement>(null), [drawn, setDrawn] = useState<Drawn | null>(null), [source, setSource] = useState(false), up = useRef(0);
  const swap = () => { up.current = swapPart(body.current!, () => flushSync(() => setSource(!source)), up.current); };
  useLayoutEffect(() => {
    if (open) return;
    const got = draw(text, Math.round(body.current!.clientWidth) || 640, look); // no width: in a part that is closed now
    if (!(got instanceof Promise)) return setDrawn(got);
    let on = true;
    void got.then((d) => { if (on) keepStill(body.current!, () => flushSync(() => setDrawn(d))); });
    return () => { on = false; };
  }, [text, open, look]);
  const failed = drawn && "error" in drawn, shot = drawn && "src" in drawn ? drawn : null;
  return <>
    <div className="codehead"><span>{failed ? "mermaid" : "Diagram"}{failed && <small title={drawn.error}>Not drawn: the text has a mistake</small>}</span>
      {shot && <Small label={source ? "Show picture" : "Show text"} sign={source ? "eye" : "run"} onClick={swap} />}{shot && <SaveButton shot={shot} />}{!open && <CopyButton text={() => text} />}</div>
    <div ref={body}>{failed || source ? <pre><code>{text}</code></pre>
      : shot ? <button className="drawn" type="button" aria-label="Open the diagram large" title="Open it large" onClick={() => openBig(shot)}><img src={shot.src} width={shot.width} height={shot.height} alt="Diagram" /></button>
        : <p className="drawing">Drawing…</p>}</div>
  </>;
}

/** A phone gets its share sheet, where "Save Image" is. A computer downloads the file. */
async function save(shot: Shot) {
  try {
    const file = new File([await toPng(shot)], "diagram.png", { type: "image/png" });
    if (!fine() && navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] });
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) { if ((e as Error).name !== "AbortError") toast("The picture could not be saved."); } // AbortError: you closed the share sheet
}
const SaveButton = ({ shot }: { shot: Shot }) => <Small label="Save" sign="install" title="Save as a picture (PNG)" onClick={() => void save(shot)} />;

/* ---------- large, to zoom and move ---------- */
/** Opened from a file in a window, "Back" goes to that file. */
function openBig(shot: Shot) {
  const { dialog: was } = get();
  openDialog(<Big shot={shot} back={was ? () => setNow({ dialog: was }) : undefined} />);
}
const MOST = 4, STEP = 1.25;
function Big({ shot, back }: { shot: Shot; back?: () => void }) {
  const area = useRef<HTMLDivElement>(null), image = useRef<HTMLImageElement>(null), [zoom, setZoom] = useState(1), now = useRef(1), fit = useRef(1);
  /** The point under the mouse or between the fingers stays where it is. Without a point: the middle. */
  const to = (z: number, x?: number, y?: number) => {
    const a = area.current!, i = image.current!, box = a.getBoundingClientRect(), px = x ?? box.x + box.width / 2, py = y ?? box.y + box.height / 2, was = i.getBoundingClientRect(), partX = (px - was.x) / was.width, partY = (py - was.y) / was.height;
    now.current = Math.min(MOST, Math.max(Math.min(fit.current, 1) / 2, z));
    flushSync(() => setZoom(now.current));
    const is = i.getBoundingClientRect();
    a.scrollLeft += is.x + partX * is.width - px; a.scrollTop += is.y + partY * is.height - py;
  };
  const whole = () => { const a = area.current!, { paddingLeft: side } = getComputedStyle(a), pad = 2 * parseFloat(side); fit.current = Math.min(1.5, (a.clientWidth - pad) / shot.width, (a.clientHeight - pad) / shot.height); to(fit.current); };
  useLayoutEffect(() => {
    const a = area.current!;
    // The window opens after this, so the first size comes from the observer. It also tells when a phone turns.
    let first = true;
    const size = new ResizeObserver(() => { if (first || now.current === fit.current) whole(); if (first) a.focus(); first = false; });
    size.observe(a);
    let from = 0, at = 1;
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); to(now.current * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100), e.clientX, e.clientY); }; // two fingers on a trackpad come as Ctrl and the wheel
    const apart = ({ touches: [p, q] }: TouchEvent) => Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY), start = (e: TouchEvent) => { if (e.touches.length === 2) { from = apart(e); at = now.current; } };
    const move = (e: TouchEvent) => { if (e.touches.length !== 2 || !from) return; e.preventDefault(); const [p, q] = e.touches; to(at * apart(e) / from, (p.clientX + q.clientX) / 2, (p.clientY + q.clientY) / 2); };
    a.addEventListener("wheel", wheel, { passive: false }); a.addEventListener("touchstart", start, { passive: true }); a.addEventListener("touchmove", move, { passive: false });
    return () => { size.disconnect(); a.removeEventListener("wheel", wheel); a.removeEventListener("touchstart", start); a.removeEventListener("touchmove", move); };
  }, []);
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button || e.pointerType !== "mouse") return; // a finger scrolls by itself
    const a = e.currentTarget, x = e.clientX + a.scrollLeft, y = e.clientY + a.scrollTop;
    a.setPointerCapture(e.pointerId); a.classList.add("grabbed");
    a.onpointermove = (m) => { a.scrollLeft = x - m.clientX; a.scrollTop = y - m.clientY; };
    a.onpointerup = a.onpointercancel = () => { a.onpointermove = null; a.classList.remove("grabbed"); };
  };
  const key = (e: React.KeyboardEvent) => { const go = { "+": () => to(now.current * STEP), "=": () => to(now.current * STEP), "-": () => to(now.current / STEP), 0: whole }[e.key]; if (go && !e.ctrlKey && !e.metaKey) { e.preventDefault(); go(); } };
  return <div className="big" onKeyDown={key}>
    <div className="panelhead">{back ? <Small label="Back" sign="back" onClick={back} /> : <h3>Diagram</h3>}<span>
      <button className="ico" type="button" aria-label="Smaller" title="Smaller (-)" onClick={() => to(now.current / STEP)}><Icon name="zoomout" /></button><small aria-live="polite">{`${Math.round(zoom * 100)}%`}</small>
      <button className="ico" type="button" aria-label="Larger" title={`Larger (+), or ${KEY}and the wheel`} onClick={() => to(now.current * STEP)}><Icon name="zoom" /></button>
      <button className="ico" type="button" aria-label="Show all of it" title="Show all of it (0)" onClick={whole}><Icon name="fit" /></button>
      <button className="ico" type="button" aria-label="Save as a picture" title="Save as a picture (PNG)" onClick={() => void save(shot)}><Icon name="install" /></button>
      <button className="ico" type="button" aria-label="Close" title="Close (Esc)" onClick={closeDialog}><Icon name="close" /></button></span></div>
    <div className="area" ref={area} tabIndex={0} aria-label="The diagram. Scroll to move it." onPointerDown={drag} onDoubleClick={(e) => (now.current > fit.current ? whole() : to(Math.max(1, fit.current * 2), e.clientX, e.clientY))}>
      <img ref={image} src={shot.src} width={shot.width * zoom} height={shot.height * zoom} alt="Diagram" draggable={false} /></div>
  </div>;
}
