import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./icons.tsx";
import { fine, joined, KEY, viewer } from "./lib.ts";
import { Save } from "./player.tsx";
import { get, newKey, set, setNow, useApp } from "./state.ts";
import { CopyButton, ErrorLine, Small } from "./ui.tsx";

/* One picture, diagram, video or sound file, large. It lies on top of the page and of an open window, so closing it leaves both as they were. */
export type Frame = {
  /** Says if two frames are the same file. */ key: string; kind: "image" | "video" | "sound"; name: string; src: string;
  /** 0: not known before it is here. */ width: number; height: number;
  /** The full path. Empty: it is no file. */ path?: string; /** Size and time. */ about?: string; /** "Saved copy", "Changed later". */ marks?: string[];
  /** The file as it is now, when this is an older copy. */ now?: string;
  /** Brings you to its answer. Undefined: that answer is not on the page. */ goTo?: () => void;
  /** Its own way to save it. Else it is saved as the file that it is. */ save?: () => void; /** A drawing stays sharp, so it can be larger than it is. */ grows?: boolean;
  /** More buttons at the bottom. */ more?: ReactNode;
};
export function openViewer(frames: Frame[], at = 0) {
  setNow({ viewer: { key: newKey(), body: <Large frames={frames} first={at} /> } });
  if (!viewer().open) viewer().showModal();
}
export const closeViewer = () => viewer().close();
export function Viewer() {
  const now = useApp((s) => s.viewer);
  return <dialog id="viewer" onClose={(e) => { if (e.target === e.currentTarget && !viewer().open && get().viewer) set({ viewer: null }); }}>{now && <Fragment key={now.key}>{now.body}</Fragment>}</dialog>;
}

const MOST = 4, STEP = 1.25, TALL = 2.5;
function Large({ frames, first }: { frames: Frame[]; first: number }) {
  const [at, setAt] = useState(first), [old, setOld] = useState(true), f = frames[at], many = frames.length > 1;
  /** The size of the picture before, with its zoom and its place: the next one of the same size shows the same part. */
  const was = useRef<Place>(null), go = (by: number) => { if (frames[at + by]) { setAt(at + by); setOld(true); } };
  const tools = useRef<Tools>(null), [percent, setPercent] = useState(100);
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).matches("video, audio, input")) return;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { if (many && !tools.current?.isWide()) { e.preventDefault(); go(step); } return; }
    const does = { "+": () => tools.current?.larger(), "=": () => tools.current?.larger(), "-": () => tools.current?.smaller(), 0: () => tools.current?.whole() }[e.key];
    if (does) { e.preventDefault(); does(); }
  };
  // On the window: the picture that had the focus is gone for a moment when the next one comes, and a fast second press would be lost.
  const press = useRef(key); press.current = key;
  useEffect(() => { const on = (e: KeyboardEvent) => press.current(e); addEventListener("keydown", on); return () => removeEventListener("keydown", on); }, []);
  const src = old || !f.now ? f.src : f.now, image = f.kind === "image";
  return <div className={many || f.path ? "big many" : "big"}>
    <div className="panelhead"><h3 title={f.name}>{f.name}</h3><span>{many && <small className="place" aria-live="polite">{`${at + 1} of ${frames.length}`}</small>}
      {image && <><button className="ico nearer" type="button" aria-label="Smaller" title="Smaller (-)" onClick={() => tools.current?.smaller()}><Icon name="zoomout" /></button><small className="nearer" aria-live="polite">{`${percent}%`}</small>
        <button className="ico nearer" type="button" aria-label="Larger" title={`Larger (+), or ${KEY}and the wheel`} onClick={() => tools.current?.larger()}><Icon name="zoom" /></button>
        <button className="ico" type="button" aria-label="Show all of it" title="Show all of it (0)" onClick={() => tools.current?.whole()}><Icon name="fit" /></button></>}
      {f.save ? <button className="ico" type="button" aria-label="Save as a picture" title="Save as a picture (PNG)" onClick={f.save}><Icon name="install" /></button> : <Save key={src} src={`${src}&save=1`} name={fileOf(f)} type="" />}
      <button className="ico" type="button" aria-label="Close" title="Close (Esc)" onClick={closeViewer}><Icon name="close" /></button></span></div>
    {image ? <Area key={src} f={{ ...f, src }} was={was} tools={tools} percent={setPercent} swipe={many ? go : undefined} /> : <Plays key={src} f={f} />}
    {(many || f.path) && <div className="bigfoot">
      {many && <button className="ico goby" type="button" aria-label="Previous" title="Previous (←)" disabled={!at} onClick={() => go(-1)}><Icon name="back" /></button>}
      <div>{f.path && <p className="fullpath"><code>{f.path}</code></p>}<small>{joined(...(f.marks ?? []), f.about)}</small>
        <span className="does">{f.path && <CopyButton text={() => f.path!} label="Copy path" />}{f.now && <Small label={old ? "Show it as it is now" : "Show the older copy"} sign="history" onClick={() => setOld(!old)} />}{f.goTo && <Small label="Go to the answer" sign="use" onClick={() => { closeViewer(); f.goTo!(); }} />}{f.more}</span></div>
      {many && <button className="ico goby after" type="button" aria-label="Next" title="Next (→)" disabled={at === frames.length - 1} onClick={() => go(1)}><Icon name="right" /></button>}
    </div>}
  </div>;
}
const fileOf = (f: Frame) => f.path?.split("/").pop() || `${f.name.replace(/[/\\]/g, " ")}.png`;

