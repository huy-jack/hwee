import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useRef, useState } from "react";
import { attempt, call, refreshList } from "./api.ts";
import { ago, plural, store } from "./lib.ts";
import { ChromePart } from "./chromes.tsx";
import { InvitePart, type Invite } from "./invite.tsx";
import { endpointHere, keepPush } from "./push.tsx";
import { isPhoneApp, nextStep } from "./phone.tsx";
import { route, showLogin } from "./route.ts";
import { get, hideToast, set, toast, useApp } from "./state.ts";
import { confirmDialog, Soft } from "./ui.tsx";

/* The login screen, and the devices and passkeys in Settings, Security. */

/** What works at this address. On the open internet the password does not. */
type Ways = { password: boolean; passkey: boolean };
/** At the start, and each time you come back: you were in Tailscale to turn it on, and an installed app has no button to load the page again. */
export function useLook(look: () => void) {
  useEffect(() => {
    const back = () => { if (!document.hidden) look(); };
    look(); document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
}
/** The browser throws the same error when you close its window and when it has no passkey for this address. */
const orSay = (text: string) => (e: Error) => { throw e.name === "NotAllowedError" || e.name === "AbortError" ? new Error(text) : e; };

/** Saved on this device: "ask" after a login with the password, and "no" for ever after your answer. */
const OFFER = "passkeyoffer";
export const endOffer = () => { store.set(OFFER, "no"); set({ offer: false }); };
async function makePasskey(): Promise<void> {
  const answer = await startRegistration({ optionsJSON: await call("/api/passkeys/new", {}) }).catch((e: Error) => {
    if (e.name !== "InvalidStateError") throw e;
    endOffer(); throw new Error("This device has a passkey for Hwee already.");
  }).catch(noPasskey);
  await call("/api/passkeys/add", { answer }); endOffer(); toast("The passkey is added.");
}
export const noPasskey = orSay("No passkey was made. Try again.");
export async function enter(): Promise<void> { document.body.classList.remove("login"); hideToast(); await refreshList(); set({ login: false, invite: "" }); route(); void keepPush().catch(() => {}); }
/** To the list, or first to the next step of a new phone. `link`: it came with the code from your computer. */
export async function comeIn(link = false): Promise<void> {
  const setup = nextStep(link, get().installed);
  if (setup) { hideToast(); set({ setup, invite: "" }); } else await enter();
}
/** `token`: the secret of the code from your computer, so the code is used up too. */
export async function logInWithPasskey(token?: string): Promise<void> {
  const answer = await startAuthentication({ optionsJSON: await call("/api/passkey/ask", {}) }).catch(orSay("No passkey was used. Try again."));
  await call("/api/passkey/login", { answer, ...(token && { token }) }); endOffer(); await comeIn(Boolean(token));
}
/**
 * Right after a login with the password you think about logging in, so that is the moment to offer it. It is in the way of nothing.
 * Only where it works: the device can look at your face, finger or PIN, and the address is https and not public.
 */
export function PasskeyOffer() {
  const button = useRef<HTMLButtonElement>(null), login = useApp((s) => s.login), shown = useApp((s) => s.offer);
  useEffect(() => {
    if (login || store.get(OFFER, "") !== "ask") return;
    let here = true;
    void (async () => { if (browserSupportsWebAuthn() && await platformAuthenticatorIsAvailable() && (await call<Seen>("/api/logins")).can && here && store.get(OFFER, "") === "ask") set({ offer: true }); })().catch(() => {});
    return () => { here = false; };
  }, [login]);
  return shown && !login && <section id="offer" className="newer" aria-labelledby="offer-title"><h4 id="offer-title">Log in with your face, finger or PIN next time?</h4>
    <p>Add a passkey. Without a VPN, it is the only way to log in. You also find it in Settings, Security.</p>
    <div className="actions"><button className="btn" type="button" onClick={endOffer}>Not now</button><button ref={button} className="btn primary" type="button" onClick={() => void attempt(button.current, makePasskey)}>Add a passkey</button></div></section>;
}

export function Login() {
  const app = isPhoneApp(useApp((s) => s.installed)), button = useRef<HTMLButtonElement>(null), other = useRef<HTMLButtonElement>(null), [ways, setWays] = useState<Ways | null>(null), [typed, setTyped] = useState(false);
  // Without an answer the password is the way: that is how it is at home.
  useLook(() => void call<Ways>("/api/login").then(setWays, () => setWays((now) => now ?? { password: true, passkey: false })));
  const byPassword = (password: string) => attempt(button.current, async () => { await call("/api/login", { password }); if (store.get(OFFER, "") !== "no") store.set(OFFER, "ask"); if (app) await comeIn(); else await enter(); });
  const byPasskey = () => attempt(other.current, () => logInWithPasskey());
  const passkey = ways?.passkey && browserSupportsWebAuthn();
  // It has its own storage, so the login in Safari does not count here. The passkey does.
  if (app && passkey && !typed) return <section className="form enter"><img src="/icon.svg" alt="" width="44" height="44" /><h1>Log in with your passkey</h1><p>The app on your Home Screen has its own login. Use the same passkey as in Safari.</p>
    <button ref={other} className="btn primary" type="button" onClick={byPasskey}>Log in</button>{ways!.password && <button className="btn" type="button" onClick={() => setTyped(true)}>Use the password</button>}</section>;
  return <form className="form enter" onSubmit={(e) => { e.preventDefault(); if (ways?.password) void byPassword(e.currentTarget.querySelector("input")!.value); }}>
    <img src="/icon.svg" alt="" width="44" height="44" /><h1>Hwee</h1>
    {ways && <p>{ways.password || passkey ? "This device stays logged in for 90 days." : "This is the public address, and it needs a passkey."}</p>}
    {ways?.password && <><label>Password<input type="password" name="password" required autoComplete="current-password" /></label><button ref={button} className="btn primary" type="submit">Log in</button></>}
    {passkey && <button ref={other} className={ways.password ? "btn" : "btn primary"} type="button" onClick={byPasskey}>Log in with a passkey</button>}
    {ways && !ways.password && <small>{passkey ? "No passkey on this device? " : ""}On your computer, open Settings, Phone and devices, and scan the code there. Or turn on Tailscale on this device, come back here and use your password.</small>}
  </form>;
}

type Seen = {
  logins: { id: string; name: string; passkey: boolean; /** The name of that passkey, or "" when it is gone. */ key: string; made: number; seen: number; here: boolean }[];
  passkeys: { id: string; name: string; invited: boolean; made: number; used: number | null; /** Another address, or "". */ site: string }[];
  /** This page came over the open internet. */ open: boolean; /** A passkey can be added here. */ can: boolean; /** The link that works now. */ invite: Invite | null;
};
export const since = (t: number) => (ago(t) === "now" ? "now" : `${ago(t)} ago`);
export function Security() {
  const send = useRef<HTMLButtonElement>(null), out = useRef<HTMLButtonElement>(null), more = useRef<HTMLButtonElement>(null), [seen, setSeen] = useState<Seen | null>(null);
  const last = useRef<Seen | null>(null);
  const load = async () => {
    const now = await call<Seen>("/api/logins"), was = last.current; last.current = now; setSeen(now);
    if (!was?.invite || now.invite) return;
    const fresh = now.passkeys.find((k) => k.invited && !was.passkeys.some((x) => x.id === k.id));
    toast(fresh ? `${fresh.name} added a passkey.` : "The invite link does not work any more.");
  };
  useLook(() => void attempt(null, load));
  // While a link works, you see here when it is used, and the time that is left.
  const waits = Boolean(seen?.invite);
  useEffect(() => { if (!waits) return; const timer = setInterval(() => { if (!document.hidden) void load().catch(() => {}); }, 3_000); return () => clearInterval(timer); }, [waits]);
  if (!seen) return <Soft>Loading…</Soft>;
  const { logins, passkeys, open, can } = seen, others = logins.length - 1;
  const change = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, [now, next] = [...form.querySelectorAll("input")].map((i) => i.value);
    void attempt(send.current, async () => { await call("/api/password", { now, next }); form.reset(); toast("The password is changed. Devices that are logged in stay logged in."); });
  };
  const add = () => attempt(more.current, async () => { await makePasskey(); await load(); });
  const ask = (title: string, text: string, yes: string, path: string, body: object, done: string) => confirmDialog(title, text, yes, () => attempt(null, async () => { await call(path, body); await load(); toast(done); }));
  const logOut = () => confirmDialog("Log out all other devices?", "They have to log in again, and their notifications stop. Their passkeys still work. This device stays logged in.", "Log out the others", () => attempt(out.current, async () => {
    await call("/api/logout-others", { endpoint: await endpointHere() }); await load(); toast("All other devices are logged out.");
  }));
  const leave = () => confirmDialog("Log out this device?", `Its notifications stop. To come back you need ${open ? "your passkey" : "the password or a passkey"}.`, "Log out", () => attempt(null, async () => { await call("/api/logout", {}); showLogin(); }));
  return <>
    <h3>Passkeys</h3><div className="set"><small>Log in with your face, your finger or the PIN of your device. On a public address this is the only way in.</small></div>
    {passkeys.length > 0 && <ul className="profiles plain">{passkeys.map((k) => <li key={k.id}>
      <b>{k.name}</b><small>{`Added ${since(k.made)}${k.invited ? " with an invite link" : ""}, ${k.used ? `used ${since(k.used)}` : "not used yet"}`}</small>
      {k.site && <small className="bad">{`Only for the address ${k.site}`}</small>}
      <div className="chips"><button className="btn" type="button" aria-label={`Remove the passkey of ${k.name}`} onClick={() => ask("Remove this passkey?", "Nobody can log in with it any more, and other devices that used it are logged out. Delete it on the device too: Hwee cannot do that.", "Remove", "/api/passkeys/remove", { id: k.id }, "The passkey is removed.")}>Remove</button></div>
    </li>)}</ul>}
    <div className="set">{can && browserSupportsWebAuthn() ? <div className="actions"><button ref={more} className="btn primary" type="button" onClick={add}>Add a passkey</button></div>
      : <small>{open ? "To add a passkey, turn on Tailscale on this device and come back here." : can ? "This browser has no passkeys." : <>To add a phone or another computer, go to <a href="#/settings/phone">Phone and devices</a>.</>}</small>}</div>
    <InvitePart invite={seen.invite} open={open} can={can} load={load} />
    <ChromePart />
    <h3>Password</h3>{open ? <div className="set"><small>The password does not work at the public address. To change it, turn on Tailscale on this device and come back here.</small></div>
      : <form className="set" onSubmit={change}><label>Current password<input type="password" required autoComplete="current-password" /></label><label>New password<small>At least 8 characters.</small><input type="password" required minLength={8} maxLength={200} autoComplete="new-password" /></label><div className="actions"><button ref={send} className="btn primary" type="submit">Change password</button></div></form>}
    <h3>Devices</h3><div className="set"><small>{others ? `${plural(others, "other device")} ${others === 1 ? "is" : "are"} logged in. Log out a phone or a computer that is lost, and remove its passkey too.` : "Only this device is logged in. One that was logged in before can still get notifications: the button below stops them."}</small></div>
    <ul className="profiles plain">{logins.map((l) => <li key={l.id}>
      <b>{l.name}</b><small>{`${l.here ? "This device. " : ""}Logged in ${since(l.made)} with ${l.key ? `the passkey "${l.key}"` : l.passkey ? "a passkey" : "the password"}${l.here ? "" : `, used ${since(l.seen)}`}`}</small>
      {l.here ? <div className="chips"><button className="btn" type="button" aria-label="Log out this device" onClick={leave}>Log out</button></div> : <div className="chips"><button className="btn" type="button" aria-label={`Log out ${l.name}`} onClick={() => ask(`Log out ${l.name}?`, `It has to log in again, and its notifications stop.${l.passkey ? " Its passkey still works. Is the device lost? Then remove the passkey too." : ""}`, "Log out", "/api/logins/end", { id: l.id }, `${l.name} is logged out.`)}>Log out</button></div>}
    </li>)}</ul>
    <div className="set"><div className="actions"><button ref={out} className="btn bad" type="button" onClick={logOut}>Log out all other devices</button></div></div>
  </>;
}
