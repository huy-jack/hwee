import { useEffect, useRef, useState } from "react";
import { isReset, stopSays } from "../../src/stopsays.ts";
import { answeredIn, attempt, call, copyText } from "./api.ts";
import { store } from "./lib.ts";
import { openPick } from "./shortcuts.tsx";
import { get, listed, nameOf, toast, useView } from "./state.ts";
import type { Detail, Session, Stop } from "./types.ts";

/* A session that cannot go on: why, and what you can do. */

/** What a message says when you only want Claude to go on. */
export const GO_ON = "Go on from where you stopped.";

/** An open session says it itself. For a stopped one the list knows it, from the saved conversation. */
const stopNow = (s: Session | null): Stop | undefined => (s?.control === "full" ? s.stop : s ? listed(get().view!).stop : undefined);
/** Draws again when the time is there. */
function useUntil(at: number | null): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (at === null || at <= Date.now()) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(at - Date.now() + 500, 2 ** 31 - 1)); // a browser cannot wait longer
    return () => clearTimeout(timer);
  }, [at, now]);
  return Date.now();
}
export function StopCard() {
  const stop = useView((v) => stopNow(v.session)), status = useView((v) => v.session?.status), now = useUntil(stop?.resets ?? null);
  if (!stop || status === "needs-you" || (status === "busy" && !stop.waits)) return null; // you sent something already
  return <Card stop={stop} now={now} />;
}
function Card({ stop, now }: { stop: Stop; now: number }) {
  const s = useView((v) => v.session)!, { title, text } = stopSays(stop, now), over = isReset(stop, now), again = useRef<HTMLButtonElement>(null), mine = s.control === "full" || s.control === "resume";
  const goOn = () => attempt(again.current, async () => { await call(`/api/sessions/${s.id}/message`, { profile: s.profile, mode: store.get("mode", "default"), text: GO_ON }); answeredIn(s.id); });
  return <section className="ask stopped" data-why={stop.why}><h3>{title}</h3>{text && <p>{text}</p>}
    {stop.why === "login" && <Login profile={s.profile} />}
    {mine && !stop.waits && <div className="actions">
      {(over || stop.why === "plan" || stop.why === "login" || stop.resets === null) && <button ref={again} className="btn" type="button" onClick={goOn}>{over ? "Go on" : "Try again"}</button>}
      {stop.why === "model" && !over && s.control === "full" && <button className="btn primary" type="button" onClick={() => openPick("Model")}>Choose another model</button>}
    </div>}
  </section>;
}
/** The account is fine, so nothing has to move: you only log in again. */
function Login({ profile }: { profile: string }) {
  const [line, setLine] = useState("");
  useEffect(() => { void call<{ profiles: Detail[] }>("/api/profiles").then((r) => setLine(r.profiles.find((p) => p.id === profile)?.login ?? ""), () => {}); }, [profile]);
  return line && <div className="how"><p>{`Log in to ${nameOf(profile)} again. Run this in a terminal on the computer:`}</p><code>{line}</code><button className="btn" type="button" onClick={async () => toast(await copyText(line) ? "Copied." : "This browser did not allow the copy.")}>Copy</button></div>;
}
