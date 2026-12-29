import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";
import { fine } from "./lib.ts";
import { toast } from "./state.ts";
import { Small } from "./ui.tsx";

/** The app on the home screen of an iPhone. There a download fills the screen and has no way back (WebKit bug 290847), so it gets the share sheet, with "Save Video" and "Save to Files". */
const needsSheet = () => (navigator as { standalone?: boolean }).standalone === true && !fine() && Boolean(navigator.share);
/** The phone has the whole file in its memory before the sheet opens. */
const SHEET = 100_000_000, NOT_HERE = "This file cannot be saved here. Open Hwee in Safari to download it.";
/** The server says why. */
class Refused extends Error {}
async function ask(src: string, signal: AbortSignal): Promise<Response> {
  const res = await fetch(src, { signal });
  if (!res.ok) throw new Refused((await res.json().catch(() => ({}))).error);
  return res;
}
/** Keeps the file on the device that you look from. */
export function Save({ src, name, type, size = 0, named }: { src: string; name: string; type: string; size?: number; /** In a list of files: a screen reader also says which file it is. */ named?: boolean }) {
  const [step, setStep] = useState<"" | "loads" | "ready">(""), file = useRef<File>(undefined), gone = useRef<AbortController>(undefined);
  useEffect(() => () => gone.current?.abort(), []);
  const failed = (e: unknown) => { setStep(""); toast((e instanceof Refused && e.message) || "The file could not be saved."); };
  if (!needsSheet()) {
    /** Asks first, and reads only the start of the answer: a browser saves a refusal as if it was the file, or says nothing. It goes on when you leave: you asked for the file. */
    const down = async (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (step) return;
      setStep("loads"); const mine = new AbortController();
      try { await ask(src, mine.signal); mine.abort(); setStep(""); Object.assign(document.createElement("a"), { href: src, download: name }).click(); } catch (e) { failed(e); }
    };
    return <a className="copy" href={src} download={name} aria-label={named ? `Download ${name}` : undefined} aria-busy={step === "loads"} onClick={(e) => void down(e)}><Icon name="install" /><span>Download</span></a>;
  }
  const save = async () => {
    if (size > SHEET) return toast(NOT_HERE);
    try {
      if (!file.current) {
        setStep("loads"); gone.current = new AbortController();
        const res = await ask(src, gone.current.signal);
        file.current = new File([await res.blob()], name, { type: type || res.headers.get("content-type") || "" });
      }
      if (navigator.canShare && !navigator.canShare({ files: [file.current] })) { setStep(""); return toast(NOT_HERE); }
      setStep("ready");
      await navigator.share({ files: [file.current] });
    } catch (e) {
      const why = (e as Error).name;
      if (why === "AbortError" || (why === "NotAllowedError" && file.current)) return; // you closed the sheet, or the file took so long that the phone wants a new tap
      failed(e);
    }
  };
  const label = { "": "Download", loads: "Loading…", ready: "Save" }[step];
  return <Small label={label} aria-label={named ? `${label} ${name}` : undefined} sign="install" disabled={step === "loads"} onClick={() => void save()} />;
}
