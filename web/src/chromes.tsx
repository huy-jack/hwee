import { useEffect, useRef, useState } from "react";
import { attempt, call } from "./api.ts";
import { plural } from "./lib.ts";
import { since, useLook } from "./login.tsx";
import { toast } from "./state.ts";
import { Command, confirmDialog } from "./ui.tsx";

/* Your own Chrome, with the extension of Hwee: you connect one here, in Settings, Security. */
type Chromes = { /** Of the line that works now, or 0. */ left: number; /** This page came over the open internet. */ open: boolean; chromes: { id: string; name: string; made: number; seen: number; /** Its line is open now. */ on: boolean }[] };

/** The page of the extension in the Chrome Web Store. Empty until it is there. */
const STORE: string = "";

export function ChromePart() {
  const button = useRef<HTMLButtonElement>(null), last = useRef<Chromes | null>(null), [now, setNow] = useState<Chromes | null>(null), [line, setLine] = useState("");
  const load = async () => {
    const next = await call<Chromes>("/api/chromes"), was = last.current; last.current = next; setNow(next);
    if (!next.left) setLine("");
    const fresh = was && next.chromes.find((c) => !was.chromes.some((x) => x.id === c.id));
    if (fresh) toast(`${fresh.name} is connected.`);
  };
  useLook(() => void attempt(null, load));
  // While a line works, you see here when it is used, and the time that is left.
  const waits = Boolean(now?.left);
  useEffect(() => { if (!waits) return; const timer = setInterval(() => { if (!document.hidden) void load().catch(() => {}); }, 2_000); return () => clearInterval(timer); }, [waits]);
  if (!now) return null;
  const make = () => attempt(button.current, async () => { setLine((await call<{ line: string }>("/api/chromes/new", {})).line); await load(); });
  const cancel = () => attempt(null, async () => { await call("/api/chromes/cancel", {}); setLine(""); await load(); });
  const remove = (id: string, name: string) => confirmDialog(`Remove ${name}?`, "Claude cannot use this Chrome any more, and its connection ends at once. The extension stays installed there.", "Remove", () => attempt(null, async () => { await call("/api/chromes/remove", { id }); await load(); toast(`${name} is removed.`); }));
  return <>
    <h3>Your own Chrome</h3><div className="set"><small>With the extension of Hwee, Claude can work in a Chrome on your computer, where you are logged in. You allow each website there. Each Chrome profile is a Chrome of its own.{STORE ? <> First <a href={STORE} target="_blank" rel="noopener noreferrer">add the extension</a> to it.</> : " The extension waits for Google's check. A later update of Hwee brings the link to it."}</small></div>
    {now.chromes.length > 0 && <ul className="profiles plain">{now.chromes.map((c) => <li key={c.id}>
      <b>{c.name}</b><small>{`${c.on ? "Connected now" : `Not connected, last here ${since(c.seen)}`}. Added ${since(c.made)}`}</small>
      <div className="chips"><button className="btn" type="button" aria-label={`Remove ${c.name}`} onClick={() => remove(c.id, c.name)}>Remove</button></div>
    </li>)}</ul>}
    {now.left > 0 && <section className="newer invite" aria-label="Line for the extension"><h4>Line for the extension<small>{`${plural(Math.ceil(now.left / 60_000), "minute")} left`}</small></h4>
      {line ? <><p>Now press the Hwee button at the top right of this Chrome, on this page. It finds this line by itself.</p><div data-hwee-line={line}><Command text={line} /></div><p>Is the button not there? Press the puzzle sign, then Hwee. For another Chrome, copy the line and paste it there. It works once.</p></>
        : <p>It still works, but Hwee shows a line only once. Did you lose it? Make a new one, and this one stops.</p>}
      <div className="actions"><button className="btn" type="button" onClick={() => void cancel()}>Cancel the line</button></div></section>}
    <div className="set">{now.open ? <small>To connect a Chrome, turn on Tailscale on this device and come back here.</small>
      : <div className="actions"><button ref={button} className="btn" type="button" onClick={() => void make()}>{now.left ? "Make a new line" : "Connect a Chrome"}</button></div>}</div>
  </>;
}
