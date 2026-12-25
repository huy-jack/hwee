import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useRef, useState } from "react";
import { attempt, call, copyText } from "./api.ts";
import { plural } from "./lib.ts";
import { logInWithPasskey, noPasskey } from "./login.tsx";
import { toast } from "./state.ts";
import { closeDialog, Command, confirmDialog, openDialog } from "./ui.tsx";

/* Invite links: you make one in Settings, Security, and another person adds one passkey with it, without Tailscale and without your password. */

/** What the server says about the link that works now. The link itself you see only once, right after you made it. */
export type Invite = { name: string; made: number; left: number };

/** What the person sees who opens the link. */
export function InvitePage({ token }: { token: string }) {
  const button = useRef<HTMLButtonElement>(null), [step, setStep] = useState<"" | "ready" | "again" | "dead" | "saved">("");
  // This look does not use the link up. Without an answer the person can still try.
  useEffect(() => { call("/api/invite/ask", { token }).then(() => setStep("ready"), (e) => setStep(e.status === 403 ? "dead" : "ready")); }, []);
  const add = () => attempt(button.current, async () => {
    try {
      const answer = await startRegistration({ optionsJSON: await call("/api/invite/ask", { token }) }).catch(noPasskey);
      await call("/api/invite/add", { token, answer }); setStep("saved");
    } catch (e) {
      if ((e as { status?: number }).status === 403) return setStep("dead");
      setStep("again"); throw e;
    }
  });
  const copy = async () => toast(await copyText(`${location.origin}/#/invite/${token}`) ? "Copied. Paste it in Safari or Chrome." : "Could not copy. Open the link from your chat again, in Safari or Chrome.");
  const can = browserSupportsWebAuthn(), enter = (primary: boolean) => can && <button ref={button} className={primary ? "btn primary" : "btn"} type="button" onClick={() => void attempt(button.current, () => logInWithPasskey())}>Log in with a passkey</button>;
  return <section className="form enter" aria-live="polite">
    <img src="/icon.svg" alt="" width="44" height="44" /><h1>Hwee</h1>
    {step === "dead" ? <><p>This link does not work. It was used already, or it is too old. Ask for a new one.</p>{enter(false)}{can && <small>Did you add a passkey with it? Then you can log in.</small>}</>
      : step === "saved" ? <><p>Your passkey is saved. Now log in with it. From now on you need only the address of this page.</p>{enter(true)}</>
      : step && !can ? <><p>You are invited, but this browser cannot make a passkey. Copy the link and open it in Safari or Chrome.</p><button className="btn primary" type="button" onClick={() => void copy()}>Copy the link</button></>
      : step && <><p>You are invited. Add a passkey, and log in with your face, your finger or the PIN of this device.</p>
        <button ref={button} className="btn primary" type="button" onClick={() => void add()}>Add a passkey</button>
        {step === "again" && <><button className="btn" type="button" onClick={() => void copy()}>Copy the link</button><small>You can try again. Does it not work inside a chat app? Copy the link and open it in Safari or Chrome.</small></>}</>}
  </section>;
}

/** Always black on white, also when the page is dark: a camera needs it so. It is drawn here, so no other computer learns the link. */
export function Code({ text, label = "QR code of the link" }: { text: string; label?: string }) {
  const [dots, setDots] = useState<boolean[][] | null>(null);
  useEffect(() => { let here = true; import("qr").then(({ default: encode }) => { if (here) setDots(encode(text, "raw", { ecc: "medium", border: 4 })); }, () => {}); return () => { here = false; }; }, [text]); // without it there is still the link
  return dots && <svg className="qr" viewBox={`0 0 ${dots.length} ${dots.length}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width="100%" height="100%" /><path d={dots.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join("")} /></svg>;
}

type Made = { link: string; made: number; /** The open internet can come in. Null: not known. */ open: boolean | null };
type PartProps = { invite: Invite | null; /** This page came over the open internet. */ open: boolean; can: boolean; load: () => Promise<void> };
/** In Settings, Security. */
export function InvitePart({ invite, open, can, load }: PartProps) {
  const button = useRef<HTMLButtonElement>(null), [mine, setMine] = useState<Made | null>(null), shown = invite && mine?.made === invite.made ? mine : null, minutes = invite ? Math.ceil(invite.left / 60_000) : 0;
  const make = (name: string) => attempt(button.current, async () => { setMine(await call<Made>("/api/invite/new", { name })); await load(); });
  const ask = () => openDialog(<form onSubmit={(e) => { e.preventDefault(); const name = e.currentTarget.querySelector("input")!.value; closeDialog(); void make(name); }}>
    <h3>Invite a person</h3>
    <label>Name<small>For your list of passkeys. The person sees it too.</small><input required maxLength={40} autoComplete="off" autoFocus /></label>
    <p className="bad">This person can run commands on this computer as you.</p>
    <p className="soft">They see all your sessions and use your Claude logins. Hwee has no users with fewer rights.{invite && ` The link for ${invite.name} stops working.`}</p>
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button className="btn primary" type="submit">Make the link</button></div>
  </form>);
  const cancel = () => confirmDialog("Cancel this link?", `${invite!.name} cannot add a passkey with it any more.`, "Cancel the link", () => attempt(null, async () => {
    try { await call("/api/invite/cancel", {}); } finally { setMine(null); await load(); }
    toast("The link is cancelled.");
  }));
  return <>
    <h3>Invite a person</h3><div className="set"><small>With a link they add a passkey on their own device, without Tailscale and without your password. It works once, for 10 minutes.</small></div>
    {invite && <section className="newer invite" aria-label={`Invite link for ${invite.name}`}><h4>{`Link for ${invite.name}`}<small>{`${plural(minutes, "minute")} left`}</small></h4>
      {shown ? <><Code text={shown.link} /><p>Let them scan this code with the camera of their phone, or send them the link. You see it only now.</p><Command text={shown.link} />
        {shown.open === false && <p className="bad">Tailscale Funnel is off, so the link opens only on devices in your Tailscale. To change that, run this on the computer: hwee phone --public</p>}
        {shown.open === null && <p>For a person without Tailscale, Tailscale Funnel must be on.</p>}</>
        : <p>It still works, but Hwee shows a link only once. Did you lose it? Make a new one, and this one stops.</p>}
      <div className="actions"><button className="btn" type="button" onClick={cancel}>Cancel the link</button></div></section>}
    <div className="set">{can ? <div className="actions"><button ref={button} className="btn" type="button" onClick={ask}>{invite ? "Make a new link" : "Invite a person"}</button></div>
      : <small>{open ? "To invite a person, turn on Tailscale on this device and come back here." : "You cannot make a link here: a passkey works only with a name and https://. Open Hwee at its https:// address, and make the link there."}</small>}</div>
  </>;
}