type Place = { width: number; height: number; zoom: number; left: number; top: number } | null;
type Tools = { larger: () => void; smaller: () => void; whole: () => void; /** A part of it is left or right of the screen. */ isWide: () => boolean };
type AreaProps = { f: Frame; was: React.RefObject<Place>; tools: React.RefObject<Tools | null>; percent: (n: number) => void; swipe?: (by: number) => void };
function Area({ f, was, tools, percent, swipe }: AreaProps) {
  const area = useRef<HTMLDivElement>(null), image = useRef<HTMLImageElement>(null), [size, setSize] = useState({ width: f.width, height: f.height }), [zoom, setZoom] = useState(1), [broken, setBroken] = useState(false), now = useRef(1), fit = useRef(1), known = size.width > 0;
  const put = (z: number) => { now.current = z; flushSync(() => setZoom(z)); percent(Math.round(z * 100)); };
  /** The point under the mouse or between the fingers stays where it is. Without a point: the middle. */
  const to = (z: number, x?: number, y?: number) => {
    const a = area.current!, i = image.current!, box = a.getBoundingClientRect(), px = x ?? box.x + box.width / 2, py = y ?? box.y + box.height / 2, before = i.getBoundingClientRect(), partX = (px - before.x) / before.width, partY = (py - before.y) / before.height;
    put(Math.min(MOST, Math.max(Math.min(fit.current, 1) / 2, z)));
    const is = i.getBoundingClientRect();
    a.scrollLeft += is.x + partX * is.width - px; a.scrollTop += is.y + partY * is.height - py;
  };
  /** All of it. A tall page would be too small to read, so it takes the width and starts at its top. */
  const whole = () => {
    const a = area.current!, pad = 2 * parseFloat(getComputedStyle(a).paddingLeft), wide = (a.clientWidth - pad) / size.width, high = (a.clientHeight - pad) / size.height, tall = f.path !== undefined && size.height > TALL * size.width;
    fit.current = Math.min(f.grows ? 1.5 : 1, wide, tall ? Infinity : high);
    put(fit.current); a.scrollTop = 0;
  };
  useEffect(() => { tools.current = { larger: () => to(now.current * STEP), smaller: () => to(now.current / STEP), whole, isWide: () => now.current > fit.current && area.current!.scrollWidth > area.current!.clientWidth + 1 }; });
  useLayoutEffect(() => {
    if (!known) return;
    const a = area.current!, before = was.current;
    // The window opens after this, so the first size comes from the observer. It also tells when a phone turns.
    let first = true;
    const sized = new ResizeObserver(() => {
      if (first || now.current === fit.current) whole();
      if (first && before && before.width === size.width && before.height === size.height) { put(before.zoom); a.scrollLeft = before.left; a.scrollTop = before.top; }
      if (first) a.focus();
      first = false;
    });
    sized.observe(a);
    let from = 0, at = 1, start: { x: number; y: number } | null = null;
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); to(now.current * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100), e.clientX, e.clientY); }; // two fingers on a trackpad come as Ctrl and the wheel
    const apart = ({ touches: [p, q] }: TouchEvent) => Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY);
    const down = (e: TouchEvent) => { start = e.touches.length === 1 && a.scrollWidth <= a.clientWidth + 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; if (e.touches.length === 2) { from = apart(e); at = now.current; } };
    const move = (e: TouchEvent) => { if (e.touches.length !== 2 || !from) return; e.preventDefault(); const [p, q] = e.touches; to(at * apart(e) / from, (p.clientX + q.clientX) / 2, (p.clientY + q.clientY) / 2); };
    const up = (e: TouchEvent) => { const s = start, t = e.changedTouches[0]; start = null; if (s && Math.abs(t.clientX - s.x) > 50 && Math.abs(t.clientX - s.x) > 2 * Math.abs(t.clientY - s.y)) turn.current?.(t.clientX < s.x ? 1 : -1); };
    a.addEventListener("wheel", wheel, { passive: false }); a.addEventListener("touchstart", down, { passive: true }); a.addEventListener("touchmove", move, { passive: false }); a.addEventListener("touchend", up, { passive: true });
    return () => { was.current = { ...size, zoom: now.current, left: a.scrollLeft, top: a.scrollTop }; sized.disconnect(); a.removeEventListener("wheel", wheel); a.removeEventListener("touchstart", down); a.removeEventListener("touchmove", move); a.removeEventListener("touchend", up); };
  }, [known]);
  const turn = useRef(swipe); turn.current = swipe;
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button || e.pointerType !== "mouse") return; // a finger scrolls by itself
    const a = e.currentTarget, x = e.clientX + a.scrollLeft, y = e.clientY + a.scrollTop;
    a.setPointerCapture(e.pointerId); a.classList.add("grabbed");
    a.onpointermove = (m) => { a.scrollLeft = x - m.clientX; a.scrollTop = y - m.clientY; };
    a.onpointerup = a.onpointercancel = () => { a.onpointermove = null; a.classList.remove("grabbed"); };
  };
  if (broken) return <div className="area"><ErrorLine>The browser cannot show this image.</ErrorLine></div>;
  return <div className="area" ref={area} tabIndex={0} aria-label={`${f.name}. Scroll to move it.`} onPointerDown={drag} onDoubleClick={(e) => (now.current > fit.current ? whole() : to(Math.max(1, fit.current * 2), e.clientX, e.clientY))}>
    <img ref={image} src={f.src} {...(known && { width: size.width * zoom, height: size.height * zoom })} hidden={!known} alt={f.name} draggable={false} onError={() => setBroken(true)}
      onLoad={(e) => { const i = e.currentTarget; if (!known) setSize({ width: i.naturalWidth || 1, height: i.naturalHeight || 1 }); }} /></div>;
}
function Plays({ f }: { f: Frame }) {
  const [broken, setBroken] = useState(false), [silent, setSilent] = useState(f.kind === "sound"), node = useRef<HTMLMediaElement>(null);
  useEffect(() => { node.current?.focus(); if (fine()) void node.current?.play().catch(() => {}); }, []);
  const props = { src: f.src, controls: true, preload: "metadata", "aria-label": f.name, onError: () => setBroken(true) } as const;
  // A recording of only a voice is often a .webm or .mp4 file, without a picture.
  return <div className="area plays">{broken ? <ErrorLine>This browser cannot play this file. Download it to open it in another app.</ErrorLine>
    : silent ? <audio ref={node as React.RefObject<HTMLAudioElement>} className="player" {...props} /> : <video ref={node as React.RefObject<HTMLVideoElement>} className="player" playsInline onLoadedMetadata={(e) => { if (!e.currentTarget.videoWidth) setSilent(true); }} {...props} />}</div>;
}
