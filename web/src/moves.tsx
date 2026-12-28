import { useEffect, useRef, useState } from "react";
import { isReset, stopSays } from "../../src/stopsays.ts";
import { answeredIn, attempt, call, copyText } from "./api.ts";
import { canMove, carryPanel, GO_ON, takeBack } from "./carry.tsx";
import { store } from "./lib.ts";
import { severalPanel, stoppedBy } from "./several.tsx";
import { openPick } from "./shortcuts.tsx";
import { get, listed, nameOf, toast, useApp, useView } from "./state.ts";
import type { Detail, Moves, Session, ShownMove, Stop } from "./types.ts";
import { confirmDialog } from "./ui.tsx";

/* A session that cannot go on: why, and what you can do. And one that goes on in another profile. */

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
  const s = useView((v) => v.session)!, { title, text } = stopSays(stop, now), over = isReset(stop, now), again = useRef<HTMLButtonElement>(null), mine = s.control === "full" || s.control === "resume", moves = useApp(() => canMove(s)) && !over && stop.why !== "login", ownModel = stop.why === "model" && !over && s.control === "full", many = useApp((x) => (moves ? stoppedBy(x, stop).length : 0));
  const goOn = () => attempt(again.current, async () => { await call(`/api/sessions/${s.id}/message`, { profile: s.profile, mode: store.get("mode", "default"), text: GO_ON }); answeredIn(s.id); });
  return <section className="ask stopped" data-why={stop.why}><h3>{title}</h3>{text && <p>{text}</p>}{many > 1 && <p>{`${many} sessions stopped by this ${stop.why === "plan" ? "refusal" : "limit"}.`}</p>}
    {stop.why === "login" && <Login profile={s.profile} />}
    {mine && !stop.waits && <div className="actions">
      {/* The best choice comes last, as everywhere. */}
      {(over || stop.why === "plan" || stop.why === "login" || stop.resets === null) && <button ref={again} className="btn" type="button" onClick={goOn}>{over ? "Go on" : "Try again"}</button>}
      {many > 1 && <button className="btn" type="button" onClick={() => severalPanel(s.profile, stoppedBy(get(), stop))}>Continue several…</button>}
      {moves && <button className={ownModel ? "btn" : "btn primary"} type="button" onClick={(e) => void attempt(e.currentTarget, () => carryPanel(s))}>Continue in another profile</button>}
      {ownModel && <button className="btn primary" type="button" onClick={() => openPick("Model")}>Choose another model</button>}
    </div>}
  </section>;
}
/** The account is fine, so nothing has to move: you only log in again. */
function Login({ profile }: { profile: string }) {
  const [line, setLine] = useState("");
  useEffect(() => { void call<{ profiles: Detail[] }>("/api/profiles").then((r) => setLine(r.profiles.find((p) => p.id === profile)?.login ?? ""), () => {}); }, [profile]);
  return line && <div className="how"><p>{`Log in to ${nameOf(profile)} again. Run this in a terminal on the computer:`}</p><code>{line}</code><button className="btn" type="button" onClick={async () => toast(await copyText(line) ? "Copied." : "This browser did not allow the copy.")}>Copy</button></div>;
}

/* ---------- one that goes on in another profile ---------- */
const hrefTo = (p: ShownMove["to"]) => `#/s/${p.profile}/${p.id}`;
/** You went on in the first one too, after the move. */
const movedOn = (s: Session, m: Moves | undefined): ShownMove | undefined => (m?.went?.state === "done" && !(s.answeredAt > m.went.at) ? m.went : undefined);
/** Until Claude answers there, no message can go to either of the two. */
export const isOnWay = (m: Moves) => m.went?.state === "starting" || m.came?.state === "starting";
/** For a row of the list: the long form, and the short one for a phone. */
export function moveLine(s: Session, m: Moves | undefined): [line: string, sign: string] | null {
  if (m?.came?.state === "starting") return [`Starts here, from ${nameOf(m.came.from.profile)}`, "Starts here"];
  if (!m?.went) return null;
  const name = nameOf(m.went.to.profile);
  if (m.went.state === "starting") return [`Starts in ${name} now`, `To ${name}`];
  if (m.went.state === "failed") return [m.went.cancelled ? `The move to ${name} was cancelled` : `Did not continue in ${name}`, m.went.cancelled ? "Cancelled" : "Did not move"];
  return movedOn(s, m) ? [`Continued in ${name}`, `In ${name}`] : null;
}
/** Two sessions on the same files can undo the work of each other. */
export function askFirst(s: Session, send: () => unknown): void {
  const to = movedOn(s, get().view?.id === s.id ? get().view!.move : get().moves[s.id]);
  if (to) confirmDialog(`This work goes on in ${nameOf(to.to.profile)}`, "Both sessions could change the same files. Continue here anyway?", "Continue here", send); else send();
}
export function MoveCard() {
  const s = useView((v) => v.session), { went, came } = useView((v) => v.move), known = useApp((x) => x.sessions.find((y) => y.id === s?.id));
  if (!s) return null;
  if (came?.state === "starting") return <OnWay id={s.id} text={`Starts here, from ${nameOf(came.from.profile)}. The first session closes when Claude answers here.`} />;
  if (went?.state === "starting") return <OnWay id={s.id} text={`Starts in ${nameOf(went.to.profile)}. This session closes when Claude answers there.`} to={went} />;
  if (went?.state === "failed") return <Failed s={s} m={went} />;
  return went && movedOn(known ?? s, { went }) ? <div className="box locked moved"><p>{`Continued in ${nameOf(went.to.profile)}.`}</p><a className="btn" href={hrefTo(went.to)}>Open it</a></div> : null;
}
function OnWay({ id, text, to }: { id: string; text: string; to?: ShownMove }) {
  return <div className="box locked moving" role="status"><p>{text}</p><button className="btn" type="button" onClick={(e) => void attempt(e.currentTarget, () => call(`/api/sessions/${id}/cancelmove`, {}))}>Cancel</button>{to && <a className="btn" href={hrefTo(to.to)}>Open it</a>}</div>;
}
function Failed({ s, m }: { s: Session; m: ShownMove }) {
  const name = nameOf(m.to.profile), said = m.stop && stopSays(m.stop), stopped = useView((v) => stopNow(v.session)), wrote = m.text !== GO_ON || m.photos > 0, can = useApp(() => canMove(s));
  return <section className="ask stopped failed"><h3>{m.cancelled ? `The move to ${name} was cancelled` : `It did not continue in ${name}`}</h3>
    {!m.cancelled && <p>{said ? `${said.title}. ${said.text}` : m.why}</p>}
    <p>This session is open here as before.</p>
    {wrote && m.text && <pre>{m.text}</pre>}
    <div className="actions"><button className="btn" type="button" onClick={(e) => void attempt(e.currentTarget, () => takeBack(s.id))}>{wrote ? "Put my message back" : "OK"}</button>
      {!stopped && can && <button className="btn primary" type="button" onClick={(e) => void attempt(e.currentTarget, () => carryPanel(s))}>Continue in another profile</button>}</div>
  </section>;
}
