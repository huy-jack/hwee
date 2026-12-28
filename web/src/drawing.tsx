import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { draw, lookNow, onLook, toPng, type Drawn } from "./draw.ts";
import { keepStill, swapPart } from "./layout.tsx";
import { fine } from "./lib.ts";
import { toast } from "./state.ts";
import { CopyButton, Small } from "./ui.tsx";
import { openViewer } from "./viewer.tsx";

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
      : shot ? <button className="drawn" type="button" aria-label="Open the diagram large" title="Open it large" onClick={() => openViewer([{ key: shot.src, kind: "image", name: "Diagram", ...shot, save: () => void save(shot), grows: true }])}><img src={shot.src} width={shot.width} height={shot.height} alt="Diagram" /></button>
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
