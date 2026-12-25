import { useEffect, useRef, useState } from "react";
import { call, message } from "./api.ts";
import { Back, sizeText, type Shown } from "./files.tsx";
import { Icon } from "./icons.tsx";
import { changedAgo, fileName, fine, joined } from "./lib.ts";
import { toast } from "./state.ts";
import { ErrorLine, Small, Soft } from "./ui.tsx";

type Info = { path: string; type: string; size: number; changed: number };
/** A sound or video file, with the controls of the browser. */
export function Player({ path, base, from }: Shown) {
  const [i, setInfo] = useState<Info | null>(null), [error, setError] = useState(""), [broken, setBroken] = useState(false), [pixels, setPixels] = useState(""), [silent, setSilent] = useState(false);
  useEffect(() => { call<Info>(`/api/media/info?cwd=${encodeURIComponent(base)}&path=${encodeURIComponent(path)}`).then(setInfo, (e) => setError(message(e))); }, []);
  if (error) return <><ErrorLine>{error}</ErrorLine><Soft>{path}</Soft>{from && <div className="actions"><Back from={from} /></div>}</>;
  if (!i) return <Soft>Loading…</Soft>;
  const name = fileName(i.path), src = `/api/media?path=${encodeURIComponent(i.path)}&v=${Math.round(i.changed)}`, props = { src, controls: true, preload: "metadata", "aria-label": name, onError: () => setBroken(true) } as const;
  // A recording of only a voice is often a .webm or .mp4 file, without a picture.
  const loaded = (e: React.SyntheticEvent<HTMLVideoElement>) => { const { videoWidth: w, videoHeight: h } = e.currentTarget; if (w) setPixels(`${w} × ${h}`); else setSilent(true); };
  return <>
    <div className="dochead"><small title={i.path}>{joined(pixels, sizeText(i.size), changedAgo(i.changed))}</small><span><Back from={from} /><Save src={`${src}&save=1`} name={name} type={i.type} /></span></div>
    {broken ? <ErrorLine>This browser cannot play this file. Download it to open it in another app.</ErrorLine> : i.type.startsWith("audio/") || silent ? <audio className="player" {...props} /> : <video className="player" playsInline onLoadedMetadata={loaded} {...props} />}
  </>;
}

/** The app on the home screen of an iPhone. There a download fills the screen and has no way back (WebKit bug 290847), so it gets the share sheet, with "Save Video" and "Save to Files". */
const needsSheet = () => (navigator as { standalone?: boolean }).standalone === true && !fine() && Boolean(navigator.share);
function Save({ src, name, type }: { src: string; name: string; type: string }) {
  const [step, setStep] = useState<"" | "loads" | "ready">(""), file = useRef<File>(undefined), gone = useRef<AbortController>(undefined);
  useEffect(() => () => gone.current?.abort(), []);
  if (!needsSheet()) return <a className="copy" href={src} download={name}><Icon name="install" /><span>Download</span></a>;
  const save = async () => {
    try {
      if (!file.current) {
        setStep("loads"); gone.current = new AbortController();
        const res = await fetch(src, { signal: gone.current.signal });
        if (!res.ok) throw new Error();
        file.current = new File([await res.blob()], name, { type });
      }
      setStep("ready");
      await navigator.share({ files: [file.current] });
    } catch (e) {
      const why = (e as Error).name;
      if (why === "AbortError" || (why === "NotAllowedError" && file.current)) return; // you closed the sheet, or the file took so long that the phone wants a new tap
      setStep(""); toast("The file could not be saved.");
    }
  };
  return <Small label={{ "": "Download", loads: "Loading…", ready: "Save" }[step]} sign="install" disabled={step === "loads"} onClick={() => void save()} />;
}
