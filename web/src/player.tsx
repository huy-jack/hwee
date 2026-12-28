import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";
import { fine } from "./lib.ts";
import { toast } from "./state.ts";
import { Small } from "./ui.tsx";

/** The app on the home screen of an iPhone. There a download fills the screen and has no way back (WebKit bug 290847), so it gets the share sheet, with "Save Video" and "Save to Files". */
const needsSheet = () => (navigator as { standalone?: boolean }).standalone === true && !fine() && Boolean(navigator.share);
/** Keeps the file on the device that you look from. */
export function Save({ src, name, type }: { src: string; name: string; type: string }) {
  const [step, setStep] = useState<"" | "loads" | "ready">(""), file = useRef<File>(undefined), gone = useRef<AbortController>(undefined);
  useEffect(() => () => gone.current?.abort(), []);
  if (!needsSheet()) return <a className="copy" href={src} download={name}><Icon name="install" /><span>Download</span></a>;
  const save = async () => {
    try {
      if (!file.current) {
        setStep("loads"); gone.current = new AbortController();
        const res = await fetch(src, { signal: gone.current.signal });
        if (!res.ok) throw new Error();
        file.current = new File([await res.blob()], name, { type: type || res.headers.get("content-type") || "" });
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
